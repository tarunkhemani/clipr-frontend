import { useEffect, useState } from "react";
import { legacyUrl } from "../../api/config.js";
import { styles as s } from "../../ui/styles.js";
import { JobFeedback } from "../../components/JobFeedback.jsx";
import { ProcessingView } from "../../components/ProcessingView.jsx";
import { SubmissionFeedback } from "../../components/SubmissionFeedback.jsx";
import { JobError } from "../../components/JobError.jsx";
import { ClipCard } from "./ClipCard.jsx";
import { InstagramQueueOptions, PublishingOptions, PublishingSummary, usePublishingStatus } from "./Publishing.jsx";
import { batchRequest } from "./publishing.js";
import { ClipCaptionChoice, ClipLayoutChoice } from "./ClipLayoutChoice.jsx";
import { ClipSearchSummary, ClipStyleFields } from "./ClipStyleFields.jsx";
import { clipStyles, matchesClipSource } from "./clipStyles.js";
import { JobDetails } from "../../components/JobDetails.jsx";
import { VideoUpload } from "../../components/VideoUpload.jsx";
import { resultMessage } from "../../jobPresentation.js";
import { projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";

const CLIP_STEPS = [
  { id: "import", label: "Preparing source video" },
  { id: "prepare_source", label: "Opening uploaded video" },
  { id: "transcription", label: "Transcribing audio" },
  { id: "selection", label: "AI finding moments" },
  { id: "render", label: "Rendering clips" },
];

function DurationInput({ id, label, value, onChange, invalid }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => { setText(value ?? ""); }, [value]);
  return <div>
    <label htmlFor={id}>{label}</label>
    <input id={id} type="number" min={1} max={88} step={1} placeholder="Auto" style={s.input}
      aria-invalid={invalid || undefined} aria-describedby="clip-limits-help"
      value={text} onChange={event => {
        const input = event.currentTarget;
        setText(input.value);
        if (input.validity.valid) onChange(input.value ? input.valueAsNumber : undefined);
      }} />
  </div>;
}

export function ClipExtractor({ workspace, feedback, disabled, fileDisabled = disabled, canUpload, styleEnabled, simulation, instagram, instagramPublicPosting,
  onSubmit, onReset, onEditDraft, onOpenFraming, onReselect, onRestyle, restyleDisabled }) {
  const { url, source_asset_id: upload, audience, clip_style: style, min_duration_seconds: min, max_duration_seconds: max, max_clips: count } = workspace.draft;
  const [uploading, setUploading] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const [manualChoice, setManualChoice] = useState(false);
  // Older attached files open in the manual editor they were saved for.
  const manualFile = upload ? workspace.draft.file_mode !== "automatic" : manualChoice;
  const [invalidLength, setInvalidLength] = useState(false);
  const invalidRange = !manualFile && min != null && max != null && min > max;
  const missingCustomDetail = styleEnabled && style === "custom" && !audience?.trim();
  const unavailableStyle = styleEnabled === false && style && style !== "best";
  const includeGameplay = workspace.draft.include_gameplay ?? true;
  const invalidPreferences = (includeGameplay && !workspace.draft.gameplay) ||
    (!manualFile && (invalidRange || invalidLength || missingCustomDetail || unavailableStyle));
  const edit = (key, value) => workspace.client.edit({ draft: { [key]: value } });

  const { job, submitting, setError } = feedback;
  const [optIn, setOptIn] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [consent, setConsent] = useState(null);
  const publishing = simulation && optIn && !manualFile;
  const instagramSelected = instagram && optIn && !manualFile && !upload;
  const queueing = publishing || instagramSelected;
  const status = usePublishingStatus(simulation && ["done", "partial"].includes(job?.status) ? job.job_id : null);
  useEffect(() => { setConfirmed(false); }, [upload, url, manualFile, instagram?.error]);
  const busy = uploading || submitting || instagram?.busy;
  function chooseManual(enabled) {
    setOptIn(false);
    if (upload) workspace.client.edit({ draft: { source_asset_id: upload, file_mode: enabled ? undefined : "automatic" } });
    setManualChoice(enabled);
    setInvalidLength(false);
    setError("");
  }
  function fileReady(assetId) {
    workspace.client.edit({ draft: { source_asset_id: assetId, file_mode: manualFile ? undefined : "automatic" } });
    setError("");
    if (!publishing && !manualFile && !fileDisabled && !invalidPreferences) onSubmit(undefined, undefined, "automatic");
  }
  function useLink() {
    workspace.client.edit({ draft: { source_asset_id: undefined, file_mode: undefined } });
    setManualChoice(false);
    setInvalidLength(false);
    setError("");
  }
  const handleSubmit = event => {
    event.preventDefault();
    if (busy || invalidPreferences) return;
    if (instagramSelected) {
      if (!instagram.disabled && confirmed && consent && url.trim()) instagram.submit(consent, workspace.draft);
      return;
    }
    if (publishing) {
      if (!confirmed || (upload ? fileDisabled : disabled)) return;
      if (!upload && !url.trim()) { setError("Attach an original or enter its saved YouTube link."); return; }
      try {
        const request = batchRequest(new FormData(event.currentTarget));
        onSubmit(undefined, undefined, upload ? "automatic" : undefined, undefined, request);
      } catch (issue) { setError(issue.message); }
      return;
    }
    if (upload) {
      if (!fileDisabled) onSubmit(undefined, undefined, manualFile ? undefined : "automatic");
      return;
    }
    if (manualFile) { setError("Choose a source video to review."); return; }
    if (!url.trim()) { setError("Choose a source video or enter a YouTube URL."); return; }
    if (!disabled) onSubmit();
  };
  const reset = onReset;
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && (job.status === "done" || job.status === "partial");
  const isError = job && job.status === "error";
  const sourceReady = job?.outcome === "manual_ready";
  const noCandidates = job?.outcome === "no_candidates";
  const record = feedback.details?.record;
  const automaticJob = !upload || (record?.id === job?.job_id && record?.stages.some(stage => stage.name === "selection"));
  const recoverImport = isError && !upload && canUpload && onReselect && job.stage === "import";
  const replacementId = replacement?.jobId === job?.job_id ? replacement?.assetId : undefined;
  const failedRender = job?.source_asset_id && record && record.id === job.job_id &&
    record.stages.some(stage => stage.name === "render" && stage.state === "failed");
  const unverifiedCuts = job?.error_detail?.code === "unverified_clip_suggestions" ||
    (record?.id === job?.job_id && record?.errors?.some(error => error.code === "unverified_clip_suggestions"));

  return (
    <div>
      <JobFeedback {...feedback} onReset={onEditDraft} />
      {!job && (
        <form style={s.inputSection} className="creation-form" onSubmit={handleSubmit}
          onChange={event => { if (event.target.name !== "confirmed") setConfirmed(false); }}>
          {instagram && !manualFile && !upload && <div className="pub pub-switch">
            <div className="pub-row">
              <label className="pub-check"><input type="checkbox" checked={optIn} disabled={busy}
                onChange={event => setOptIn(event.target.checked)} /><strong>Auto-post all clips</strong></label>
              <RouteLink className="project-back" href="/publishing">View Instagram queue</RouteLink>
            </div>
            {instagramSelected && <p>{!instagramPublicPosting && "Public sending is off. "}
              Use a YouTube link you have permission to clip and republish. You can attach an original from the queue.</p>}
          </div>}
          {simulation && !manualFile && <div className="pub pub-switch">
            <label className="pub-check"><input type="checkbox" checked={optIn} disabled={busy}
              onChange={event => setOptIn(event.target.checked)} />
              <strong>Publish all clips</strong><small>Simulation only</small></label>
            {publishing && <p>Use a link already matched to your original, or attach the original below. Nothing goes live.</p>}
          </div>}
          {!manualFile && styleEnabled && <ClipStyleFields draft={workspace.draft} onEdit={edit} disabled={busy} />}
          {!manualFile && unavailableStyle && <div className="project-notice">
            <p>{clipStyles[style][0]} is saved in this draft. This server currently offers Best overall.</p>
            <button type="button" className="project-button" disabled={busy} onClick={() => edit("clip_style", undefined)}>Use Best overall</button>
          </div>}
          {!upload && !manualFile && <>
            <label style={s.sectionTitle} htmlFor="clip-url">YouTube URL</label>
            <div style={s.inputRow} className="clip-input-row">
                <input id="clip-url" style={s.input} type="url" maxLength={2048} placeholder="https://youtube.com/watch?v=..."
                value={url} disabled={busy} onChange={event => edit("url", event.target.value)} />
              {!queueing && <button style={s.btnPrimary} type="submit" disabled={disabled || invalidPreferences || busy}>{submitting ? "SUBMITTING…" : "FIND CLIPS →"}</button>}
            </div>
          </>}
          {!instagramSelected && (canUpload || upload || manualFile) && <div className="clip-device-source">
            <label className="clip-file-choice"><input type="checkbox" checked={manualFile} disabled={busy}
              onChange={event => chooseManual(event.target.checked)} />Choose a cut manually</label>
            <VideoUpload purpose="source" assetId={upload} automatic={!manualFile} onBusy={setUploading} waitForConsent={publishing}
              disabled={!canUpload || fileDisabled || invalidPreferences || submitting} onChange={fileReady} />
            {upload && <div className="clip-source-actions">
              {!publishing && <button style={s.btnPrimary} type="submit" disabled={fileDisabled || busy || invalidPreferences}>
                {submitting ? "Starting…" : manualFile ? "Review video" : "Find clips from this file"}
              </button>}
              <button type="button" className="project-button subtle" disabled={busy}
                onClick={useLink}>Use a YouTube link</button>
            </div>}
          </div>}
          <ClipLayoutChoice legend={manualFile ? "Clip layout" : "Layout for these clips"} includeGameplay={includeGameplay}
            gameplay={workspace.draft.gameplay} onGameChange={value => edit("gameplay", value)}
            onChange={value => edit("include_gameplay", value)} disabled={busy} />
          <ClipCaptionChoice legend="Captions for these clips" includeCaptions={workspace.draft.include_captions ?? !manualFile}
            onChange={value => edit("include_captions", value)} disabled={busy}>
            {manualFile ? "With captions, Clipr transcribes the uploaded audio for your cut." : "You can change captions on each finished clip."}
          </ClipCaptionChoice>
          {!manualFile && <fieldset className="clip-preferences" disabled={busy}
            onChange={event => setInvalidLength(Boolean(event.currentTarget.querySelector("input:invalid")))}>
              <legend>Clip preferences (optional)</legend>
              {styleEnabled === false && <><label htmlFor="clip-audience">Audience</label>
                <textarea id="clip-audience" style={s.textarea} rows={2} maxLength={500}
                  placeholder="Interested newcomers" value={audience ?? ""}
                  onChange={event => edit("audience", event.target.value || undefined)} /></>}
              <div className="clip-preference-limits">
                <DurationInput id="clip-min-duration" label="Minimum length (seconds)" value={min} invalid={invalidRange}
                  onChange={value => edit("min_duration_seconds", value)} />
                <DurationInput id="clip-max-duration" label="Maximum length (seconds)" value={max} invalid={invalidRange}
                  onChange={value => edit("max_duration_seconds", value)} />
                <div>
                  <label htmlFor="clip-count">Maximum clips</label>
                  <select id="clip-count" style={s.select} value={count ?? ""}
                    onChange={event => edit("max_clips", event.target.value ? Number(event.target.value) : undefined)}>
                    <option value="">Up to 5 (default)</option>
                    {[1, 2, 3, 4, 5].map(number => <option key={number} value={number}>{number}</option>)}
                  </select>
                </div>
              </div>
              <p id="clip-limits-help" className={invalidRange || invalidLength ? "clip-limit-error" : undefined} aria-live="polite">
                {invalidRange ? "Minimum length must be at or below maximum length."
                  : invalidLength ? "Use whole seconds from 1 to 88." : "Leave lengths blank to fit the moment, from 1 to 88 seconds."}
              </p>
          </fieldset>}
          {publishing && <PublishingOptions draft={workspace.draft} confirmed={confirmed} onConfirm={setConfirmed}
            disabled={busy || invalidPreferences || (upload ? fileDisabled : disabled)} />}
          {instagramSelected && <InstagramQueueOptions source={url} maxClips={count ?? 5} confirmed={confirmed} onConfirm={setConfirmed} onConsent={setConsent}
            disabled={busy || instagram.disabled} canSubmit={Boolean(consent && url.trim() && !invalidPreferences)} />}
          {instagram?.busy && <p role="status">Checking the saved queue receipt…</p>}
          {instagram?.error && <div className="project-notice" role="alert">{instagram.error}
            {instagram.retry && <div className="pub-actions"><button type="button" className="project-button subtle"
              onClick={instagram.recover}>Check saved submission</button></div>}
          </div>}
          <SubmissionFeedback {...feedback} />
        </form>
      )}

      {job?.selection_summary && <ClipSearchSummary summary={job.selection_summary} message={noCandidates ? job.message : undefined} />}

      {isProcessing && <>
        <ProcessingView job={job} steps={CLIP_STEPS} />
        {job.clips?.length > 0 && <ul aria-label="Finished clip downloads">
          {job.clips.map(clip => <li key={clip.clip_number}>
            <a className="project-back" href={legacyUrl(clip.download_url)} download={`clip_${clip.clip_number}.mp4`}>
              Download clip {clip.clip_number} · {clip.title}
            </a>
          </li>)}
        </ul>}
      </>}

      {isError && <>
        {recoverImport ? <section className="project-notice clip-file-recovery" aria-label="Continue with your video">
          <h2>Continue with your video</h2>
          <p>{job.error || job.message}</p>
          <VideoUpload key={job.job_id} purpose="source" sourceJobId={job.job_id}
            assetId={replacementId} automatic disabled={fileDisabled || submitting} onBusy={setUploading}
            onChange={assetId => {
              setReplacement({ jobId: job.job_id, assetId });
              if (!fileDisabled) onReselect(job.job_id, assetId);
            }} />
          {replacementId && (submitting ? <p role="status">Starting clips from your video…</p>
            : <button type="button" className="job-button" disabled={fileDisabled || uploading || feedback.canRecover}
              onClick={() => onReselect(job.job_id, replacementId)}>Find clips from this file</button>)}
          <div className="clip-recovery-links">
            <a href="https://support.google.com/youtube/answer/56100" target="_blank" rel="noreferrer">How to download your own YouTube upload</a>
            <button type="button" className="project-button subtle" disabled={busy} onClick={onEditDraft}>Return to saved input</button>
          </div>
        </section> : <JobError job={job} steps={CLIP_STEPS} onReset={onEditDraft} />}
        {automaticJob && onReselect && ["transcription", "selection", "render"].includes(job.stage) && job.source_asset_id &&
          <button className="job-button" disabled={upload ? fileDisabled : disabled} onClick={() => onReselect(job.job_id)}>Retry from saved video</button>}
      </>}

      {isDone && (
        <div>
          <div style={s.resultsHeader}>
            <div>
              <div style={s.resultsTitle}>{sourceReady ? "VIDEO READY TO REVIEW" : noCandidates ? "NO SUGGESTED CLIPS" : job.clips.length + (job.clips.length === 1 ? " CLIP RESULT" : " CLIP RESULTS")}</div>
              <div style={s.resultsSub}>{sourceReady || noCandidates ? job.message : resultMessage(job)}</div>
              {job.clips.length > 0 && <p className="job-muted">Open Review cut to add or remove gameplay for an individual clip.</p>}
            </div>
            <button style={s.btnOutline} onClick={reset}>← NEW VIDEO</button>
            {automaticJob && onReselect && (noCandidates || failedRender || unverifiedCuts || job.clips.some(clip => clip.selection_method === "transcript_draft")) &&
              <button className="job-button" disabled={upload ? fileDisabled : disabled} onClick={() => onReselect(job.job_id)}>
                {failedRender ? "Retry from saved video" : "Run selection again"}
              </button>}
            {noCandidates && <button className="job-button" onClick={onEditDraft}>RETURN TO SAVED INPUT</button>}
            {(sourceReady || noCandidates) && job.project_id && <RouteLink className="project-back"
              href={projectHref(job.project_id, { jobId: job.job_id, clipReview: "source" })}>Choose a manual interval</RouteLink>}
          </div>
          {styleEnabled && onRestyle && matchesClipSource(workspace.draft, job.selection_source) &&
            <details className="clip-restyle" key={job.job_id}>
              <summary>Try another style</summary>
              <form onSubmit={event => {
                event.preventDefault();
                if (!restyleDisabled && !invalidPreferences) onRestyle(job);
              }}>
                <ClipStyleFields draft={workspace.draft} onEdit={edit} disabled={busy} />
                <button className="job-button" disabled={restyleDisabled || invalidPreferences}>
                  {submitting ? "Starting…" : "Find clips in this style"}
                </button>
              </form>
            </details>}
          {simulation && <PublishingSummary status={status} />}
          <div style={s.clipsGrid}>
            {job.clips.map(clip => <ClipCard key={clip.clip_number} clip={clip} job={job} onEditDraft={onEditDraft}
              publishing={status}
              onSaved={workspace.client.load} onOpenFraming={onOpenFraming} />)}
          </div>
        </div>
      )}
      <JobDetails {...feedback} steps={CLIP_STEPS} />
    </div>
  );
}
