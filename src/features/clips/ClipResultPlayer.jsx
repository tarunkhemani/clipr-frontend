import { useEffect, useRef, useState } from "react";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { useRead } from "../../hooks/useRead.js";
import { createProjectClient } from "../../projectClient.js";
import { boundedRead } from "../../readClient.js";

export function ClipResultPlayer({ clip, job, onEditDraft, onOpenFraming, onSaved }) {
  const api = useRef(null), mutation = useRef(null);
  if (!api.current) api.current = createProjectClient();
  const [saving, setSaving] = useState(null), [saveError, setSaveError] = useState("");
  const { data: version, loading, error, refresh } = useRead(async signal => {
    const result = await api.current.clipOutput(job.job_id, clip.asset_id, signal);
    if (result.job_id !== job.job_id || result.project_id !== job.project_id || result.output_asset_id !== clip.asset_id) {
      throw new Error("This caption setting belongs to a different clip.");
    }
    return result;
  }, "Loading this clip’s caption setting timed out.");
  const rendering = ["queued", "running"].includes(version?.state);
  const ready = version?.state === "ready";
  const needsExport = version && !ready && !rendering;
  useEffect(() => {
    if (!rendering || saving !== null || loading || error) return;
    const timer = setTimeout(refresh, 2000);
    return () => clearTimeout(timer);
  }, [rendering, saving, loading, error, refresh]);
  useEffect(() => () => mutation.current?.abort(), []);

  async function setCaptions(enabled) {
    if (!version || mutation.current || loading) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(enabled); setSaveError("");
    try {
      const saved = await boundedRead(signal => api.current.changeClipOutput(job.job_id, clip.asset_id,
        { expected_revision: version.current_revision, include_captions: enabled }, signal), controller, 120000,
        "Saving the caption choice timed out. Check the saved version.");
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

  const included = saving ?? version?.include_captions;
  const choice = included ? "with captions" : "without captions";
  const mediaJob = version ? { ...job, job_id: version.media_job_id, revision: version.media_revision } : job;
  const original = !version || version.media_asset_id === clip.asset_id;
  return <>
    {version?.editable && <div className="player-caption-choice clip-output-choice">
      <label><input type="checkbox" checked={included} disabled={saving !== null || loading}
        onChange={event => setCaptions(event.target.checked)} />Captions in this clip</label>
      <span>Applies to the video and its MP4 download.</span>
    </div>}
    {(saving !== null || rendering) && <p className="player-note" role="status">
      Preparing clip {clip.clip_number} {choice}… Your download will appear here.
    </p>}
    {needsExport && <div className="player-issue" role="status">
      <p>{version.state === "unscheduled" ? "This clip has a saved edit ready to export." : "The edited MP4 could not be prepared."}</p>
      <button className="job-button" disabled={saving !== null || loading} onClick={() => setCaptions(version.include_captions)}>Prepare edited MP4</button>
    </div>}
    {(error || saveError) && <div className="player-issue" role="alert"><p>{error || saveError}</p>
      <button className="job-button" disabled={loading} onClick={() => { setSaveError(""); refresh(); }}>Check saved version</button>
    </div>}
    {!version && !error ? <p role="status">Loading clip…</p> : <VideoPlayer job={mediaJob} assetId={version?.media_asset_id ?? clip.asset_id} title={"Clip " + clip.clip_number + " preview"}
      downloadName={"clip_" + clip.clip_number + ".mp4"} downloadLabel={ready ? "↓ DOWNLOAD" : "↓ DOWNLOAD ORIGINAL MP4"}
      hideDownload={saving !== null || rendering || Boolean(error && version)}
      originalPreview={Boolean(version && !ready)} rememberPosition onEditDraft={onEditDraft}
      onOpenFraming={original ? onOpenFraming : undefined} />}
  </>;
}
