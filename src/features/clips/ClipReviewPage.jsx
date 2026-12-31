import { useEffect, useRef, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { cropFromControls, cropZoom, fillAperture, minimumCropZoom, sourcePanelHeight } from "../../framingClient.js";
import { formatTime, secondsToUs } from "../../playbackTiming.js";
import { projectHref } from "../../projectRoutes.js";
import { boundedRead } from "../../readClient.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { ClipExportPanel } from "./ClipExportPanel.jsx";
import { ClipCaptionChoice, ClipLayoutChoice } from "./ClipLayoutChoice.jsx";
import { CaptionEditControls, ManualFramingControls } from "./ClipReviewControls.jsx";
import { SpeedChoice } from "./SpeedChoice.jsx";
import { collectEdits, noEdits, readKept, restoreEdits, savedSource, writeKept } from "./reviewEdits.js";
import { clockText, linkedPart } from "./videoPart.js";
import { displayTime } from "../../jobPresentation.js";
import { askBeforeLeaving } from "../../leaving.js";
import "../../ui/framing.css";
import "../../ui/clipReview.css";

const reviewStatus = {
  reviewed: "Transcript and context reviewed",
  model_transcript: "Selected from the full transcript",
  model_shortlist: "Selected from shortlisted transcript excerpts",
  transcript_draft: "Unranked transcript draft",
  legacy: "Saved clip suggestion",
};
const timeRange = interval => `${formatTime(interval.start_us)} – ${formatTime(interval.end_us)}`;
const portraitCanvas = { width: 1080, height: 1920 };
const sameBounds = (a, b) => a?.start_us === b?.start_us && a?.end_us === b?.end_us;

function checkReview(review, route, revision, outputId) {
  if (review.project_id !== route.projectId || review.job_id !== route.jobId || review.job_revision !== revision ||
      review.output_asset_id !== outputId || Boolean(review.proposed && review.cut_id) !== Boolean(outputId) ||
      (review.selection_method === "manual") !== !outputId) throw new Error("This review belongs to a different clip job.");
  const decision = review.decision;
  if (decision && (decision.job_id !== review.job_id || decision.output_asset_id !== outputId ||
      decision.cut_id !== review.cut_id || decision.source_asset_id !== review.source_asset.id ||
      decision.analysis_id !== review.analysis_id)) throw new Error("The saved review belongs to a different source.");
  const sequence = review.sequence, edit = sequence?.reviewed_cut, capture = sequence?.captured_clip;
  if ((sequence && (Boolean(capture) !== Boolean(outputId) || (!capture && !edit))) ||
      (capture && (capture.job_id !== review.job_id || capture.job_revision !== revision ||
        capture.source_asset_id !== review.source_asset.id || capture.output_asset_id !== outputId ||
        capture.cut_id !== review.cut_id || !sameBounds(capture.source, review.proposed))) ||
      (edit && (edit.job_id !== review.job_id || edit.analysis_id !== review.analysis_id ||
        edit.source_asset_id !== review.source_asset.id))) throw new Error("The revision belongs to a different cut.");
  const source = savedSource(review);
  if ((source && (source.end_us > review.source_asset.metadata.duration_us || source.end_us <= source.start_us)) ||
      (review.captions && review.captions.duration_us !== source?.end_us - source?.start_us)) {
    throw new Error("The saved interval and caption timing disagree.");
  }
  return review;
}

function intervalFromInput(values, durationUs) {
  if (!values || values.start === "" || values.end === "") return null;
  const start_us = Math.round(Number(values.start) * 1_000_000), end_us = Math.round(Number(values.end) * 1_000_000);
  return Number.isSafeInteger(start_us) && Number.isSafeInteger(end_us) && 0 <= start_us &&
    start_us < end_us && end_us <= durationUs ? { start_us, end_us } : null;
}

export default function ClipReviewPage({ route, onSaved }) {
  const api = useRef(null), video = useRef(null), timer = useRef(null), request = useRef(null), audition = useRef(null);
  if (!api.current) api.current = createProjectClient();
  const outputId = route.clipReview === "source" ? null : route.clipReview;
  const [review, setReview] = useState(null), [retry, setRetry] = useState(0), [error, setError] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(""), [playError, setPlayError] = useState("");
  const [view, setView] = useState(outputId ? "cut" : "source");
  // Everything changed on this page and not saved yet. `restored` says what came back from an earlier visit.
  const [edits, setEdits] = useState(null), [restored, setRestored] = useState(null), stored = useRef(false);
  const edit = patch => setEdits(current => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) }));
  const { bounds = null, text: textEdits = {}, style: styleEdits = {}, look: lookEdit = null, framing: framingDraft = null, gameplay: gameEdit = null,
    includeGameplay: gameplayEdit = null, includeCaptions: captionEdit = null, clipRate: clipRateEdit = null, gameplayRate: gameplayRateEdit = null } = edits ?? {};
  const [preview, setPreview] = useState(null), [frameNotice, setFrameNotice] = useState("");
  const context = view === "before" ? review?.before : view === "after" ? review?.after : null;
  const source = savedSource(review);
  const durationUs = review?.source_asset.metadata.duration_us;
  const interval = intervalFromInput(bounds, durationUs);
  const disabled = loading || Boolean(busy);
  const portrait = view === "cut" || view === "saved";
  const size = Number(styleEdits.size ?? review?.captions?.style.size);
  const includeGameplay = gameplayEdit ?? review?.include_gameplay;
  const game = gameEdit ?? review?.gameplay;
  const gameChanged = includeGameplay && game !== review?.gameplay;
  const layoutChanged = includeGameplay !== review?.include_gameplay;
  const savedClipRate = review?.clip_rate ?? "1/1";
  const clipRate = clipRateEdit ?? savedClipRate;
  const clipRateChanged = clipRate !== savedClipRate;
  const savedGameplayRate = review?.gameplay_rate ?? "1/1";
  const defaultGameRate = game === "subway" ? "3/2" : "1/1";
  const gameplayRate = includeGameplay ? gameplayRateEdit ?? (gameChanged ? defaultGameRate : savedGameplayRate) : "1/1";
  const gameplayRateChanged = gameplayRate !== savedGameplayRate;
  const includeCaptions = captionEdit ?? review?.include_captions;
  const captionsChanged = includeCaptions !== review?.include_captions;
  const savedLook = review?.captions?.style.look ?? "classic";
  const lookChanged = includeCaptions && lookEdit !== null && lookEdit !== savedLook;
  const canvas = review?.sequence || portraitCanvas;
  const picture = { width: canvas.width, height: sourcePanelHeight(canvas, includeGameplay) };
  const canSave = interval && (!includeGameplay || review?.include_gameplay || game) && (!includeCaptions || (Object.values(textEdits).every(text => text.trim()) &&
    (!Object.hasOwn(styleEdits, "size") || (Number.isInteger(size) && size >= 1 && size <= 300))));
  const back = projectHref(route.projectId, { jobId: route.jobId });
  const pending = review && edits ? collectEdits(review, edits) : null;
  const unsaved = !source || Boolean(pending);
  const unplaced = restored?.unplaced ?? [];

  useEffect(() => {
    if (!review || !edits) return;
    const keep = pending || unplaced.length ? { ...pending, ...(unplaced.length ? { unplaced } : {}) } : null;
    if (keep || stored.current) writeKept(route.jobId, outputId, keep);
    stored.current = Boolean(keep);
  }, [review, edits, restored]);
  useEffect(() => pending ? askBeforeLeaving("This clip has changes that are not saved. They stay in this browser, but the clip does not have them yet. Leave this page?")
    : undefined, [Boolean(pending)]);

  // Reading a clip puts unsaved changes back. After a save there are none.
  function loadEdit(value, kept = null) {
    const back = kept && restoreEdits(value, kept.edits);
    stored.current = Boolean(kept) || stored.current;
    setReview(value);
    setEdits(back ? back.edits : noEdits(value));
    setRestored(back && (collectEdits(value, back.edits) || back.unplaced.length) ? { at: kept.at, unplaced: back.unplaced } : null);
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    boundedRead(async signal => {
      const job = await api.current.job(route.jobId, signal);
      if (job.project_id !== route.projectId || job.kind !== "clip_extraction") throw new Error("This job belongs to a different project.");
      const value = checkReview(await api.current.clipReview(job.id, job.revision, outputId, signal), route, job.revision, outputId);
      await Promise.all([api.current.checkAssetContent(value.source_asset.id, signal),
        ...(outputId ? [api.current.checkAssetContent(outputId, signal, "video", route.jobId)] : [])]);
      return value;
    }, controller, 30000, "Loading the saved clip review timed out.").then(value => {
      if (!controller.signal.aborted) {
        loadEdit(value, readKept(route.jobId, outputId));
        setLoading(false);
      }
    }).catch(error => {
      if (error.name !== "AbortError") { setError(error.message); setLoading(false); }
    });
    return () => controller.abort();
  }, [route.projectId, route.jobId, outputId, retry]);

  useEffect(() => () => { clearTimeout(timer.current); request.current?.abort(); }, []);

  function stopAtEnd(element, range) {
    clearTimeout(timer.current);
    if (!range || element.paused) return;
    const end = range.end_us / 1_000_000;
    const remaining = end - element.currentTime;
    if (remaining <= 0) {
      element.pause();
      element.currentTime = end;
    } else {
      timer.current = setTimeout(() => stopAtEnd(element, range), Math.max(20, remaining * 1000 / element.playbackRate));
    }
  }

  function updateTransport(event) {
    const element = event.currentTarget;
    const range = context?.source || (view === "source" ? audition.current : null);
    if (range && element.currentTime < range.start_us / 1_000_000) {
      element.currentTime = range.start_us / 1_000_000;
    }
    stopAtEnd(element, range);
  }

  function loadContext(next) {
    video.current?.pause();
    clearTimeout(timer.current);
    audition.current = null;
    setPlayError(""); setView(next);
  }

  function setBoundary(edge, timeUs) {
    edit(current => ({ bounds: { ...current.bounds, [edge]: String(timeUs / 1_000_000) } }));
    setFrameNotice("");
  }

  function setPlayhead(edge) {
    if (!video.current || video.current.readyState < 1) return;
    setBoundary(edge, secondsToUs(video.current.currentTime, durationUs));
  }

  function play(element) {
    element.play().catch(error => {
      if (error.name !== "AbortError") setPlayError("Playback could not start. Try the video controls.");
    });
  }

  function auditionInterval() {
    if (!interval) return;
    setPlayError("");
    audition.current = interval;
    if (view !== "source") {
      video.current?.pause();
      setView("source");
    } else if (video.current?.readyState >= 1) {
      video.current.currentTime = interval.start_us / 1_000_000;
      play(video.current);
    }
  }

  async function operation(label, action, timeout = 30000) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError(""); setBusy(label);
    try {
      await boundedRead(action, controller, timeout, "The review operation timed out. Reload the saved review and try again.");
    } catch (error) {
      if (error.name !== "AbortError") setError(error.message);
    } finally {
      request.current = null;
      if (controller.signal.reason?.name !== "AbortError") setBusy("");
    }
  }

  const baseRequest = () => ({ schema_version: 1, revision: review.job_revision,
    expected_revision: review.current_revision, output_asset_id: outputId });

  function saveDecision(choice) {
    operation("Saving review…", async signal => {
      const result = await api.current.saveClipReview(review.job_id, { ...baseRequest(), choice }, signal);
      setReview(checkReview(result, route, review.job_revision, outputId));
      onSaved?.();
    });
  }

  function saveSequence() {
    if (!canSave) return;
    // Seconds that were not in the clip get their own crop, which takes about as long as they last.
    const shown = review.sequence?.reviewed_cut?.source || review.proposed;
    const longer = shown && (interval.start_us < shown.start_us || interval.end_us > shown.end_us);
    operation(longer ? "Saving cut and framing the added seconds…" : "Saving cut…", async signal => {
      const body = { ...baseRequest(), interval, caption_text: includeCaptions ? textEdits : {} };
      if (gameChanged) body.gameplay = game;
      if (layoutChanged) body.include_gameplay = includeGameplay;
      if (clipRateChanged) body.clip_rate = clipRate;
      if (gameplayRateChanged) body.gameplay_rate = gameplayRate;
      if (captionsChanged) body.include_captions = includeCaptions;
      if (lookChanged) body.caption_look = lookEdit;
      else if (includeCaptions && Object.keys(styleEdits).length) body.caption_style = { ...review.captions.style, ...styleEdits, size };
      if (framingDraft) {
        const { mode } = framingDraft;
        const crop = mode === "manual" ? [{ time_us: 0, ...cropFromControls(manualFraming, review.source_asset.metadata,
          picture, review.sequence?.items[0].crop[0]) }] : [];
        body.manual_framing = { mode, crop };
      }
      const result = checkReview(await api.current.editClipReview(review.job_id, body, signal), route, review.job_revision, outputId);
      if (!result.sequence?.reviewed_cut || !sameBounds(result.sequence.reviewed_cut.source, interval)) {
        throw new Error("The server returned a different saved interval. Reload the review.");
      }
      if ((gameChanged && result.gameplay !== game) || result.include_gameplay !== includeGameplay || Boolean(result.sequence.arcade_loop) !== includeGameplay) {
        throw new Error("The saved gameplay choice differs from your selection. Reload the review.");
      }
      if ((result.clip_rate ?? "1/1") !== clipRate || (result.gameplay_rate ?? "1/1") !== gameplayRate) {
        throw new Error("The saved speeds differ from your selection. Reload the review.");
      }
      if (result.include_captions !== includeCaptions || result.sequence.reviewed_cut.captions_enabled !== includeCaptions) {
        throw new Error("The saved caption choice differs from your selection. Reload the review.");
      }
      if (lookChanged && (result.captions?.style.look ?? "classic") !== lookEdit) {
        throw new Error("The saved caption look differs from your selection. Reload the review.");
      }
      if (view === "saved") loadContext(outputId ? "cut" : "source");
      setPreview(null); loadEdit(result); onSaved?.();
    }, longer ? 120000 : 30000);
  }

  function moveFrame(edge, direction) {
    setFrameNotice("");
    operation("Reading source frames…", async signal => {
      const atUs = interval[edge + "_us"];
      const result = await api.current.clipReviewFrames(review.job_id, review.job_revision, outputId, atUs, signal);
      if (result.source_asset_id !== review.source_asset.id || result.at_us !== atUs) throw new Error("The frame belongs to another source.");
      const timeUs = result[direction + "_us"];
      if (timeUs == null || (edge === "start" ? timeUs >= interval.end_us : timeUs <= interval.start_us)) {
        setFrameNotice("No frame in that direction fits this interval.");
      } else {
        setBoundary(edge, timeUs);
        setFrameNotice(`${edge === "start" ? "Start" : "End"} moved to source ${formatTime(timeUs)}.`);
      }
    }, 90000);
  }

  function playSaved() {
    if (preview?.revision === review.current_revision) {
      if (view === "saved") { video.current.currentTime = 0; play(video.current); }
      else loadContext("saved");
      return;
    }
    operation("Preparing a full-resolution preview…", async signal => {
      const result = await api.current.createPreview(review.project_id, { schema_version: 1, revision: review.current_revision,
        sequence_id: review.sequence.id, mode: "exact" }, signal);
      if (result.project_id !== review.project_id || result.revision !== review.current_revision ||
          result.sequence_id !== review.sequence.id || result.preview_mode !== "exact") throw new Error("This preview belongs to another revision.");
      await api.current.checkAssetContent(result.asset_id, signal);
      setPreview(result); loadContext("saved");
    }, 660000);
  }

  let manualFraming = framingDraft;
  const fill = review && !outputId ? fillAperture(review.source_asset.metadata, picture) : null;
  if (manualFraming?.mode === "manual") {
    manualFraming = { ...manualFraming, zoom: Math.max(manualFraming.zoom, minimumCropZoom(fill)) };
  }
  if (review && !outputId && !manualFraming) {
    const item = review.sequence?.items[0], key = item?.crop[0];
    manualFraming = { mode: item?.framing || "fit", horizontal: key ? Math.round((key.x + key.width / 2) * 100) : 50,
      vertical: key ? Math.round((key.y + key.height / 2) * 100) : 50,
      zoom: key ? cropZoom(key, fill) : 1 };
  }

  return <section className="framing-editor clip-review">
    <RouteLink className="project-back" href={back}>← Back to clip results</RouteLink>
    <h1>{outputId ? "Review cut" : "Choose a manual interval"}</h1>
    {loading && <p role="status">Opening saved source…</p>}
    {error && <div role="alert" className="framing-error">
      <p>{error}</p><button disabled={disabled} onClick={() => {
        loadContext(outputId ? "cut" : "source"); setPreview(null); setRetry(value => value + 1);
      }}>Reload review</button>
      {pending && <p>Your changes are kept. Reload review does not remove them.</p>}
    </div>}
    {restored && <div className="review-kept" role="status">
      {pending && <p>Your unsaved changes from {displayTime(restored.at)} are back. The clip gets them when you save.</p>}
      {unplaced.length > 0 && <><p>These captions have changed in the saved clip since you typed, so your text was not put back:</p>
        <ul>{unplaced.map((entry, index) => <li key={index}>“{entry.text}” at {formatTime(entry.at_us)} in the source{entry.now == null ? "" : `, which now says “${entry.now}”`}</li>)}</ul></>}
      <button type="button" disabled={disabled} onClick={() => { setEdits(noEdits(review)); setRestored(null); }}>{pending ? "Discard my changes" : "Got it"}</button>
    </div>}
    {review && <>
      {outputId && <p className="framing-muted">{reviewStatus[review.selection_method]} · Source {timeRange(review.proposed)}</p>}
      {review.source_asset.metadata.width && review.source_asset.metadata.height &&
        <p className="framing-muted">Source resolution {review.source_asset.metadata.width} × {review.source_asset.metadata.height}</p>}
      {linkedPart(review.source_asset.provenance.source_identity ?? "") && <p className="framing-muted">Times here count from the start of the chosen part, about {clockText(linkedPart(review.source_asset.provenance.source_identity).start)} in the whole video.</p>}
      <div className="clip-review-context" role="group" aria-label="Review playback">
        {outputId && <>
          <button type="button" aria-pressed={view === "before"} disabled={!review.before || disabled} onClick={() => loadContext("before")}>Previous turn</button>
          <button type="button" aria-pressed={view === "cut"} disabled={disabled} onClick={() => loadContext("cut")}>Suggested cut</button>
          <button type="button" aria-pressed={view === "after"} disabled={!review.after || disabled} onClick={() => loadContext("after")}>Following turn</button>
        </>}
        <button type="button" aria-pressed={view === "source"} disabled={disabled} onClick={() => loadContext("source")}>Source video</button>
        {review.sequence && <button type="button" aria-pressed={view === "saved"} disabled={disabled} onClick={playSaved}>Play saved edit</button>}
      </div>
      <video key={view} ref={video} className={portrait ? "clip-review-video portrait" : "clip-review-video"}
        aria-label={view === "cut" ? "Suggested cut" : view === "saved" ? "Saved edit preview" :
          context ? (view === "before" ? "Previous turn" : "Following turn") : "Saved source video"}
        controls playsInline preload="metadata"
        src={api.current.assetUrl(view === "cut" ? outputId : view === "saved" ? preview.asset_id : review.source_asset.id, { inline: true, jobId: view === "cut" ? route.jobId : undefined })}
        onLoadedMetadata={event => {
          const element = event.currentTarget;
          const range = context?.source || (view === "source" ? audition.current : null);
          if (range) element.currentTime = range.start_us / 1_000_000;
          if (view === "saved" || (view === "source" && range)) play(element);
        }}
        onPlay={event => {
          const element = event.currentTarget;
          const range = context?.source || (view === "source" ? audition.current : null);
          if (range && (element.currentTime < range.start_us / 1_000_000 || element.currentTime >= range.end_us / 1_000_000)) {
            element.currentTime = range.start_us / 1_000_000;
          }
          stopAtEnd(element, range);
        }}
        onPause={() => clearTimeout(timer.current)}
        onTimeUpdate={updateTransport} onSeeked={updateTransport} onRateChange={updateTransport}
        onError={() => setPlayError("The saved video could not play. Reload the review to check the file.")} />
      {playError && <p role="alert" className="framing-error">{playError}</p>}
      {context && <div className="clip-review-turn">
        <p className="framing-muted">Source {timeRange(context.source)}</p>
        <blockquote>{context.text}</blockquote>
      </div>}
      {bounds && <form onSubmit={event => { event.preventDefault(); saveSequence(); }}>
        <ClipLayoutChoice legend="Layout for this clip" includeGameplay={includeGameplay} disabled={disabled}
          gameplay={game} savedLegacy={review.include_gameplay && !review.gameplay}
          onGameChange={value => edit({ gameplay: value, gameplayRate: null })} onChange={value => edit({ includeGameplay: value })} />
        <SpeedChoice label="Clip speed" value={clipRate} disabled={disabled} onChange={value => edit({ clipRate: value })} />
        {includeGameplay && <SpeedChoice label="Gameplay speed" value={gameplayRate} disabled={disabled} onChange={value => edit({ gameplayRate: value })} />}
        {review.analysis_id && <ClipCaptionChoice legend="Captions for this clip" includeCaptions={includeCaptions}
          onChange={value => edit({ includeCaptions: value })} disabled={disabled} />}
        <fieldset className="framing-controls" disabled={disabled}>
          <legend>Source interval</legend>
          <div className="framing-fields">{[["start", "Start (seconds)", review.before], ["end", "End (seconds)", review.after]].map(([edge, label, turn]) => <div key={edge}>
            <label>{label}<input type="number" min="0" max={durationUs / 1_000_000} step="0.000001" value={bounds[edge]}
              onChange={event => { setFrameNotice(""); edit(current => ({ bounds: { ...current.bounds, [edge]: event.target.value } })); }} /></label>
            <div className="clip-review-buttons">
              <button type="button" disabled={!interval} aria-label={"Previous frame for " + edge} onClick={() => moveFrame(edge, "previous")}>−1 frame</button>
              <button type="button" disabled={!interval} aria-label={"Next frame for " + edge} onClick={() => moveFrame(edge, "next")}>+1 frame</button>
              <button type="button" disabled={portrait} onClick={() => setPlayhead(edge)}>{edge === "start" ? "Set start at playhead" : "Set end at playhead"}</button>
              {turn && <button type="button" onClick={() => setBoundary(edge, turn.source[edge + "_us"])}>
                {edge === "start" ? "Start at previous turn" : "End after following turn"}
              </button>}
            </div>
          </div>)}</div>
          {frameNotice && <p role="status" className="framing-muted">{frameNotice}</p>}
          {!interval && <p className="framing-error">Enter an end after the start, within the saved source.</p>}
        </fieldset>
        {includeCaptions && review.captions && <CaptionEditControls track={review.captions} origin={source.start_us} disabled={disabled}
          textEdits={textEdits} styleEdits={styleEdits} onText={(id, text) => edit(current => ({ text: { ...current.text, [id]: text } }))}
          look={lookEdit ?? savedLook} lookChanged={lookChanged}
          onLook={value => edit({ look: value, style: {} })}
          onStyle={(key, value) => edit(current => ({ style: { ...current.style, [key]: value } }))} onBoundary={setBoundary} />}
        {!outputId && <ManualFramingControls framing={manualFraming} minZoom={minimumCropZoom(fill)} disabled={disabled}
          onChange={(key, value) => edit({ framing: { ...manualFraming, [key]: value } })} />}
        <div className="framing-actions">
          <button type="button" disabled={!interval || disabled} onClick={auditionInterval}>Play selected interval</button>
          <button type="submit" className="framing-primary" disabled={!canSave || disabled}>{outputId ? "Save cut" : "Save interval"}</button>
        </div>
        {(!canSave && interval) && <p className="framing-error">Use nonempty caption text and a caption size from 1 to 300.</p>}
      </form>}
      <p role="status" className="framing-saved">{busy || (review.sequence?.reviewed_cut && outputId ?
        `Cut saved in revision ${review.current_revision}. Source ${timeRange(source)}.` : "")}</p>
      {outputId && <div className="framing-actions">
        <button type="button" disabled={disabled} aria-pressed={review.decision?.choice === "kept"} onClick={() => saveDecision("kept")}>Keep clip</button>
        <button type="button" disabled={disabled} aria-pressed={review.decision?.choice === "skipped"} onClick={() => saveDecision("skipped")}>Skip clip</button>
        <RouteLink className="project-back" href={projectHref(route.projectId, { jobId: route.jobId,
          framingAssetId: outputId, cutId: review.cut_id })}>Correct framing</RouteLink>
      </div>}
      {review.decision && <p role="status" className="framing-saved">{
        review.decision.choice === "manual" ? `Saved source interval ${timeRange(review.decision.source)}.`
          : review.decision.choice === "kept" ? "Clip kept." : "Clip skipped."}</p>}
      {review.sequence && <ClipExportPanel key={review.sequence.id} api={api.current} projectId={review.project_id}
        sequenceId={review.sequence.id} revision={review.current_revision} disabled={disabled} unsaved={unsaved}
        hasCaptions={Boolean(review.captions?.groups.length)} />}
    </>}
  </section>;
}
