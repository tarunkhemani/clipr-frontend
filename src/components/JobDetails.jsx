import { displayTime, eventNames, money, stageName, stageStatus, usageSummary } from "../jobPresentation.js";

function ReadFailure({ error, label, loading, refresh }) {
  if (!error) return null;
  return <div className="job-notice" role="alert"><p>{error}</p>
    <p>The last confirmed information is kept.</p>
    <button className="job-button" disabled={loading} onClick={refresh}>Retry {label}</button></div>;
}

export function JobDetails({ job, details, detailsClient, steps, closed = false }) {
  if (!job) return null;
  const { record, events, usage, loading, recordError, eventsError, usageError, moreEvents } = details;
  const summary = usage ? usageSummary(usage) : null;
  const heading = <><h2>Processing steps</h2><span className="job-revision">Revision {job.revision}</span></>;
  const Box = closed ? "details" : "section";
  return <Box className="job-details" aria-label="Saved processing details" aria-busy={loading}>
    {closed ? <summary>{heading}</summary> : <div className="job-details-heading">{heading}</div>}
    {loading && !record && <p className="job-muted" role="status">Loading saved steps and history…</p>}
    <ReadFailure error={recordError} label="step details" loading={loading} refresh={detailsClient.refresh} />
    {record && <ol className="job-stages">
      {record.stages.map(stage => {
        const status = stageStatus(stage, record, job), last = stage.attempts.at(-1);
        return <li key={stage.name} className={"job-stage " + status.tone} data-stage={stage.name} data-state={stage.state}>
          <span className="job-stage-marker" aria-hidden="true">{status.marker}</span>
          <div className="job-stage-content">
            <div className="job-stage-heading"><h3>{stageName(stage.name, steps)}</h3><span className="job-state">{status.label}</span></div>
            {stage.retry_at && <p>Retry at <time dateTime={stage.retry_at}>{displayTime(stage.retry_at)}</time>. Earlier steps stay saved.</p>}
            {last?.error && status.tone !== "complete" && <p className="job-failure-message">{last.error.message}</p>}
            {stage.attempts.length > 0 && <details className="job-attempts"><summary>{stage.attempts.length} {stage.attempts.length === 1 ? "attempt" : "attempts"}</summary>
              <ol>{stage.attempts.map(attempt => <li key={attempt.id}>
                <span>Attempt {attempt.number} · {attempt.state === "stale" ? "interrupted" : attempt.state}</span>
                <time dateTime={attempt.started_at}>{displayTime(attempt.started_at)}</time>
                {attempt.error && <p>{attempt.error.message}</p>}
                {attempt.retry_scheduled_at && <p>{attempt.retry_reason === "manual" ? "Requested retry" : "Automatic retry"} · {displayTime(attempt.retry_scheduled_at)}</p>}
              </li>)}</ol>
            </details>}
          </div>
        </li>;
      })}
    </ol>}
    <ReadFailure error={eventsError} label="processing history" loading={loading} refresh={detailsClient.refresh} />
    <details className="job-history">
      <summary>Processing history · {events.length} {moreEvents ? "loaded events" : "events"}</summary>
      {events.length === 0 && !eventsError && <p className="job-muted">{loading ? "Loading history…" : "No saved events yet."}</p>}
      <ol>{events.map(event => <li key={event.id} data-event={event.kind}>
        <time dateTime={event.created_at}>{displayTime(event.created_at)}</time>
        <div><strong>{eventNames[event.kind]}{event.stage ? " · " + stageName(event.stage, steps) : ""}</strong>
          <p>{event.message}</p>{event.error && event.error.message !== event.message && <p className="job-failure-message">{event.error.message}</p>}</div>
      </li>)}</ol>
      {moreEvents && <button className="job-button" disabled={loading} onClick={detailsClient.refresh}>Load more events</button>}
    </details>
    <ReadFailure error={usageError} label="provider usage" loading={loading} refresh={detailsClient.refresh} />
    <details className="job-usage">
      <summary>Provider usage{summary && !summary.complete ? " · reporting incomplete" : ""}</summary>
      {summary && <>
        <dl className="job-usage-totals"><div><dt>Reported cost</dt><dd>{summary.reported}</dd></div>
          <div><dt>Budget still reserved</dt><dd>{summary.reserved}</dd></div></dl>
        {!summary.complete && <p>Provider pricing is incomplete. The reported amount is not the final total; a reserved budget is not a charge.</p>}
        {(summary.unknown > 0 || summary.pending > 0) && <p className="job-failure-message">
          {summary.unknown} unknown {summary.unknown === 1 ? "outcome" : "outcomes"} · {summary.pending} requests awaiting a result. Late results and usage stay attached to this job.
        </p>}
        {usage.execution && <p className="job-muted">Original processing deadline: {displayTime(usage.execution.deadline_at)}.</p>}
        {usage.calls.length === 0 && <p className="job-muted">No provider requests recorded.</p>}
        <ul className="job-provider-calls">{usage.calls.map(call => <li key={call.id}>
          <strong>{call.provider} · {stageName(call.stage, steps)}</strong><span>{call.outcome === "unknown" ? "Unknown outcome" : call.outcome}</span>
          <p>{call.usage?.cost_microunits != null && call.usage.currency
            ? "Reported cost: " + money(call.usage.cost_microunits, call.usage.currency) : "Price not reported."}</p>
          {call.usage?.input_units != null && <p>Reported input: {call.usage.input_units} {call.usage.unit || "units"}.</p>}
        </li>)}</ul>
      </>}
      {!usage && !usageError && <p className="job-muted">{loading ? "Loading provider usage…" : "Provider usage is not loaded."}</p>}
      <button className="job-button" disabled={loading} onClick={detailsClient.refresh}>{loading ? "Refreshing details…" : "Refresh provider usage"}</button>
    </details>
  </Box>;
}
