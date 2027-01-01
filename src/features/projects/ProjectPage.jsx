import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { onReturn, retryDelay, worthRetrying } from "../../connection.js";
import { createProjectClient } from "../../projectClient.js";
import { navigateProject, newProjectHref, projectHref } from "../../projectRoutes.js";
import { useJobSignal } from "../../hooks/useJobSignal.js";
import { useProjectName } from "../../hooks/useProjectName.js";
import { useProjectDraft } from "../../hooks/useProjectDraft.js";
import { useJob } from "../../useJob.js";
import { publishingApi } from "../clips/publishing.js";
import { useInstagramSubmission } from "../clips/useInstagramSubmission.js";
import { matchesClipSource } from "../clips/clipStyles.js";
import { DraftStatus } from "./DraftStatus.jsx";
import { RouteLink } from "./RouteLink.jsx";
import { creationAvailable } from "../../api/capabilities.js";
import { CapabilityNotice } from "../../components/CapabilityNotice.jsx";

const ClipExtractor = lazy(() => import("../clips/ClipExtractor.jsx").then(module => ({ default: module.ClipExtractor })));
const InstagramReceipt = lazy(() => import("../clips/Publishing.jsx").then(module => ({ default: module.InstagramReceipt })));
const ClipReviewPage = lazy(() => import("../clips/ClipReviewPage.jsx"));
const ShortsCreator = lazy(() => import("../shorts/ShortsCreator.jsx").then(module => ({ default: module.ShortsCreator })));
const ScriptToVideo = lazy(() => import("../script/ScriptToVideo.jsx").then(module => ({ default: module.ScriptToVideo })));
const FramingPage = lazy(() => import("../framing/FramingPage.jsx"));

const scopes = { clips: "/process", template: "/create-short", story: "/script-to-video" };
const workflows = { clips: "clip_extraction", template: "template_video", story: "script_video" };
const labels = { clips: "Clips", template: "Short", story: "Script video" };

function ProjectEditor({ route, workspace, capabilities }) {
  const projectId = route.projectId, kind = workspace.draft.kind;
  const feedback = useJob(scopes[kind], { projectId, restore: !route.draftView && !route.jobId,
    recoverPublishing: route.draftView && !route.jobId });
  const { shownName, archived, restore, restoreError } = useProjectName(projectId, workspace, feedback.job);
  useJobSignal(feedback.job, feedback.pollError, shownName);
  const instagramEnabled = kind === "clips" && capabilities.data?.instagram_queue === true && (route.draftView || !route.jobId);
  const instagram = useInstagramSubmission(projectId, instagramEnabled, workspace);
  const [history, setHistory] = useState({ loading: true, jobs: [], error: "" });
  const [retry, setRetry] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const submission = useRef(false);
  const mounted = useRef(true);
  const historyFailures = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    // A reload can recover an accepted batch while the address still points at its input.
    if (route.draftView && feedback.job?.job_id && !submission.current) {
      navigateProject(projectHref(projectId, { jobId: feedback.job.job_id }), { replace: true });
    }
  }, [route.draftView, feedback.job?.job_id, projectId]);
  useEffect(() => {
    let active = true, timedOut = false, timer, stop;
    const controller = new AbortController();
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
    setHistory(value => ({ ...value, loading: true, error: "" }));
    const api = createProjectClient();
    Promise.all([api.jobs(projectId, controller.signal), route.jobId ? api.job(route.jobId, controller.signal) : null]).then(async ([jobs, selected]) => {
      if (!active) return;
      if (jobs.some(job => job.project_id !== projectId) || (selected && (selected.project_id !== projectId || selected.kind !== workflows[kind]))) {
        throw new Error("This saved job belongs to another project.");
      }
      historyFailures.current = 0;
      const choices = jobs.filter(job => job.kind === workflows[kind]);
      if (selected && !choices.some(job => job.id === selected.id)) choices.unshift(selected);
      setHistory({ loading: false, jobs: choices, error: "" });
      if (!route.draftView && (selected || choices[0])) await feedback.client.observe(selected || choices[0]);
    }).catch(error => {
      if (!active || (error.name === "AbortError" && !timedOut)) return;
      setHistory(value => ({ ...value, loading: false,
        error: timedOut ? "Loading saved jobs timed out. Retry to reconnect." : error.message }));
      if (!worthRetrying(error)) return;
      const again = () => setRetry(value => value + 1);
      historyFailures.current += 1;
      timer = setTimeout(again, retryDelay(historyFailures.current));
      stop = onReturn(again);
    }).finally(() => clearTimeout(deadline));
    return () => { active = false; stop?.(); clearTimeout(timer); clearTimeout(deadline); controller.abort(); };
  }, [projectId, kind, route.jobId, route.draftView, retry, feedback.client]);

  const savedJobs = history.jobs.map(job => job.id === feedback.details.record?.id ? feedback.details.record : job);
  const running = savedJobs.find(job => job.state === "queued" || job.state === "running");
  const uploaded = Boolean(workspace.draft.source_asset_id);
  const styleEnabled = capabilities.data ? capabilities.data.style_clips === true : null;
  const formBusy = preparing || history.loading || Boolean(history.error) || (route.draftView && Boolean(running)) ||
    feedback.submitting || feedback.canRecover || workspace.loading || !workspace.workspace || Boolean(workspace.conflict) ||
    capabilities.loading || Boolean(capabilities.error) || instagram.busy;
  const disabled = formBusy || !creationAvailable(capabilities.data, kind, uploaded);
  const fileDisabled = formBusy || !creationAvailable(capabilities.data, kind, true);
  const restyleDisabled = formBusy || Boolean(running) || feedback.retrying || feedback.retryUnconfirmed;
  const submit = async (sourceJobId, replacementAssetId, fileMode, styleSource, publishing, transcribeAgain = false) => {
    // A file choice edits the draft synchronously and can submit before React rerenders.
    const usesFile = fileMode === "automatic" || Boolean(replacementAssetId || workspace.client.getState().draft?.source_asset_id ||
      (sourceJobId && feedback.job?.source_asset_id));
    if (!mounted.current || submission.current || formBusy || (sourceJobId && running)) return;
    if (styleSource ? !styleEnabled || restyleDisabled : !creationAvailable(capabilities.data, kind, usesFile)) return;
    submission.current = true;
    setPreparing(true);
    try {
      const saved = await workspace.client.flush();
      if (!saved || !mounted.current) return;
      if (styleSource && !matchesClipSource(saved.draft, styleSource)) {
        feedback.setError("The saved video changed. Open results for this video to try another style.");
        return;
      }
      if (publishing) {
        if (saved.draft.source_asset_id !== workspace.draft.source_asset_id || saved.draft.url !== workspace.draft.url) {
          feedback.setError("The source changed. Check your video and publishing settings again.");
          return;
        }
        if (saved.draft.source_asset_id) {
          await publishingApi("originals", { asset_id: saved.draft.source_asset_id, url: saved.draft.url.trim() || null,
            rights_confirmed: publishing.simulation.rights_confirmed });
          if (!mounted.current) return;
        }
      }
      await feedback.client.submitProject(saved.project.current_revision, sourceJobId, replacementAssetId, fileMode,
        styleSource ? "new_style" : transcribeAgain ? "transcribe_again" : undefined, publishing);
      if (!mounted.current) return;
      const job = feedback.client.getState().job;
      if (job && job.job_id !== sourceJobId) {
        await workspace.client.load();
        if (mounted.current) navigateProject(projectHref(projectId, { jobId: job.job_id }), { replace: true });
      }
    } catch (issue) {
      if (mounted.current) feedback.setError(issue.message);
    } finally { submission.current = false; if (mounted.current) setPreparing(false); }
  };
  const feature = { workspace, feedback: { ...feedback, submitting: feedback.submitting || preparing }, disabled, onSubmit: submit,
    onOpenFraming: (clip, job, timeUs) => navigateProject(projectHref(projectId, { jobId: job.job_id,
      framingAssetId: clip.asset_id, cutId: clip.recommendation.cut_id, timeUs })),
    onReselect: running ? undefined : submit,
    onTranscribeAgain: running ? undefined : job => submit(job.job_id, undefined, undefined, undefined, undefined, true),
    onReset: () => navigateProject(newProjectHref(kind)), onEditDraft: () => navigateProject(projectHref(projectId, { draftView: true })) };
  return <>
    <h1 className="project-heading">{labels[kind]} project</h1>
    <div className="project-toolbar"><div className="project-title-field"><label htmlFor="project-name">Project name</label>
      <input id="project-name" maxLength={120} value={shownName} onChange={event => workspace.client.edit({ name: event.target.value })} /></div>
      <RouteLink className="project-back" href="/">← All projects</RouteLink></div>
    {archived && <div className="project-notice" role="status"><p>This project is archived. It is only left out of the list.</p>
      {restoreError && <p>{restoreError}</p>}<button className="project-button subtle" onClick={restore}>Restore project</button></div>}
    <DraftStatus workspace={workspace} quiet={!route.draftView && ["done", "partial"].includes(feedback.job?.status)} />
    <CapabilityNotice capabilities={capabilities} kind={kind} job={feedback.job} uploaded={uploaded} />
    {history.error && <div className="project-notice" role="alert"><p>{history.error}</p><button className="project-button" onClick={() => setRetry(value => value + 1)}>Retry loading saved jobs</button></div>}
    {history.loading && <p className="project-muted" role="status">Loading saved jobs…</p>}
    {savedJobs.length > 0 && <div className="project-job-choice"><label htmlFor="saved-job">Open</label><select id="saved-job" value={route.draftView ? "draft" : route.jobId || feedback.job?.job_id || savedJobs[0].id}
      onChange={event => navigateProject(projectHref(projectId, event.target.value === "draft" ? { draftView: true } : { jobId: event.target.value }))}>
      <option value="draft">Saved draft</option>{savedJobs.map(job => <option key={job.id} value={job.id}>Revision {job.revision} · {job.state}</option>)}
    </select></div>}
    {route.draftView && running && <p className="project-notice">This project is processing. <RouteLink href={projectHref(projectId, { jobId: running.id })}>View the saved job</RouteLink></p>}
    {instagram.receipt ? <Suspense fallback={<p role="status">Opening the queue receipt…</p>}>
      <InstagramReceipt receipt={instagram.receipt} onAnother={() => navigateProject(newProjectHref("clips"))} />
    </Suspense>
      : kind === "clips" && <Suspense fallback={<p role="status">Opening clips…</p>}>
      <ClipExtractor {...feature} canUpload={Boolean(capabilities.data?.asset_upload)} fileDisabled={fileDisabled}
      simulation={capabilities.data?.publishing_simulation === true}
      canPost={capabilities.data?.post_finished_clips === true}
      instagramPublicPosting={capabilities.data?.instagram_public_posting === true}
      instagram={instagramEnabled ? { ...instagram, disabled: preparing || feedback.submitting || workspace.loading ||
        !workspace.workspace || Boolean(workspace.conflict) } : null}
      longestVideo={capabilities.data?.max_import_duration_seconds} linksOff={capabilities.data?.links_off}
      styleEnabled={styleEnabled} restyleDisabled={restyleDisabled}
      onRestyle={job => submit(job.job_id, undefined, undefined, job.selection_source)} />
    </Suspense>}
    {kind !== "clips" && <Suspense fallback={<p role="status">Opening your video…</p>}>
      {kind === "template" ? <ShortsCreator {...feature} /> : <ScriptToVideo {...feature} />}
    </Suspense>}
  </>;
}

export function ProjectPage({ route, onKindChange, capabilities }) {
  const workspace = useProjectDraft(route.projectId);
  useEffect(() => {
    if (workspace.draft) onKindChange?.({ id: route.projectId, kind: workspace.draft.kind });
  }, [route.projectId, workspace.draft?.kind, onKindChange]);
  if (route.framingAssetId) return <Suspense fallback={<p role="status">Opening captured framing…</p>}>
    <FramingPage route={route} onSaved={() => workspace.client.load()} />
  </Suspense>;
  if (route.clipReview) return <Suspense fallback={<p role="status">Opening saved source…</p>}>
    <ClipReviewPage key={`${route.jobId}:${route.clipReview}`} route={route} onSaved={() => workspace.client.load()} />
  </Suspense>;
  if (!workspace.draft) return <section className="project-empty" aria-live="polite">
    <h1>{workspace.loading ? "Loading project…" : "Project could not be loaded"}</h1><DraftStatus workspace={workspace} /><RouteLink href="/">Back to projects</RouteLink>
  </section>;
  return <ProjectEditor key={`${route.projectId}:${route.jobId || "latest"}:${route.draftView}`} route={route} workspace={workspace} capabilities={capabilities} />;
}
