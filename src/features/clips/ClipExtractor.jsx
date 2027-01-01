import { useEffect, useRef, useState } from "react";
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
import { ClipSearchSummary, ClipStyleFields, SpokenLanguage } from "./ClipStyleFields.jsx";
import { clipStyles, matchesClipSource } from "./clipStyles.js";
import { PartPicker, videoLengths } from "./PartPicker.jsx";
import { draftPart, limitText, needsPart, partEdit, partProblem, partText, linkedVideo, linkProblem, linkWords, queueLinkProblem } from "./videoPart.js";
import { JobDetails } from "../../components/JobDetails.jsx";
import { VideoUpload } from "../../components/VideoUpload.jsx";
import { clipShortfall } from "../../jobPresentation.js";
import { projectHref } from "../../projectRoutes.js";
import { draftGameplay, lastGameplay, rememberGameplay } from "./gameplayChoice.js";
import { RouteLink } from "../projects/RouteLink.jsx";

// The job found that the video needs a part, or another one.
const PART_ERRORS = new Set(["import_too_long", "import_part_invalid", "import_part_outside_video"]);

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

export function ClipExtractor({ workspace, feedback, disabled, fileDisabled = disabled, canUpload, styleEnabled, simulation, instagram, instagramPublicPosting, canPost, longestVideo, linksOff,
  onSubmit, onReset, onEditDraft, onOpenFraming, onReselect, onTranscribeAgain, onRestyle, restyleDisabled }) {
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
  const [last] = useState(() => lastGameplay());
  const { include_gameplay: includeGameplay, gameplay } = draftGameplay(workspace.draft, last);
  const [optIn, setOptIn] = useState(false);
  const { job, submitting, setError } = feedback;
  // A part is only for a link, and the simulation takes whole videos.
  const usesLink = !upload && !manualFile, picking = usesLink && !job && !(simulation && optIn);
  const publishing = simulation && optIn && !manualFile;
  const instagramSelected = instagram && optIn && usesLink;
  const queueing = publishing || instagramSelected;
  const videoId = linkedVideo(url)?.url ?? null, lastVideo = useRef(videoId);
  const [partWanted, setPartWanted] = useState(false), [badTimes, setBadTimes] = useState({}), [partForm, setPartForm] = useState(0), [checking, setChecking] = useState(null);
  const length = videoLengths.known(videoId);
  const part = draftPart(workspace.draft), partOpen = Boolean(partWanted || part || needsPart(length, longestVideo));
  const wrongPart = picking && partOpen ? partProblem({ ...part, badStart: badTimes.start, badEnd: badTimes.end },
    { seconds: length?.seconds, longest: longestVideo }) : null;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function checkLength() {
    setChecking(videoId);
    const found = await videoLengths.ask(videoId, url.trim());
    if (mounted.current) setChecking(current => current === videoId ? null : current);
    return found;
  }
  // The queue has to know before a link waits in it. A link that is being typed can name several videos on the way.
  const askLength = picking && (partOpen || instagramSelected) && videoId && !length;
  useEffect(() => {
    if (!askLength) return;
    const wait = setTimeout(checkLength, partOpen ? 0 : 600);
    return () => clearTimeout(wait);
  }, [Boolean(askLength), partOpen, videoId]);
  const otherProblem = includeGameplay && !gameplay ? { text: "Choose which gameplay to use, or pick Clip only.", find: "[name=gameplay]" }
    : manualFile ? null
    : missingCustomDetail ? { text: "Describe the clips you want.", find: ".clip-style-fields textarea" }
    : unavailableStyle ? { text: "Pick a clip style this server offers.", find: ".project-notice button" }
    : invalidRange ? { text: "Minimum length must be at or below maximum length.", find: "#clip-min-duration" }
    : invalidLength ? { text: "Use whole seconds from 1 to 88.", find: ".clip-preferences input:invalid" } : null;
  const wrongLink = instagramSelected && !job ? queueLinkProblem(url, linksOff) : null;
  const problem = (wrongLink && { text: wrongLink, find: "#clip-url" }) ?? wrongPart ?? otherProblem;
  const [leftLink, setLeftLink] = useState(false);
  const invalidPreferences = Boolean(problem);
  const form = useRef(null);
  const [hint, setHint] = useState("");
  // The form stays usable while an answer is missing. Pressing the button says what is missing and goes there.
  function point({ text, find }) {
    setHint(text);
    const field = form.current?.querySelector(find);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }
  // Save the starting choice with the draft before it is submitted.
  function settle() {
    const choice = { include_gameplay: includeGameplay, gameplay };
    rememberGameplay(choice);
    if (workspace.draft.include_gameplay === undefined && !workspace.draft.gameplay) workspace.client.edit({ draft: choice });
    return { ...workspace.draft, ...choice };
  }
  const edit = (key, value) => workspace.client.edit({ draft: { [key]: value } });
  function changePart(chosen, bad = {}) {
    setPartWanted(Boolean(chosen));
    setBadTimes(bad);
    workspace.client.edit({ draft: partEdit(workspace.draft, chosen) });
  }
  function changeLink(value) {
    const id = linkedVideo(value)?.url, another = id && lastVideo.current && id !== lastVideo.current;
    if (id) lastVideo.current = id;
    if (another) { setPartWanted(false); setBadTimes({}); setPartForm(count => count + 1); }
    workspace.client.edit({ draft: { url: value, ...(another ? { part_start_seconds: undefined, part_end_seconds: undefined } : {}) } });
  }
  function chooseAutoPost(enabled) {
    if (enabled && simulation && (partWanted || part)) changePart(null);
    setOptIn(enabled);
  }

  const [confirmed, setConfirmed] = useState(false);
  const [consent, setConsent] = useState(null);
  const status = usePublishingStatus(simulation && ["done", "partial"].includes(job?.status) ? job.job_id : null);
  useEffect(() => { setConfirmed(false); }, [upload, url, manualFile, instagram?.error]);
  const [starting, setStarting] = useState(false);
  const busy = uploading || submitting || starting || instagram?.busy;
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
    if (publishing || manualFile || fileDisabled) return;
    if (otherProblem) { point(otherProblem); return; }
    settle();
    onSubmit(undefined, undefined, "automatic");
  }
  function useLink() {
    workspace.client.edit({ draft: { source_asset_id: undefined, file_mode: undefined } });
    setManualChoice(false);
    setInvalidLength(false);
    setError("");
  }
  const handleSubmit = event => {
    event.preventDefault();
    if (busy) return;
    if (problem) { point(problem); return; }
    if (instagramSelected) {
      if (instagram.disabled || !confirmed || !consent) return;
      if (!part && longestVideo && !length?.seconds) startWhole();
      else start.current();
      return;
    }
    if (publishing) {
      if (!confirmed || (upload ? fileDisabled : disabled)) return;
      if (!upload && !url.trim()) { setError("Attach an original or enter its saved YouTube link."); return; }
      try {
        const request = batchRequest(new FormData(event.currentTarget));
        settle();
        onSubmit(undefined, undefined, upload ? "automatic" : undefined, undefined, request);
      } catch (issue) { setError(issue.message); }
      return;
    }
    if (upload) {
      if (fileDisabled) return;
      settle();
      onSubmit(undefined, undefined, manualFile ? undefined : "automatic");
      return;
    }
    if (manualFile) { setError("Choose a source video to review."); return; }
    if (!url.trim()) { point({ text: `Paste a ${linkWords(linksOff).sites} link here, or choose a video file below.`, find: "#clip-url" }); return; }
    if (linkProblem(url, linksOff)) { point({ text: linkProblem(url, linksOff), find: "#clip-url" }); return; }
    if (disabled) return;
    settle();
    if (!part && longestVideo && videoId && !length?.seconds) { startWhole(); return; }
    onSubmit();
  };
  // Asks for the length first, so that a video that is too long gets a part instead of a failed job.
  async function startWhole() {
    setStarting(true);
    const found = await checkLength();
    if (!mounted.current) return;
    setStarting(false);
    if (needsPart(found, longestVideo)) setTooLong(count => count + 1);
    else start.current();
  }
  const [tooLong, setTooLong] = useState(0);
  useEffect(() => {
    const field = tooLong ? form.current?.querySelector("#part-start") : null;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [tooLong]);
  // The page can have changed while the length was asked, so the job or queue entry starts with what it is given now.
  const start = useRef(null);
  start.current = instagramSelected ? () => { if (!instagram.disabled && confirmed && consent) instagram.submit(consent, settle()); } : () => onSubmit();
  const reset = onReset;
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && (job.status === "done" || job.status === "partial");
  const isError = job && job.status === "error";
  const jobPart = job?.source_part;
  const partFailed = isError && PART_ERRORS.has(job.error_detail?.code);
  function pickPart() {
    if (job.error_detail.code === "import_too_long" && !jobPart) videoLengths.tooLong(videoId);
    onEditDraft();
  }
  const hasClips = Boolean(isDone && job.clips?.length);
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
      <JobFeedback {...feedback} onReset={onEditDraft} clipsShown={hasClips} />
      {!job && (
        <form style={s.inputSection} className="creation-form" ref={form} onSubmit={handleSubmit}
          onChange={event => { if (event.target.name !== "confirmed") { setHint(""); setConfirmed(false); } }}>
          {instagram && !manualFile && !upload && <div className="pub pub-switch">
            <div className="pub-row">
              <label className="pub-check"><input type="checkbox" checked={optIn} disabled={busy}
                onChange={event => chooseAutoPost(event.target.checked)} /><strong>Auto-post all clips</strong></label>
              <RouteLink className="project-back" href="/publishing">View posting queue</RouteLink>
            </div>
            {instagramSelected && <p>{!instagramPublicPosting && "Public sending is off. "}
              Use a {linkWords(linksOff).sites} link you have permission to clip and republish. You can attach an original from the queue.</p>}
          </div>}
          {simulation && !manualFile && <div className="pub pub-switch">
            <label className="pub-check"><input type="checkbox" checked={optIn} disabled={busy}
              onChange={event => chooseAutoPost(event.target.checked)} />
              <strong>Publish all clips</strong><small>Simulation only</small></label>
            {publishing && <p>Use a link already matched to your original, or attach the original below. Nothing goes live.</p>}
          </div>}
          {!manualFile && styleEnabled && <ClipStyleFields draft={workspace.draft} onEdit={edit} disabled={busy} />}
          {!manualFile && unavailableStyle && <div className="project-notice">
            <p>{clipStyles[style][0]} is saved in this draft. This server currently offers Best overall.</p>
            <button type="button" className="project-button" disabled={busy} onClick={() => edit("clip_style", undefined)}>Use Best overall</button>
          </div>}
          {!upload && !manualFile && <>
            <label style={s.sectionTitle} htmlFor="clip-url">{publishing ? "YouTube link" : `${linkWords(linksOff).sites} link`}</label>
            <div style={s.inputRow} className="clip-input-row">
                <input id="clip-url" style={s.input} type="url" maxLength={2048} placeholder={publishing ? "https://youtube.com/watch?v=..." : linkWords(linksOff).example}
                value={url} disabled={busy} onChange={event => { setLeftLink(false); changeLink(event.target.value); }}
                onBlur={() => setLeftLink(true)} aria-invalid={Boolean(wrongLink && url.trim() && leftLink) || undefined} />
              {!queueing && <button style={s.btnPrimary} type="submit" disabled={disabled || busy}>{starting ? "CHECKING…" : submitting ? "SUBMITTING…" : "FIND CLIPS →"}</button>}
            </div>
            {!publishing && <PartPicker key={partForm} open={partOpen} part={part} bad={badTimes} length={length} checking={checking === videoId && videoId !== null}
              longest={longestVideo} problem={wrongPart} showProblem={Boolean(hint)} showLength={Boolean(instagramSelected)} disabled={busy}
              onOpen={open => changePart(open ? {} : null)} onChange={changePart} />}
            {(hint && !publishing) || (wrongLink && url.trim() && leftLink) ? <p className="form-problem" role="alert">{hint || wrongLink}</p> : null}
          </>}
          {!instagramSelected && (canUpload || upload || manualFile) && <div className="clip-device-source">
            <label className="clip-file-choice"><input type="checkbox" checked={manualFile} disabled={busy}
              onChange={event => chooseManual(event.target.checked)} />Choose a cut manually</label>
            <VideoUpload purpose="source" assetId={upload} automatic={!manualFile} onBusy={setUploading} waitForConsent={publishing}
              disabled={!canUpload || fileDisabled || submitting} onChange={fileReady} />
            {upload && <div className="clip-source-actions">
              {!publishing && <button style={s.btnPrimary} type="submit" disabled={fileDisabled || busy}>
                {submitting ? "Starting…" : manualFile ? "Review video" : "Find clips from this file"}
              </button>}
              <button type="button" className="project-button subtle" disabled={busy}
                onClick={useLink}>Use a link instead</button>
            </div>}
            {hint && !queueing && (upload || manualFile) && <p className="form-problem" role="alert">{hint}</p>}
          </div>}
          <ClipLayoutChoice legend={manualFile ? "Clip layout" : "Layout for these clips"} includeGameplay={includeGameplay}
            gameplay={gameplay} invalid={includeGameplay && !gameplay && Boolean(hint || queueing)}
            onGameChange={value => workspace.client.edit({ draft: { include_gameplay: true, gameplay: value } })}
            onChange={value => workspace.client.edit({ draft: { include_gameplay: value, ...(value ? { gameplay: gameplay ?? last.gameplay } : {}) } })} disabled={busy} />
          <ClipCaptionChoice legend="Captions for these clips" includeCaptions={workspace.draft.include_captions ?? !manualFile}
            onChange={value => edit("include_captions", value)} disabled={busy}>
            {manualFile ? "With captions, Clipr transcribes the uploaded audio for your cut." : "You can change captions on each finished clip."}
          </ClipCaptionChoice>
          {!manualFile && <fieldset className="clip-preferences" disabled={busy}
            onChange={event => setInvalidLength(Boolean(event.currentTarget.querySelector("input:invalid")))}>
              <legend>Clip preferences (optional)</legend>
              <SpokenLanguage draft={workspace.draft} onEdit={edit} disabled={busy} />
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
                  : invalidLength ? "Use whole seconds from 1 to 88." : "Leave lengths blank to fit the moment, from 8 to 88 seconds. A quick moment can be shorter."}
              </p>
          </fieldset>}
          {queueing && otherProblem && <p className="form-problem" role="status">{otherProblem.text}</p>}
          {publishing && <PublishingOptions draft={workspace.draft} confirmed={confirmed} onConfirm={setConfirmed}
            disabled={busy || invalidPreferences || (upload ? fileDisabled : disabled)} />}
          {instagramSelected && <InstagramQueueOptions source={linkedVideo(url)?.url ?? url.trim()} site={linkedVideo(url)?.name} maxClips={count ?? 5} confirmed={confirmed} onConfirm={setConfirmed} onConsent={setConsent}
            disabled={busy || instagram.disabled} problem={problem} onPoint={point} />}
          {starting && instagramSelected && <p role="status">Checking how long this video is…</p>}
          {instagram?.busy && <p role="status">Checking the saved queue receipt…</p>}
          {instagram?.error && <div className="project-notice" role="alert">{instagram.error}
            {instagram.retry && <div className="pub-actions"><button type="button" className="project-button subtle"
              onClick={instagram.recover}>Check saved submission</button></div>}
          </div>}
          <SubmissionFeedback {...feedback} />
        </form>
      )}

      {jobPart && !hasClips && <p className="clip-part-used">Only {partText(jobPart)} of the video</p>}

      {job?.selection_summary && !hasClips && <ClipSearchSummary summary={job.selection_summary} message={noCandidates ? job.message : undefined} />}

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
          <p>{partFailed && !jobPart ? `This video is too long to use whole.${longestVideo ? ` Choose a part of up to ${limitText(longestVideo)}, or upload a shorter file.` : ""}` : job.error || job.message}</p>
          {partFailed && <button type="button" className="job-button" disabled={busy} onClick={pickPart}>
            {jobPart ? "Choose another part" : "Choose a part of this video"}</button>}
          {jobPart && !partFailed && <p>Upload a file with only {partText(jobPart)} of the video.</p>}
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
            {(linkedVideo(url)?.site ?? "youtube") === "youtube" &&
              <a href="https://support.google.com/youtube/answer/56100" target="_blank" rel="noreferrer">How to download your own YouTube upload</a>}
            <button type="button" className="project-button subtle" disabled={busy} onClick={onEditDraft}>Return to saved input</button>
          </div>
        </section> : <JobError job={job} steps={CLIP_STEPS} onReset={onEditDraft} />}
        {automaticJob && onReselect && ["transcription", "selection", "render"].includes(job.stage) && job.source_asset_id &&
          <button className="job-button" disabled={upload ? fileDisabled : disabled} onClick={() => onReselect(job.job_id)}>Retry from saved video</button>}
      </>}

      {isDone && (
        <div>
          <div style={s.resultsHeader} className="clip-results-header">
            <div>
              <div style={s.resultsTitle}>{sourceReady ? "VIDEO READY TO REVIEW" : noCandidates ? "NO SUGGESTED CLIPS" : job.clips.length + (job.clips.length === 1 ? " CLIP READY" : " CLIPS READY")}</div>
              {jobPart && hasClips && <p className="clip-part-used">From {partText(jobPart)} of the video</p>}
              {hasClips ? clipShortfall(job) && <p className="job-muted">{clipShortfall(job)}</p>
                : <div style={s.resultsSub}>{job.message}</div>}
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
          {simulation && <PublishingSummary status={status} />}
          <div style={s.clipsGrid} className="clip-results">
            {job.clips.map(clip => <ClipCard key={clip.clip_number} clip={clip} job={job} canPost={canPost} publicPosting={instagramPublicPosting} onEditDraft={onEditDraft}
              publishing={status}
              onSaved={workspace.client.load} onOpenFraming={onOpenFraming} />)}
          </div>
          {hasClips && job.selection_summary && <details className="clip-restyle" key={"search-" + job.job_id}>
            <summary>How these clips were found</summary>
            <ClipSearchSummary summary={job.selection_summary} message={clipShortfall(job)} />
          </details>}
          {styleEnabled && onRestyle && matchesClipSource(workspace.draft, job.selection_source) &&
            <details className="clip-restyle" key={job.job_id}>
              <summary>Try another style</summary>
              <form onSubmit={event => {
                event.preventDefault();
                if (restyleDisabled || problem) return;
                settle();
                onRestyle(job);
              }}>
                <ClipStyleFields draft={workspace.draft} onEdit={edit} disabled={busy} />
                <button className="job-button" disabled={restyleDisabled || invalidPreferences}>
                  {submitting ? "Starting…" : "Find clips in this style"}
                </button>
                {problem && <p className="form-problem" role="status">{problem.text}{includeGameplay && !gameplay && " Open the saved input to change it."}</p>}
              </form>
            </details>}
          {automaticJob && onTranscribeAgain && job.source_asset_id && matchesClipSource(workspace.draft, job.selection_source) &&
            <details className="clip-restyle" key={"again-" + job.job_id}>
              <summary>Wrong or missing words?</summary>
              <p className="job-muted">Clipr can listen to the whole {jobPart ? "part" : "video"} once more and look for new clips. This uses your Groq
                and ChatGPT limits. The clips on this page stay as they are.</p>
              <SpokenLanguage draft={workspace.draft} onEdit={edit} disabled={busy} />
              <button type="button" className="job-button" disabled={upload ? fileDisabled : disabled}
                onClick={() => { settle(); onTranscribeAgain(job); }}>{submitting ? "Starting…" : "Transcribe again"}</button>
            </details>}
        </div>
      )}
      <JobDetails {...feedback} steps={CLIP_STEPS} closed={hasClips} />
    </div>
  );
}
