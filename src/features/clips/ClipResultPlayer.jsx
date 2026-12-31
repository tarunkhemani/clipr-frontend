import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { useRead } from "../../hooks/useRead.js";
import { createProjectClient } from "../../projectClient.js";
import { boundedRead } from "../../readClient.js";
import { SpeedChoice } from "./SpeedChoice.jsx";

/** The video with its download first. Captions, speed and the player's own tools go into the card's "Details" (`tools`). */
export function ClipResultPlayer({ clip, job, onEditDraft, onOpenFraming, onSaved, tools, actions, onDuration }) {
  const api = useRef(null), mutation = useRef(null);
  const [now, setNow] = useState(() => performance.now());
  const clock = useRef(null);
  if (!api.current) api.current = createProjectClient();
  const [saving, setSaving] = useState(null), [saveError, setSaveError] = useState("");
  const { data: version, loading, error, refresh } = useRead(async signal => {
    const requestedAt = performance.now();
    const result = await api.current.clipOutput(job.job_id, clip.asset_id, signal);
    if (result.job_id !== job.job_id || result.project_id !== job.project_id || result.output_asset_id !== clip.asset_id) {
      throw new Error("These settings belong to a different clip.");
    }
    clock.current = result.expires_us == null ? null : {
      deadline: requestedAt + (result.expires_us - result.server_time_us) / 1000,
      date: new Date(result.expires_us / 1000),
    };
    setNow(performance.now());
    return result;
  }, "Loading this clip’s settings timed out.");
  const rendering = ["queued", "running"].includes(version?.state);
  const seconds = clock.current ? Math.max(0, Math.ceil((clock.current.deadline - now) / 1000)) : null;
  const expired = seconds === 0;
  useEffect(() => {
    if (!version?.expires_us) return;
    const sync = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [version?.expires_us, refresh]);
  useEffect(() => {
    if (seconds === null || expired) return;
    const tick = () => setNow(performance.now());
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [version, expired]);
  const ready = version?.state === "ready";
  const needsExport = version && !ready && !rendering;
  useEffect(() => {
    if (!rendering || saving !== null || loading || error) return;
    const timer = setTimeout(refresh, 2000);
    return () => clearTimeout(timer);
  }, [rendering, saving, loading, error, refresh]);
  useEffect(() => () => mutation.current?.abort(), []);

  async function saveOptions(options) {
    if (!version || mutation.current || loading) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(options); setSaveError("");
    try {
      const saved = await boundedRead(signal => api.current.changeClipOutput(job.job_id, clip.asset_id,
        { expected_revision: version.current_revision, ...options }, signal), controller, 120000,
        "Saving the clip settings timed out. Check the saved version.");
      if (saved.current_revision !== version.current_revision) onSaved?.();
    } catch (issue) {
      if (issue.name !== "AbortError") setSaveError(issue.message);
    } finally {
      if (controller.signal.reason?.name !== "AbortError") {
        await refresh();
        setSaving(null);
      }
      mutation.current = null;
    }
  }

  const included = saving?.include_captions ?? version?.include_captions;
  const clipRate = saving?.clip_rate ?? version?.clip_rate;
  const gameplayRate = saving?.gameplay_rate ?? version?.gameplay_rate;
  const mediaJob = version ? { ...job, job_id: version.media_job_id, revision: version.media_revision } : job;
  const original = !version || version.media_asset_id === clip.asset_id;
  const duration = Number(((version?.media_duration_us ?? clip.duration * 1_000_000) / 1_000_000).toFixed(2));
  useEffect(() => onDuration(duration), [duration]);
  const player = !expired && (version || error);
  return <>
    {!expired && !player && <p role="status">Loading clip…</p>}
    {player && <VideoPlayer job={mediaJob} assetId={version?.media_asset_id ?? clip.asset_id} title={"Clip " + clip.clip_number + " preview"}
      downloadName={"clip_" + clip.clip_number + ".mp4"} downloadLabel={ready ? "↓ DOWNLOAD" : "↓ DOWNLOAD ORIGINAL MP4"}
      hideDownload={saving !== null || rendering || Boolean(error && version)}
      originalPreview={Boolean(version && !ready)} rememberPosition onEditDraft={onEditDraft}
      onOpenFraming={original ? onOpenFraming : undefined} tools={tools} actions={actions} />}
    {!player && actions && <div className="job-actions" style={{ justifyContent: "center" }}>{actions}</div>}
    {seconds !== null && <div className={seconds <= 300 ? "project-notice" : "player-note"}>
      <strong>{expired ? "Download expired" : seconds <= 300 ? "Download soon" : "Download available"}</strong>
      {" · "}<time dateTime={clock.current.date.toISOString()}>{clock.current.date.toLocaleString()}</time>
      {!expired && <span role="timer"> · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} remaining</span>}
    </div>}
    {version?.editable && tools.optionSlot && tools.open && createPortal(<div className="player-caption-choice clip-output-choice">
      <label><input type="checkbox" checked={included} disabled={saving !== null || loading}
        onChange={event => saveOptions({ include_captions: event.target.checked })} />Captions in this clip</label>
      <SpeedChoice label="Clip speed" value={clipRate} disabled={saving !== null || loading}
        onChange={clip_rate => saveOptions({ clip_rate })} />
      {version.include_gameplay && <SpeedChoice label="Gameplay speed" value={gameplayRate} disabled={saving !== null || loading}
        onChange={gameplay_rate => saveOptions({ gameplay_rate })} />}
    </div>, tools.optionSlot)}
    {(saving !== null || rendering) && <p className="player-note" role="status">
      Preparing clip {clip.clip_number}… Your download will appear here.
    </p>}
    {expired && !rendering && <div className="player-issue">
      {!version?.editable && <p>Open the saved input to submit the video link again or upload the original file.</p>}
      {version?.editable && <button className="job-button" disabled={saving !== null || loading}
        onClick={() => saveOptions({ include_captions: version.include_captions })}>Recreate MP4</button>}
      <button className="project-button" onClick={onEditDraft}>Open saved input</button>
    </div>}
    {needsExport && !expired && <div className="player-issue" role="status">
      <p>{version.state === "unscheduled" ? "This clip has a saved edit ready to export." : "The edited MP4 could not be prepared."}</p>
      <button className="job-button" disabled={saving !== null || loading}
        onClick={() => saveOptions({ include_captions: version.include_captions })}>Prepare edited MP4</button>
    </div>}
    {(error || saveError) && <div className="player-issue" role="alert"><p>{error || saveError}</p>
      <button className="job-button" disabled={loading} onClick={() => { setSaveError(""); refresh(); }}>Check saved version</button>
    </div>}
  </>;
}
