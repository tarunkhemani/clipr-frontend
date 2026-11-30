import { useEffect, useRef, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { newSaveId } from "../../draftClient.js";
import { navigateProject, newProjectHref, projectHref } from "../../projectRoutes.js";

const names = { clips: "Untitled clips", template: "Untitled short", story: "Untitled script video" };

export function NewProject({ route }) {
  const key = useRef(route.key || newSaveId());
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!route.key) { navigateProject(newProjectHref(route.kind, key.current), { replace: true }); return; }
    let active = true, timedOut = false;
    const controller = new AbortController();
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    setError("");
    createProjectClient().create({ schema_version: 1, name: names[route.kind], kind: route.kind }, controller.signal, route.key)
      .then(project => {
        if (active && project.kind === route.kind) navigateProject(projectHref(project.id, { draftView: true }), { replace: true });
        else if (active) setError("Clipr returned another project type. Retry opening this project.");
      })
      .catch(cause => {
        if (active && (cause.name !== "AbortError" || timedOut)) setError(timedOut
          ? "Opening the project timed out. Retry to check the same saved project." : cause.message);
      }).finally(() => clearTimeout(deadline));
    return () => { active = false; clearTimeout(deadline); controller.abort(); };
  }, [route.kind, route.key, retry]);
  return <section className="project-empty" aria-live="polite">
    <h1>{error ? "Project could not be opened" : "Opening your project…"}</h1>
    {error && <><p role="alert">{error}</p><button className="project-button" onClick={() => setRetry(value => value + 1)}>Retry opening project</button></>}
  </section>;
}
