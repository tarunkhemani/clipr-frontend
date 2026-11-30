import { useEffect, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { newProjectHref, projectHref } from "../../projectRoutes.js";
import { RouteLink } from "./RouteLink.jsx";

const labels = { clips: "Clips", template: "Short", story: "Script video" };
const date = value => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

export function RecentProjects() {
  const [state, setState] = useState({ projects: [], loading: true, error: "", more: false });
  const [request, setRequest] = useState({ offset: 0, retry: 0 });
  useEffect(() => {
    let active = true, timedOut = false;
    const controller = new AbortController();
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    setState(value => ({ ...value, loading: true, error: "" }));
    createProjectClient().list(controller.signal, { limit: 40, offset: request.offset }).then(projects => {
      if (active) setState(value => ({ projects: request.offset ? [...new Map([...value.projects, ...projects].map(project => [project.id, project])).values()] : projects,
        loading: false, error: "", more: projects.length === 40 }));
    }).catch(error => {
      if (active && (error.name !== "AbortError" || timedOut)) setState(value => ({ ...value, loading: false,
        error: timedOut ? "Loading projects timed out. Retry to reconnect." : error.message }));
    }).finally(() => clearTimeout(deadline));
    return () => { active = false; clearTimeout(deadline); controller.abort(); };
  }, [request]);
  return <section aria-labelledby="recent-projects-title">
    <div className="project-section-heading"><div><div className="project-eyebrow">Your workspace</div><h1 id="recent-projects-title">Recent projects</h1></div>
      <button className="project-button subtle" disabled={state.loading} onClick={() => setRequest({ offset: 0, retry: request.retry + 1 })}>Refresh projects</button></div>
    <div className="project-starts">
      <RouteLink href={newProjectHref("clips")}>Find clips <span>From an existing video</span></RouteLink>
      <RouteLink href={newProjectHref("template")}>Create a short <span>Topic, voice and background</span></RouteLink>
      <RouteLink href={newProjectHref("story")}>Script to video <span>Start with your own words</span></RouteLink>
    </div>
    {state.error && <div className="project-notice" role="alert"><p>{state.error}</p><button className="project-button" onClick={() => setRequest(value => ({ ...value, retry: value.retry + 1 }))}>Retry loading projects</button></div>}
    {state.loading && <p className="project-muted" role="status">Loading saved projects…</p>}
    {!state.loading && !state.error && !state.projects.length && <div className="project-empty"><h2>Start your first project</h2><p>Your drafts and results will appear here.</p></div>}
    <div className="project-list">
      {state.projects.map(project => <RouteLink className="project-row" key={project.id} href={projectHref(project.id)}>
        <span className="project-revision">r{project.current_revision}</span><span className="project-row-title">{project.name}<span>{labels[project.kind]}</span></span>
        <time dateTime={project.updated_at}>{date(project.updated_at)}</time><span className="project-row-arrow" aria-hidden="true">↗</span>
      </RouteLink>)}
    </div>
    {state.more && !state.loading && <button className="project-button subtle" onClick={() => setRequest(value => ({ ...value, offset: value.offset + 40 }))}>Load more projects</button>}
  </section>;
}
