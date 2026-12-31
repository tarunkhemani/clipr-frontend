import { useEffect, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { isBusy, projectState } from "../../projectNames.js";
import { newProjectHref, projectHref } from "../../projectRoutes.js";
import { RouteLink } from "./RouteLink.jsx";

const PAGE = 40;
const labels = { clips: "Clips", template: "Short", story: "Script video" };
const date = value => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

export function RecentProjects() {
  const [state, setState] = useState({ projects: [], loading: true, error: "", more: false });
  const [request, setRequest] = useState({ offset: 0, retry: 0, archived: false });
  const [moved, setMoved] = useState(null), [moving, setMoving] = useState(""), [moveError, setMoveError] = useState("");
  const { archived } = request;
  useEffect(() => {
    let active = true, timedOut = false;
    const controller = new AbortController();
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    setState(value => ({ ...value, loading: true, error: "" }));
    createProjectClient().summaries(controller.signal, { limit: PAGE, offset: request.offset, archived }).then(projects => {
      if (active) setState(value => ({ projects: request.offset ? [...new Map([...value.projects, ...projects].map(project => [project.id, project])).values()] : projects,
        loading: false, error: "", more: projects.length === PAGE }));
    }).catch(error => {
      if (active && (error.name !== "AbortError" || timedOut)) setState(value => ({ ...value, loading: false,
        error: timedOut ? "Loading projects timed out. Retry to reconnect." : error.message }));
    }).finally(() => clearTimeout(deadline));
    return () => { active = false; clearTimeout(deadline); controller.abort(); };
  }, [request]);
  const reload = () => setRequest(value => ({ ...value, offset: 0, retry: value.retry + 1 }));
  function show(archived) {
    setMoved(null); setMoveError("");
    setState({ projects: [], loading: true, error: "", more: false });
    setRequest(value => ({ offset: 0, retry: value.retry + 1, archived }));
  }
  // Archiving only hides a project from this list. Its clips, jobs and queued posts stay as they are.
  async function move(project, away) {
    if (moving) return;
    setMoving(project.id); setMoveError("");
    try {
      const api = createProjectClient(), signal = AbortSignal.timeout(30000);
      const { current_revision: revision } = await api.get(project.id, signal);
      await api.update(project.id, { schema_version: 1, expected_revision: revision, archived: away }, signal);
      setMoved({ project, away });
    } catch (error) {
      setMoveError(`“${project.title}” was not ${away ? "archived" : "restored"}. ${error.name === "TimeoutError" ? "Clipr did not answer in time." : error.message}`);
    }
    setMoving("");
    reload();
  }
  return <section aria-labelledby="recent-projects-title">
    <div className="project-section-heading"><div><div className="project-eyebrow">Your workspace</div><h1 id="recent-projects-title">{archived ? "Archived projects" : "Recent projects"}</h1></div>
      <div className="project-heading-actions"><button className="project-button subtle" onClick={() => show(!archived)}>{archived ? "Back to recent projects" : "Show archived"}</button>
        <button className="project-button subtle" disabled={state.loading} onClick={reload}>Refresh projects</button></div></div>
    {!archived && <div className="project-starts">
      <RouteLink href={newProjectHref("clips")}>Find clips <span>From an existing video</span></RouteLink>
      <RouteLink href={newProjectHref("template")}>Create a short <span>Topic, voice and background</span></RouteLink>
      <RouteLink href={newProjectHref("story")}>Script to video <span>Start with your own words</span></RouteLink>
    </div>}
    {moved && <div className="project-notice" role="status"><p>“{moved.project.title}” is {moved.away ? "archived. Its clips are kept." : "back in your recent projects."}</p>
      <button className="project-button subtle" disabled={Boolean(moving)} onClick={() => move(moved.project, !moved.away)}>Undo</button></div>}
    {moveError && <div className="project-notice" role="alert"><p>{moveError}</p></div>}
    {state.error && <div className="project-notice" role="alert"><p>{state.error}</p><button className="project-button" onClick={() => setRequest(value => ({ ...value, retry: value.retry + 1 }))}>Retry loading projects</button></div>}
    {state.loading && !state.projects.length && <p className="project-muted" role="status">Loading saved projects…</p>}
    {!state.loading && !state.error && !state.projects.length && <div className="project-empty">{archived ? <h2>Nothing is archived</h2>
      : <><h2>Start your first project</h2><p>Your drafts and results will appear here.</p></>}</div>}
    <ul className="project-list">
      {state.projects.map(project => <li className="project-entry" key={project.id}>
        <RouteLink className="project-row" href={projectHref(project.id)}>
          <span className="project-row-title">{project.title}<span>{labels[project.kind]} · <b data-state={project.job_state}>{projectState(project)}</b></span>
            {project.video_url && <span>{project.video_url}</span>}</span>
          <time dateTime={project.updated_at}>{date(project.updated_at)}</time>
        </RouteLink>
        {(archived || !isBusy(project)) && <button className="project-button subtle" disabled={Boolean(moving)} aria-label={`${archived ? "Restore" : "Archive"} ${project.title}`}
          onClick={() => move(project, !archived)}>{archived ? "Restore" : "Archive"}</button>}
      </li>)}
    </ul>
    {state.more && !state.loading && <button className="project-button subtle" onClick={() => setRequest(value => ({ ...value, offset: value.offset + PAGE }))}>Load more projects</button>}
  </section>;
}
