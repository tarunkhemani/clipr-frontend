import { useEffect, useId, useRef, useState } from "react";
import { createProjectClient } from "../projectClient.js";

export function VideoUpload({ assetId, onChange, onBusy, inputRef, invalid, purpose, disabled, sourceJobId, automatic = false, waitForConsent = false }) {
  const inputId = useId(), statusId = useId(), hintId = useId();
  const [state, setState] = useState({ uploading: false, asset: null, error: "", loading: Boolean(assetId), percent: null });
  const [retry, setRetry] = useState(0);
  const [dragging, setDragging] = useState(false);
  const active = useRef(true), controller = useRef(null), selected = useRef(null), uploading = useRef(false);
  const callbacks = useRef({ onChange, onBusy });
  callbacks.current = { onChange, onBusy };
  const source = purpose === "source";
  const label = source ? "Source video" : "Background video";
  const hint = sourceJobId ? "Choose or drop the video from this YouTube link. Clipping starts after upload with your saved settings."
    : waitForConsent ? "Attach your original video. Confirm the publishing settings below to start clipping."
    : automatic ? "Choose or drop a video from your device. Clipping starts after upload with your current settings."
    : "Choose or drop a video to review and frame a cut manually.";
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!assetId) { setState(value => ({ ...value, asset: null, loading: false })); return; }
    let current = true, timedOut = false;
    const load = new AbortController();
    const deadline = setTimeout(() => { timedOut = true; load.abort(); }, 30000);
    setState(value => ({ ...value, loading: true, error: "" }));
    createProjectClient().asset(assetId, load.signal).then(asset => {
      if (asset.metadata.kind !== "video" || asset.availability !== "available") throw new Error(`The saved ${purpose} is missing or expired. Upload a video to replace it.`);
      if (current) setState(value => ({ ...value, asset, loading: false, error: "" }));
    }).catch(error => {
      if (current && (error.name !== "AbortError" || timedOut)) setState(value => ({ ...value, loading: false, retryAction: "load",
        error: timedOut ? `Loading the ${purpose} timed out. Retry to reconnect.` : error.message }));
    }).finally(() => clearTimeout(deadline));
    return () => { current = false; clearTimeout(deadline); load.abort(); };
  }, [assetId, purpose, retry]);
  async function upload(file) {
    if (!file || disabled || uploading.current) return;
    selected.current = file;
    uploading.current = true;
    callbacks.current.onBusy(true);
    setState(value => ({ ...value, uploading: true, percent: null, cancelled: false, error: "" }));
    const current = new AbortController();
    controller.current = current;
    let timedOut = false;
    // Automatic clip sources use the server's separate transfer and validation budgets.
    const forAutomaticClips = Boolean(sourceJobId || automatic);
    const deadline = forAutomaticClips ? undefined : setTimeout(() => { timedOut = true; current.abort(); }, 630000);
    function progress(sent, total) {
      if (!active.current || current.signal.aborted || !(total > 0)) return;
      const percent = Math.min(100, Math.floor(100 * sent / total));
      setState(value => value.percent === percent ? value : { ...value, percent });
    }
    try {
      const asset = await createProjectClient().upload(file, current.signal, sourceJobId, source ? progress : undefined, forAutomaticClips);
      if (asset.metadata.kind !== "video") throw new Error(purpose === "background" ? "Choose a video background." : "Choose a file containing a video stream.");
      if (!active.current || current.signal.aborted) return;
      setState(value => ({ ...value, asset, uploading: false, error: "" }));
      callbacks.current.onChange(asset.id);
    } catch (error) {
      if (!active.current) return;
      if (current.signal.aborted && !timedOut) {
        setState(value => ({ ...value, uploading: false, cancelled: true, error: "" }));
      } else {
        setState(value => ({ ...value, uploading: false, retryAction: "file",
          error: timedOut ? `Uploading the ${purpose} timed out. Your selected file is kept here for retry.` : error.message }));
      }
    } finally {
      clearTimeout(deadline);
      if (controller.current === current) controller.current = null;
      uploading.current = false;
      if (active.current) callbacks.current.onBusy(false);
    }
  }
  function drop(event) {
    event.preventDefault();
    setDragging(false);
    if (disabled || uploading.current) return;
    const files = event.dataTransfer.files;
    if (files.length === 1) upload(files[0]);
    if (files.length > 1) setState(value => ({ ...value, error: "Choose one video file at a time.", retryAction: null }));
  }
  const picker = <input id={inputId} ref={inputRef} type="file" accept={source ? "video/*,.mp4,.m4v,.mov,.webm,.mkv,.avi" : "video/*"}
    aria-invalid={invalid || undefined} aria-describedby={source ? `${hintId} ${statusId}` : statusId} disabled={disabled || state.uploading}
    onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; upload(file); }} />;
  return <div className="project-upload">
    <label htmlFor={inputId}>{label}</label>
    {source ? <div className={`clip-file-drop${dragging ? " is-dragging" : ""}`}
      onDragOver={event => {
        event.preventDefault();
        const allowed = !disabled && !uploading.current && Array.from(event.dataTransfer.types).includes("Files");
        event.dataTransfer.dropEffect = allowed ? "copy" : "none";
        setDragging(allowed);
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={drop}>
      <p id={hintId}>{hint}</p>
      {picker}
    </div> : picker}
    <p role="status" id={statusId}>{state.uploading ? (state.percent === 100 ? "Upload complete. Checking the video…" : `Uploading ${selected.current?.name || purpose}…`)
      : state.cancelled ? "Upload cancelled." : state.loading ? `Loading saved ${purpose}…` : state.asset
      ? `Saved ${purpose}: ${state.asset.provenance.original_name || "Video"}` : source ? "" : "Select a background video. It will be saved in this project."}</p>
    {source && state.uploading && <div className="clip-upload-progress">
      {state.percent !== 100 && <><progress aria-label="Video upload" max={100} value={state.percent ?? undefined} />
        {state.percent != null && <span aria-hidden="true">{state.percent}%</span>}</>}
      <button type="button" className="project-button subtle" onClick={() => controller.current?.abort()}>Cancel upload</button>
    </div>}
    {state.error && <div className="project-notice" role="alert"><p>{state.error}</p>
      {state.retryAction && <button type="button" className="project-button" disabled={disabled || state.uploading}
        onClick={() => state.retryAction === "file" ? upload(selected.current) : setRetry(value => value + 1)}>Retry {purpose}</button>}
    </div>}
  </div>;
}
