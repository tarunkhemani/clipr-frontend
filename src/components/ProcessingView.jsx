import { styles as s } from "../ui/styles.js";
import { NotifyChoice } from "./NotifyChoice.jsx";
import { displayTime, processingTitle, retryLabel } from "../jobPresentation.js";

export function ProcessingView({ job, showScript }) {
  const progress = Number.isFinite(job.progress) ? Math.min(100, Math.max(0, job.progress)) : 0;
  const awaitingSize = job.status === "processing" && job.stage === "import" && progress === 0;
  return (
    <div style={s.processingSection}>
      <div role="status" aria-atomic="true">
        <h2 style={s.processingTitle}>{processingTitle(job)}</h2>
        <p style={{ ...s.processingMsg, marginBottom: "20px" }}>{job.message}</p>
      </div>
      {job.progress_detail && <p style={{ ...s.processingMsg, marginBottom: "20px" }} data-progress-detail>{job.progress_detail}</p>}
      {awaitingSize ? <progress aria-label={job.message || "Importing video"} /> : <>
        <div style={s.progressOuter} role="progressbar" aria-label="Approximate processing progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${progress}% approximate. ${job.message || ""}`}>
          <div style={{ ...s.progressInner, width: `${progress}%` }} />
        </div>
        <div style={s.progressPct}>{progress}%</div>
        <p className="job-muted">Approximate overall progress</p>
      </>}
      <NotifyChoice />
      {job.retry_at && <p className="job-muted">{retryLabel(job)} <time dateTime={job.retry_at}>{displayTime(job.retry_at)}</time>.</p>}
      {showScript && (
        <div style={{ ...s.scriptBox, marginTop: "32px" }}>
          <div style={s.metaLabel}>GENERATED SCRIPT</div>
          <div style={s.scriptText}>{showScript}</div>
        </div>
      )}
    </div>
  );
}
