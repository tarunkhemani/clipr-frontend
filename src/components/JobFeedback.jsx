import { displayTime, resultMessage } from "../jobPresentation.js";

export function JobFeedback({ job, error, canRecover, submitting, pollError, pollIssue, checkingStatus, lastCheckedAt,
  cancelError, cancelling, clipsShown = false, retryError, retrying, retryUnconfirmed, client, onReset }) {
  return <>
    {job && ["pending", "processing"].includes(job.status) && <div className="job-actions">
      <button className="job-button" disabled={submitting || cancelling || Boolean(job.cancel_requested_at)} onClick={() => client.cancel()}>
        {cancelling ? "REQUESTING CANCELLATION…" : job.cancel_requested_at ? "STOPPING…" : "CANCEL PROCESSING"}
      </button>
    </div>}
    {cancelError && <div role="alert" className="job-notice"><p>{cancelError}</p></div>}
    {["error", "partial"].includes(job?.status) && job.can_retry && <div className="job-actions">
      <button className="job-button" disabled={submitting || retrying || retryUnconfirmed || Boolean(pollError)} onClick={() => client.retry()}>
        {retrying ? "REQUESTING RETRY…" : job.status === "partial" ? "RETRY REMAINING CLIPS" : "RETRY FAILED STEP"}
      </button>
      <span className="job-muted">Completed steps will be reused.</span>
    </div>}
    {job?.retry_expired && <div className="job-actions">
      <button className="job-button" onClick={onReset}>START A NEW JOB</button>
      <span className="job-muted">This job’s time has run out, so it cannot be retried. Your input is saved{job.status === "partial" ? " and the finished clips stay here" : ""}.</span>
    </div>}
    {retryError && <div role="alert" className="job-notice">
      <p>{retryError}</p>
      <button className="job-button" onClick={client.recoverSubmission} disabled={submitting}>CHECK SAVED JOB</button>
    </div>}
    {job && error && <div role="alert" className="job-notice"><p>{error}</p>
      {canRecover && <button className="job-button" disabled={submitting} onClick={client.recoverSubmission}>CHECK SAVED JOB</button>}
    </div>}
    {job?.status === "cancelled" && <div role="status" className="job-notice">
      <strong>PROCESSING CANCELLED</strong><p>{job.message}</p>
      <button className="job-button" onClick={onReset}>RETURN TO INPUT</button>
    </div>}
    {job && pollError && <div role="alert" className="job-notice">
      <strong>{pollIssue?.status === 404 ? "Saved job not found" : pollIssue?.status === 429 ? "Status check delayed" : "Connection interrupted"}</strong>
      <p>{pollError}</p><p>Showing the last confirmed progress{lastCheckedAt ? " from " + displayTime(lastCheckedAt) : ""}. Your saved input and results are kept.</p>
      {pollIssue?.retrying && <p>Clipr keeps trying by itself.</p>}
      <div className="job-actions">
        <button className="job-button" disabled={checkingStatus || submitting} onClick={() => client.retryPoll()}>
          {checkingStatus ? "CHECKING STATUS…" : "CHECK STATUS AGAIN"}
        </button>
        <button className="job-button" onClick={onReset}>RETURN TO SAVED INPUT</button>
      </div>
    </div>}
    {job?.status === "partial" && !clipsShown && <div className="job-notice" role="status">
      <strong>PARTIAL RESULTS</strong><p>{resultMessage(job)}</p>
      <p>Review the created outputs and any failed items below.</p>
      <button className="job-button" onClick={onReset}>RETURN TO SAVED INPUT</button>
    </div>}
    {job?.failures?.length > 0 && <div role="alert" className="job-notice">
      <strong>{job.status === "partial" ? "Items that did not finish" : "Processing failures"}</strong>
      <ul>{job.failures.map((item, index) => <li key={index}>
        {item.clip_number != null ? "Clip " + item.clip_number : item.scene_id ? "Scene " + item.scene_id : "Item " + (index + 1)}
        {": " + (item.error?.message || "Processing failed")}
      </li>)}</ul>
    </div>}
  </>;
}
