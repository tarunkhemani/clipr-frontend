import { useEffect, useRef, useState } from "react";
import { onReturn, retryDelay, worthRetrying } from "../../connection.js";
import { boundedRead } from "../../readClient.js";

const pageSize = 20;
const inProgress = job => job.state === "queued" || job.state === "running";

function checkJob(job, projectId, sequenceId, expected) {
  if (job.kind !== "export" || job.project_id !== projectId || job.sequence_id !== sequenceId ||
      (expected?.id && job.id !== expected.id) || (expected && job.revision !== expected.revision)) {
    throw new Error("This export belongs to a different saved cut.");
  }
  return job;
}

function mergeJobs(previous, incoming) {
  const jobs = new Map(previous.map(job => [job.id, job]));
  for (const job of incoming) jobs.set(job.id, job);
  return [...jobs.values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}

function retryAttempt(job) {
  const stage = job.stages.find(stage => stage.state === "failed");
  if (job.state === "failed" && job.errors[0]?.retryable && stage &&
      stage.attempts.length < (job.retry_policy?.max_attempts ?? Infinity)) return stage.attempts.at(-1);
  return null;
}

function ExportFiles({ api, job, exportWithCaptions, submitDisabled }) {
  const [record, setRecord] = useState(null), [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const exportId = job.export_ids.length === 1 ? job.export_ids[0] : null;
  const { project_id, sequence_id, revision, artifact_ids } = job;

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    boundedRead(async signal => {
      if (!exportId) throw new Error("This job did not return one saved export.");
      const value = await api.exportRecord(exportId, signal);
      if (value.id !== exportId || value.kind !== "export" || value.project_id !== project_id ||
          value.sequence_id !== sequence_id || value.revision !== revision || !artifact_ids.includes(value.asset_id)) {
        throw new Error("This download belongs to a different saved revision.");
      }
      return value;
    }, controller, 30000, "Loading the saved export timed out.").then(value => {
      if (!controller.signal.aborted) setRecord(value);
    }).catch(error => { if (error.name !== "AbortError") setError(error.message); });
    return () => controller.abort();
  }, [api, exportId, project_id, sequence_id, revision, artifact_ids, retry]);

  if (error) return <div role="alert" className="framing-error">
    <p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Check download</button>
  </div>;
  if (!record) return <p role="status" className="framing-muted">Loading saved download…</p>;
  return <div className="framing-actions clip-export-files">
    <a href={api.exportUrl(record.id, { inline: true })} target="_blank" rel="noreferrer"
      aria-label={`Play export for revision ${revision} in a new tab`}>Play export</a>
    <a href={api.exportUrl(record.id)} aria-label={`Download MP4 for revision ${revision}`}>Download MP4</a>
    {record.caption_sidecars && <>
      <a href={api.exportCaptionUrl(record.id, "srt")} aria-label={`Download SRT captions for revision ${revision}`}>SRT captions</a>
      <a href={api.exportCaptionUrl(record.id, "ass")} aria-label={`Download ASS captions for revision ${revision}`}>ASS captions</a>
    </>}
    {!record.caption_sidecars && exportWithCaptions && <button type="button" disabled={submitDisabled} onClick={exportWithCaptions}>
      Export with caption files
    </button>}
  </div>;
}

function ExportEntry({ api, job, busy, cancel, retry, exportWithCaptions, submitDisabled }) {
  const prepare = job.stages.find(stage => stage.name === "prepare");
  const render = job.stages.find(stage => stage.name === "render");
  const attempt = retryAttempt(job);
  const status = job.cancel_requested_at && inProgress(job) ? "Stopping…" : {
    queued: "Queued",
    running: job.waiting_for ? `Waiting for ${job.waiting_for} capacity…` : prepare?.state === "running" ? "Preparing…" : "Rendering…",
    completed: "Ready",
    cancelled: "Cancelled",
    failed: "Failed",
    partial: "Partial export",
  }[job.state];
  const progress = render?.state === "running" && !job.waiting_for && !job.cancel_requested_at;

  return <li className="clip-export-entry">
    <h3>Revision {job.revision}</h3>
    <p role="status" className="framing-muted">{status}{job.errors[0] && ` · ${job.errors[0].message}`}</p>
    {progress && <progress max="1" value={render.progress || undefined} aria-label={`Render progress for revision ${job.revision}`} />}
    {inProgress(job) && !job.cancel_requested_at && <button type="button" disabled={busy} onClick={() => cancel(job)}>Cancel export</button>}
    {attempt && <button type="button" disabled={busy} onClick={() => retry(job, attempt)}>Retry failed export</button>}
    {job.state === "completed" && <ExportFiles key={job.export_ids.join(",")} api={api} job={job}
      exportWithCaptions={exportWithCaptions} submitDisabled={submitDisabled} />}
  </li>;
}

export function ClipExportPanel({ api, projectId, sequenceId, revision, disabled, unsaved, hasCaptions }) {
  const request = useRef(null), loadFailures = useRef(0);
  const [jobs, setJobs] = useState([]), [offset, setOffset] = useState(0), [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true), [more, setMore] = useState(false);
  const [error, setError] = useState(""), [busy, setBusy] = useState("");
  // A failed progress check is separate from a failed action, so checking can go on by itself.
  const [checks, setChecks] = useState({ error: "", failures: 0, again: true });
  const current = jobs.filter(job => job.revision === revision);
  const latest = current[0];
  const currentActive = current.some(inProgress);
  const submitDisabled = disabled || unsaved || loading || Boolean(busy || error);

  useEffect(() => {
    const controller = new AbortController();
    let timer, stop;
    setLoading(true);
    setError("");
    boundedRead(signal => api.jobs(projectId, signal, { kind: "export", sequenceId, limit: pageSize, offset }),
      controller, 30000, "Loading export history timed out.").then(values => {
      if (controller.signal.aborted) return;
      loadFailures.current = 0;
      const page = values.map(job => checkJob(job, projectId, sequenceId));
      setJobs(previous => mergeJobs(offset ? previous : [], page));
      setMore(page.length === pageSize);
      setLoading(false);
    }).catch(error => {
      if (error.name === "AbortError") return;
      setError(error.message); setLoading(false);
      if (!worthRetrying(error)) return;
      const again = () => setRefresh(value => value + 1);
      loadFailures.current += 1;
      timer = setTimeout(again, retryDelay(loadFailures.current));
      stop = onReturn(again);
    });
    return () => { stop?.(); clearTimeout(timer); controller.abort(); };
  }, [api, projectId, sequenceId, offset, refresh]);

  useEffect(() => {
    const active = jobs.filter(inProgress);
    if (!active.length || busy || loading || error) return;
    const controller = new AbortController();
    let started = false;
    async function check() {
      if (started) return;
      started = true;
      clearTimeout(timer);
      try {
        const values = await boundedRead(signal => Promise.all(active.map(async job =>
          checkJob(await api.job(job.id, signal), projectId, sequenceId, job))), controller, 30000, "Checking export progress timed out.");
        if (controller.signal.aborted) return;
        setChecks({ error: "", failures: 0, again: true });
        setJobs(previous => mergeJobs(previous, values));
      } catch (error) {
        if (error.name !== "AbortError") setChecks(previous => ({ error: error.message, failures: previous.failures + 1, again: worthRetrying(error) }));
      }
    }
    const timer = checks.again ? setTimeout(check, checks.failures ? retryDelay(checks.failures) : 800) : undefined;
    const stop = onReturn(check);
    return () => { stop(); controller.abort(); clearTimeout(timer); };
  }, [jobs, api, projectId, sequenceId, busy, loading, error, checks]);

  useEffect(() => () => request.current?.abort(), []);

  async function action(label, send, expected) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(label); setError("");
    try {
      const job = checkJob(await boundedRead(send, controller, 30000, "The export action timed out. Check its saved status."),
        projectId, sequenceId, expected);
      if (!controller.signal.aborted) setJobs(previous => mergeJobs(previous, [job]));
    } catch (error) { if (error.name !== "AbortError") setError(error.message); }
    finally { request.current = null; if (controller.signal.reason?.name !== "AbortError") setBusy(""); }
  }

  function submit() {
    // Recover a lost reply with the same key. A terminal job can seed a new submission.
    const key = `review-export:${sequenceId}:${revision}:${latest?.id ?? "first"}`;
    action("Submitting export…", signal => api.createExport(projectId, { schema_version: 1,
      sequence_id: sequenceId, revision, idempotency_key: key }, signal), { revision });
  }

  const seen = new Set();
  const history = jobs.filter(job => {
    const exportId = job.state === "completed" ? job.export_ids[0] : null;
    if (!exportId) return true;
    if (seen.has(exportId)) return false;
    seen.add(exportId);
    return true;
  });

  return <section className="framing-export" aria-labelledby="clip-export-title">
    <h2 id="clip-export-title">Export saved cut</h2>
    {!currentActive && latest?.state !== "completed" && <button type="button" className="framing-primary" disabled={submitDisabled}
      onClick={submit}>Export revision {revision}</button>}
    {unsaved && <p className="framing-muted">Save your changes before exporting.</p>}
    {(busy || loading) && <p role="status" className="framing-muted">{busy || "Loading export history…"}</p>}
    {(error || checks.error) && <div role="alert" className="framing-error"><p>{error || checks.error}</p><button type="button" onClick={() => {
      setChecks({ error: "", failures: 0, again: true }); setOffset(0); setRefresh(value => value + 1);
    }}>Check export status</button></div>}
    {history.length > 0 && <ul className="clip-export-history" aria-label="Export history">
      {history.map(job => <ExportEntry key={job.id} api={api} job={job} busy={Boolean(busy || loading)}
        exportWithCaptions={hasCaptions && !currentActive && job === latest ? submit : null} submitDisabled={submitDisabled}
        cancel={job => action("Requesting cancellation…", signal => api.cancelJob(job.id, signal), job)}
        retry={(job, attempt) => action("Retrying export…", signal => api.retryJob(job.id, attempt.id, signal), job)} />)}
    </ul>}
    {more && <button type="button" disabled={loading || Boolean(busy || error)} onClick={() => setOffset(value => value + pageSize)}>
      Load earlier exports
    </button>}
  </section>;
}
