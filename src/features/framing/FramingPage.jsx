import { useEffect, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { boundedRead } from "../../readClient.js";
import { projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { FramingEditor } from "./FramingEditor.jsx";

export default function FramingPage({ route, onSaved }) {
  const [state, setState] = useState({ loading: true }), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    boundedRead(signal => createProjectClient().job(route.jobId, signal), controller, 30000, "Loading the captured clip timed out.")
      .then(job => {
        if (job.project_id !== route.projectId || job.kind !== "clip_extraction") throw new Error("This clip belongs to another project.");
        if (!controller.signal.aborted) setState({ job });
      }).catch(error => { if (error.name !== "AbortError") setState({ error: error.message }); });
    return () => controller.abort();
  }, [route.projectId, route.jobId, retry]);
  const back = projectHref(route.projectId, { jobId: route.jobId });
  return <section className="project-framing-page">
    <RouteLink className="project-back" href={back}>← Back to clip results</RouteLink>
    <RouteLink className="project-back" href={projectHref(route.projectId, {jobId: route.jobId, clipReview: route.framingAssetId})}>Review cut</RouteLink>
    {state.loading && <p role="status">Opening captured framing…</p>}
    {state.error && <div role="alert"><p>{state.error}</p><button className="project-button" onClick={() => setRetry(value => value + 1)}>Retry captured clip</button></div>}
    {state.job && <FramingEditor key={`${route.jobId}:${route.framingAssetId}:${route.cutId}`} initialTimeUs={route.timeUs}
      identity={{ jobId: route.jobId, projectId: route.projectId, revision: state.job.revision,
        assetId: route.framingAssetId, cutId: route.cutId }} onSaved={onSaved} />}
  </section>;
}
