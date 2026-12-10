import { useEffect, useId, useRef, useState } from "react";
import { createProjectClient } from "../projectClient.js";

export function VideoUpload({ assetId, onChange, onBusy, inputRef, invalid, purpose, disabled, sourceJobId }) {
  const inputId = useId(), statusId = useId();
  const [state, setState] = useState({ uploading: false, asset: null, error: "", loading: Boolean(assetId) });
  const [retry, setRetry] = useState(0);
  const active = useRef(true), controller = useRef(null), selected = useRef(null), uploading = useRef(false);
  const callbacks = useRef({ onChange, onBusy });
  callbacks.current = { onChange, onBusy };
  const label = purpose === "background" ? "Background video" : "Source video";
  const hint = purpose === "background" ? "Select a background video. It will be saved in this project."
    : sourceJobId ? "Choose a copy of the video from this YouTube link. Your clip preferences will be used."
    : "Upload a video to choose and frame a cut manually.";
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
      if (current && (error.name !== "AbortError" || timedOut)) setState(value => ({ ...value, loading: false,
        error: timedOut ? `Loading the ${purpose} timed out. Retry to reconnect.` : error.message }));
    }).finally(() => clearTimeout(deadline));
    return () => { current = false; clearTimeout(deadline); load.abort(); };
  }, [assetId, purpose, retry]);
  async function upload(file) {
    if (!file || uploading.current) return;
    selected.current = file;
    uploading.current = true;
    callbacks.current.onBusy(true);
    setState(value => ({ ...value, uploading: true, error: "" }));
    const current = new AbortController();
    controller.current = current;
    let timedOut = false;
    // Replacement videos use the server's YouTube transfer and validation deadlines.
    const deadline = sourceJobId ? undefined : setTimeout(() => { timedOut = true; current.abort(); }, 630000);
    try {
      const asset = await createProjectClient().upload(file, current.signal, sourceJobId);
      if (asset.metadata.kind !== "video") throw new Error(purpose === "background" ? "Choose a video background." : "Choose a file containing a video stream.");
      if (!active.current) return;
      callbacks.current.onChange(asset.id);
      setState(value => ({ ...value, asset, uploading: false, error: "" }));
    } catch (error) {
      if (active.current && (error.name !== "AbortError" || timedOut)) setState(value => ({ ...value, uploading: false,
        error: timedOut ? `Uploading the ${purpose} timed out. Your selected file is kept here for retry.` : error.message }));
    } finally {
      clearTimeout(deadline);
      if (controller.current === current) controller.current = null;
      uploading.current = false;
      if (active.current) callbacks.current.onBusy(false);
    }
  }
  return <div className="project-upload">
    <label htmlFor={inputId}>{label}</label>
    <input id={inputId} ref={inputRef} type="file" accept="video/*" aria-invalid={invalid || undefined} aria-describedby={statusId} disabled={disabled || state.uploading}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; upload(file); }} />
    <p role="status" id={statusId}>{state.uploading ? `Uploading ${selected.current?.name || purpose}…` : state.loading ? `Loading saved ${purpose}…` : state.asset
      ? `Saved ${purpose}: ${state.asset.provenance.original_name || "Video"}` : hint}</p>
    {state.error && <div className="project-notice" role="alert"><p>{state.error}</p><button type="button" className="project-button" disabled={disabled || state.uploading} onClick={() => selected.current ? upload(selected.current) : setRetry(value => value + 1)}>Retry {purpose}</button></div>}
  </div>;
}
