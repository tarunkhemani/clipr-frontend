import { useEffect, useRef, useState } from "react";
import { createResultPlayerClient } from "../playerClient.js";
import { styles as s } from "../ui/styles.js";
import { boundedRead } from "../readClient.js";
import { PlaybackReview } from "./PlaybackReview.jsx";

const previewStyle = { margin: "20px auto", maxWidth: "640px", color: "#bdbdbd", font: "12px 'Courier New', monospace", lineHeight: 1.6 };

export function VideoPlayer({ job, assetId, title = "Video preview", downloadName = "clipr_video.mp4",
  downloadLabel = "↓ DOWNLOAD VIDEO", hideDownload = false, originalPreview = false, rememberPosition = false, onEditDraft, onOpenFraming, tools, actions }) {
  const jobId = job.job_id, projectId = job.project_id, revision = job.revision;
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({});
  const client = useRef(null);
  const position = useRef(null);
  const request = useRef(null), download = useRef(null), busy = useRef(false), visibleKey = useRef("");
  if (!client.current) client.current = createResultPlayerClient();
  const key = `${jobId}:${projectId}:${revision}:${assetId || ""}:${version}`;
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    busy.current = false;
    setState({ key, loading: true });
    boundedRead(signal => client.current.load({ jobId, projectId, revision, assetId }, signal), controller, 30000,
      "Preview loading timed out. Check the connection and try again.")
      .then(media => { if (!controller.signal.aborted) setState({ key, media }); })
      .catch(error => {
        if (visibleKey.current === key && error.name !== "AbortError") setState({ key, error: error.message, code: error.code });
      })
      .finally(() => { if (request.current === controller) request.current = null; });
    return () => { controller.abort(); request.current?.abort(); request.current = null; };
  }, [jobId, projectId, revision, assetId, key]);

  const current = state.key === key ? state : { loading: true };
  visibleKey.current = key;
  async function checkFile(forDownload) {
    if (busy.current || request.current || !current.media) return;
    busy.current = true;
    const controller = new AbortController();
    request.current = controller;
    setState(value => ({ ...value, downloading: forDownload, checkingFile: !forDownload,
      ...(!forDownload ? { error: "Checking the preview file…" } : {}) }));
    try {
      await boundedRead(signal => client.current.check(current.media.assetId, signal, jobId), controller, 30000,
        "Checking the output file timed out. Retry to reconnect.");
      if (visibleKey.current !== key || controller.signal.aborted) return;
      if (forDownload) {
        download.current?.click();
        setState(value => ({ ...value, downloading: false }));
      } else {
        setState({ key, media: current.media, code: "playback_failed",
          error: "This video could not be played. Retry the preview or download the file." });
      }
    } catch (error) {
      if (visibleKey.current === key && error.name !== "AbortError") {
        setState({ key, error: error.message, code: error.code });
      }
    } finally {
      if (request.current === controller) { request.current = null; busy.current = false; }
    }
  }
  const available = current.media && (!current.error || current.code === "playback_failed");
  return (
    <div style={previewStyle} aria-busy={Boolean(current.loading)}>
      {!tools && <p>{title} · {originalPreview ? "Original MP4 · " : ""}Revision {revision}</p>}
      {current.loading && <p role="status">Loading preview…</p>}
      {current.media && !current.error && (
        <PlaybackReview key={key} media={current.media} jobId={jobId} projectId={projectId} revision={revision}
          title={title} onExactError={() => checkFile(false)} onOpenFraming={onOpenFraming} position={rememberPosition ? position : undefined} tools={tools} />
      )}
      {((available && !hideDownload) || actions) && <div className="job-actions" style={{ justifyContent: "center" }}>
        {available && !hideDownload && <><a ref={download} href={current.media.downloadUrl} download={downloadName} style={{ display: "none" }} aria-hidden="true" tabIndex={-1}>Download verified output</a>
        <button style={s.btnPrimary} disabled={current.downloading || current.checkingFile} onClick={() => checkFile(true)}>
          {current.downloading ? "CHECKING DOWNLOAD…" : downloadLabel}
        </button></>}
        {actions}
      </div>}
      {current.error && <div role="alert">
        <p>{current.error}</p>
        <button className="job-button" disabled={current.checkingFile} onClick={() => setVersion(value => value + 1)}>
          {["asset_missing", "asset_expired", "asset_changed"].includes(current.code) ? "RETRY FILE CHECK" : "RETRY PREVIEW"}
        </button>
        {onEditDraft && <button className="job-button" onClick={onEditDraft}>RETURN TO SAVED INPUT</button>}
      </div>}
    </div>
  );
}
