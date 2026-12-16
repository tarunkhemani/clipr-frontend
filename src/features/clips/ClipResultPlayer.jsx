import { useEffect, useRef, useState } from "react";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { useRead } from "../../hooks/useRead.js";
import { createProjectClient } from "../../projectClient.js";
import { boundedRead } from "../../readClient.js";
import { styles as s } from "../../ui/styles.js";
import { SpeedChoice } from "./SpeedChoice.jsx";

export function ClipResultPlayer({ clip, job, onEditDraft, onOpenFraming, onSaved }) {
  const api = useRef(null), mutation = useRef(null);
  if (!api.current) api.current = createProjectClient();
  const [saving, setSaving] = useState(null), [saveError, setSaveError] = useState("");
  const { data: version, loading, error, refresh } = useRead(async signal => {
    const result = await api.current.clipOutput(job.job_id, clip.asset_id, signal);
    if (result.job_id !== job.job_id || result.project_id !== job.project_id || result.output_asset_id !== clip.asset_id) {
      throw new Error("These settings belong to a different clip.");
    }
    return result;
  }, "Loading this clip’s settings timed out.");
  const rendering = ["queued", "running"].includes(version?.state);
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
  return <>
    {version?.editable && <div className="player-caption-choice clip-output-choice">
      <label><input type="checkbox" checked={included} disabled={saving !== null || loading}
        onChange={event => saveOptions({ include_captions: event.target.checked })} />Captions in this clip</label>
      <SpeedChoice label="Clip speed" value={clipRate} disabled={saving !== null || loading}
        onChange={clip_rate => saveOptions({ clip_rate })} />
      {version.include_gameplay && <SpeedChoice label="Gameplay speed" value={gameplayRate} disabled={saving !== null || loading}
        onChange={gameplay_rate => saveOptions({ gameplay_rate })} />}
    </div>}
    {(saving !== null || rendering) && <p className="player-note" role="status">
      Preparing clip {clip.clip_number}… Your download will appear here.
    </p>}
    {needsExport && <div className="player-issue" role="status">
      <p>{version.state === "unscheduled" ? "This clip has a saved edit ready to export." : "The edited MP4 could not be prepared."}</p>
      <button className="job-button" disabled={saving !== null || loading}
        onClick={() => saveOptions({ include_captions: version.include_captions })}>Prepare edited MP4</button>
    </div>}
    {(error || saveError) && <div className="player-issue" role="alert"><p>{error || saveError}</p>
      <button className="job-button" disabled={loading} onClick={() => { setSaveError(""); refresh(); }}>Check saved version</button>
    </div>}
    {!version && !error ? <p role="status">Loading clip…</p> : <VideoPlayer job={mediaJob} assetId={version?.media_asset_id ?? clip.asset_id} title={"Clip " + clip.clip_number + " preview"}
      downloadName={"clip_" + clip.clip_number + ".mp4"} downloadLabel={ready ? "↓ DOWNLOAD" : "↓ DOWNLOAD ORIGINAL MP4"}
      hideDownload={saving !== null || rendering || Boolean(error && version)}
      originalPreview={Boolean(version && !ready)} rememberPosition onEditDraft={onEditDraft}
      onOpenFraming={original ? onOpenFraming : undefined} />}
    {(version || error) && <time style={s.duration} aria-label="Video duration" dateTime={`PT${duration}S`}>{duration}s</time>}
  </>;
}
