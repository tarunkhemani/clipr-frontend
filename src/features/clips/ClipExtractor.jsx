import { useEffect, useState } from "react";
import { legacyUrl } from "../../api/config.js";
import { styles as s } from "../../ui/styles.js";
import { JobFeedback } from "../../components/JobFeedback.jsx";
import { ProcessingView } from "../../components/ProcessingView.jsx";
import { SubmissionFeedback } from "../../components/SubmissionFeedback.jsx";
import { JobError } from "../../components/JobError.jsx";
import { ClipCard } from "./ClipCard.jsx";
import { ClipCaptionChoice, ClipLayoutChoice } from "./ClipLayoutChoice.jsx";
import { JobDetails } from "../../components/JobDetails.jsx";
import { VideoUpload } from "../../components/VideoUpload.jsx";
import { resultMessage } from "../../jobPresentation.js";
import { projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";

const CLIP_STEPS = [
  { id: "import", label: "Downloading and checking video" },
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

export function ClipExtractor({ workspace, feedback, disabled, canUpload, onSubmit, onReset, onEditDraft, onOpenFraming, onReselect }) {
  const { url, source_asset_id: upload, audience, min_duration_seconds: min, max_duration_seconds: max, max_clips: count } = workspace.draft;
  const [uploading, setUploading] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const invalidRange = !upload && min != null && max != null && min > max;
  const edit = (key, value) => workspace.client.edit({ draft: { [key]: value } });

  const { job, submitting, setError } = feedback;
  const handleSubmit = event => {
    event.preventDefault();
    if (!upload && !url.trim()) { setError("Choose a source video or enter a YouTube URL."); return; }
    if (invalidRange || disabled || uploading) return;
    onSubmit();
  };
  const reset = onReset;
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && (job.status === "done" || job.status === "partial");
  const isError = job && job.status === "error";
  const sourceReady = job?.outcome === "manual_ready";
  const noCandidates = job?.outcome === "no_candidates";
  const record = feedback.details?.record;
  const failedRender = job?.source_asset_id && record && record.id === job.job_id &&
    record.stages.some(stage => stage.name === "render" && stage.state === "failed");
  const unverifiedCuts = job?.error_detail?.code === "unverified_clip_suggestions" ||
    (record?.id === job?.job_id && record?.errors?.some(error => error.code === "unverified_clip_suggestions"));

  return (
    <div>
      <JobFeedback {...feedback} onReset={onEditDraft} />
      {!job && (
        <form style={s.inputSection} className="creation-form" onSubmit={handleSubmit}>
          {!upload && <>
            <label style={s.sectionTitle} htmlFor="clip-url">YouTube URL</label>
            <div style={s.inputRow} className="clip-input-row">
                <input id="clip-url" style={s.input} type="url" maxLength={2048} placeholder="https://youtube.com/watch?v=..."
                value={url} onChange={event => edit("url", event.target.value)} />
            </div>
          </>}
          <ClipLayoutChoice legend={upload ? "Clip layout" : "Layout for these clips"} includeGameplay={workspace.draft.include_gameplay ?? true}
            onChange={value => edit("include_gameplay", value)} disabled={submitting}>
            Gameplay adds GTA V footage by Dope Gameplays below your video. Both layouts keep your original audio.
          </ClipLayoutChoice>
          <ClipCaptionChoice legend="Captions for these clips" includeCaptions={workspace.draft.include_captions ?? !upload}
            onChange={value => edit("include_captions", value)} disabled={submitting}>
            {upload ? "With captions, Clipr transcribes the uploaded audio for your cut." : "You can change captions on each finished clip."}
          </ClipCaptionChoice>
          {!upload && <fieldset className="clip-preferences">
              <legend>Clip preferences (optional)</legend>
              <label htmlFor="clip-audience">Audience</label>
              <textarea id="clip-audience" style={s.textarea} rows={2} maxLength={500}
                placeholder="Interested newcomers" value={audience ?? ""}
                onChange={event => edit("audience", event.target.value || undefined)} />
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
              <p id="clip-limits-help" className={invalidRange ? "clip-limit-error" : undefined} aria-live="polite">
                {invalidRange ? "Minimum length must be at or below maximum length."
                  : "Leave lengths blank to fit the moment, from 1 to 88 seconds."}
              </p>
          </fieldset>}
          {!upload && <button style={s.btnPrimary} type="submit" disabled={disabled || invalidRange || uploading}>{submitting ? "SUBMITTING…" : "FIND CLIPS →"}</button>}
          <VideoUpload purpose="source" assetId={upload} onBusy={setUploading} disabled={!canUpload || submitting}
            onChange={assetId => { edit("source_asset_id", assetId); setError(""); }} />
          {upload && <div className="clip-source-actions">
            <button style={s.btnPrimary} type="submit" disabled={disabled || uploading}>{submitting ? "SUBMITTING…" : "Review video"}</button>
            <button type="button" className="project-button" disabled={uploading || submitting}
              onClick={() => edit("source_asset_id", undefined)}>Use a YouTube link</button>
          </div>}
          <SubmissionFeedback {...feedback} />
        </form>
      )}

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
        <JobError job={job} steps={CLIP_STEPS} onReset={onEditDraft} />
        {!upload && canUpload && onReselect && job.stage === "import" && <div className="clip-source-actions">
          <VideoUpload key={job.job_id} purpose="source" sourceJobId={job.job_id}
            assetId={replacement?.jobId === job.job_id ? replacement.assetId : undefined}
            disabled={disabled} onBusy={setUploading}
            onChange={assetId => setReplacement({ jobId: job.job_id, assetId })} />
          <button type="button" className="job-button" disabled={disabled || uploading || replacement?.jobId !== job.job_id}
            onClick={() => onReselect(job.job_id, replacement.assetId)}>Find clips from this file</button>
        </div>}
        {!upload && onReselect && ["transcription", "selection", "render"].includes(job.stage) && job.source_asset_id &&
          <button className="job-button" disabled={disabled} onClick={() => onReselect(job.job_id)}>Retry from saved video</button>}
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
            {!upload && onReselect && (noCandidates || failedRender || unverifiedCuts || job.clips.some(clip => clip.selection_method === "transcript_draft")) &&
              <button className="job-button" disabled={disabled} onClick={() => onReselect(job.job_id)}>
                {failedRender ? "Retry from saved video" : "Run selection again"}
              </button>}
            {noCandidates && <button className="job-button" onClick={onEditDraft}>RETURN TO SAVED INPUT</button>}
            {(sourceReady || noCandidates) && job.project_id && <RouteLink className="project-back"
              href={projectHref(job.project_id, { jobId: job.job_id, clipReview: "source" })}>Choose a manual interval</RouteLink>}
          </div>
          <div style={s.clipsGrid}>
            {job.clips.map(clip => <ClipCard key={clip.clip_number} clip={clip} job={job} onEditDraft={onEditDraft}
              onSaved={workspace.client.load} onOpenFraming={onOpenFraming} />)}
          </div>
        </div>
      )}
      <JobDetails {...feedback} steps={CLIP_STEPS} />
    </div>
  );
}
