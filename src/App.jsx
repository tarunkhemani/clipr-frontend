import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { styles as s } from "./ui/styles.js";
import "./ui/projects.css";
import "./ui/jobs.css";
import "./ui/accessibility.css";
import { parseProjectRoute, newProjectHref } from "./projectRoutes.js";
import { RecentProjects } from "./features/projects/RecentProjects.jsx";
import { NewProject } from "./features/projects/NewProject.jsx";
import { ProjectPage } from "./features/projects/ProjectPage.jsx";
import { RouteLink } from "./features/projects/RouteLink.jsx";
import { PageError } from "./components/PageError.jsx";
import { useCapabilities } from "./hooks/useCapabilities.js";

const InstagramQueuePage = lazy(() => import("./features/clips/InstagramQueuePage.jsx"));

const subscribe = listener => { addEventListener("popstate", listener); return () => removeEventListener("popstate", listener); };
const currentRoute = () => `${location.pathname}${location.search}`;

export default function App() {
  const routeKey = useSyncExternalStore(subscribe, currentRoute);
  const route = parseProjectRoute(routeKey);
  const main = useRef(null), previousRoute = useRef(routeKey);
  const [projectKind, setProjectKind] = useState(null);
  const capabilities = useCapabilities();
  const activeKind = route.page === "new" ? route.kind : route.page === "project" && projectKind?.id === route.projectId ? projectKind.kind : null;
  useEffect(() => {
    if (previousRoute.current !== routeKey) main.current?.focus();
    previousRoute.current = routeKey;
  }, [routeKey]);
  const navStyle = active => ({ ...s.tab, textDecoration: "none", ...(active ? s.tabActive : {}) });
  return (
    <div style={s.root}>
      <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
      <div style={s.grain} aria-hidden="true" />
      <header style={s.header} className="app-header">
        <div style={s.logo}>CLIPR</div>
        <div style={s.tagline}>Video tools for creators</div>
        <nav aria-label="Projects and video tools" className="app-nav" style={{ ...s.tabs, flexWrap: "wrap" }}>
          <RouteLink style={navStyle(route.page === "home")} aria-current={route.page === "home" ? "page" : undefined} href="/">PROJECTS</RouteLink>
          <RouteLink style={navStyle(activeKind === "clips")} aria-current={activeKind === "clips" ? "location" : undefined} href={newProjectHref("clips")}><span aria-hidden="true">✂️</span> CLIP EXTRACTOR</RouteLink>
          <RouteLink style={navStyle(activeKind === "template")} aria-current={activeKind === "template" ? "location" : undefined} href={newProjectHref("template")}><span aria-hidden="true">🎬</span> AI SHORTS CREATOR</RouteLink>
          <RouteLink style={navStyle(activeKind === "story")} aria-current={activeKind === "story" ? "location" : undefined} href={newProjectHref("story")}><span aria-hidden="true">📝</span> SCRIPT TO VIDEO</RouteLink>
          {capabilities.data?.instagram_queue && <RouteLink style={navStyle(route.page === "publishing")}
            aria-current={route.page === "publishing" ? "page" : undefined} href="/publishing">INSTAGRAM QUEUE</RouteLink>}
        </nav>
      </header>
      <main id="main-content" ref={main} tabIndex={-1} style={s.main} className="app-main">
        <PageError resetKey={routeKey}>
        {route.page === "home" && <RecentProjects />}
        {route.page === "new" && <NewProject key={`${route.kind}:${route.key}`} route={route} />}
        {route.page === "project" && <ProjectPage key={route.projectId} route={route} onKindChange={setProjectKind} capabilities={capabilities} />}
        {route.page === "publishing" && <Suspense fallback={<p role="status">Opening the Instagram queue…</p>}>
          <InstagramQueuePage capabilities={capabilities} />
        </Suspense>}
        {route.page === "missing" && <section className="project-empty"><h1>Page not found</h1><RouteLink href="/">Back to projects</RouteLink></section>}
        </PageError>
      </main>
      <footer style={s.footer} className="app-footer">Drafts and results saved in this workspace</footer>
    </div>
  );
}
