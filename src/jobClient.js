import { browserStorage, localClientId, newSubmissionId, readStored, requestFingerprint, submissionHeaders, writeStored } from "./submissionIdentity.js";

export { API_BASE } from "./api/config.js";
export { requestJson } from "./api/http.js";
import { requestJson, requestError } from "./api/http.js";
import { retryDelay, worthRetrying } from "./connection.js";
import { checked, createProjectClient } from "./projectClient.js";
export const countWords = text => text.trim() ? text.trim().split(/\s+/u).length : 0;
const terminal = new Set(["done", "partial", "error", "cancelled"]);
const initial = () => ({ job: null, error: "", pollError: "", pollIssue: null, cancelError: "", retryError: "",
  submitting: false, cancelling: false, retrying: false, retryUnconfirmed: false, checkingStatus: false,
  lastCheckedAt: null, canRecover: false, canStartNew: false });
export const initialJobState = initial;

// One submission/poll in flight. Every reset/unmount invalidates previous replies.
export function createJobClient(onChange, { fetchImpl = fetch, intervalMs = 2000, timeoutMs = 30000, uploadTimeoutMs = 630000,
  retryMs = retryDelay,
  scope = null, projectId = null, restore = true, recoverPublishing = false, storage = browserStorage(), clientId = localClientId(storage), projectClient = null } = {}) {
  let state = initial(), generation = 0, timer = null, controller = null, active = true, polling = false, failures = 0;
  const keyFor = path => `clipr:submission:${path}${projectId ? `:${projectId}` : ""}`;
  let storageKey = scope ? keyFor(scope) : null;
  let pending = storageKey && (restore || recoverPublishing) ? readStored(storage, storageKey) : null;
  if (!restore && !pending?.awaitingPublishing) pending = null;
  if (!pending || (!projectId && pending.clientId !== clientId) || (pending.projectId || null) !== projectId ||
      typeof pending.key !== "string" || typeof pending.path !== "string") pending = null;
  const emit = patch => { state = { ...state, ...patch }; if (active) onChange(state); };
  const invalidate = () => {
    generation += 1;
    clearTimeout(timer);
    controller?.abort();
    controller = null;
    polling = false;
  };
  const isCurrent = version => active && generation === version;
  async function request(path, options, version, deadlineMs = timeoutMs) {
    const current = new AbortController();
    controller = current;
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; current.abort(); }, deadlineMs);
    try {
      return await requestJson(path, { ...options, signal: current.signal }, fetchImpl);
    } catch (error) {
      if (timedOut && isCurrent(version)) throw requestError("The request timed out. Check the connection and try again.");
      throw error;
    } finally {
      clearTimeout(deadline);
      if (controller === current) controller = null;
    }
  }
  async function projectRequest(method, args, version) {
    const current = new AbortController();
    controller = current;
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; current.abort(); }, timeoutMs);
    try {
      const api = projectClient || createProjectClient({ fetchImpl, storage, clientId: pending?.clientId || clientId });
      return await api[method](...args, current.signal);
    } catch (error) {
      if (timedOut && isCurrent(version)) throw requestError("The request timed out. Check the saved job before starting again.");
      throw error;
    } finally {
      clearTimeout(deadline);
      if (controller === current) controller = null;
    }
  }
  function validateJob(data) {
    if (typeof data.job_id !== "string" || !["pending", "processing", ...terminal].includes(data.status) || !Array.isArray(data.clips)) {
      throw requestError("Clipr returned an invalid job response. Please try again.");
    }
    return data;
  }
  const persist = () => { if (storageKey) writeStored(storage, storageKey, pending); };
  function accept(data, version) {
    const job = validateJob(data);
    if ((job.client_id && job.client_id !== (pending?.clientId || clientId)) || (job.idempotency_key && job.idempotency_key !== pending?.key) ||
        (projectId && (job.project_id !== projectId || (pending?.revision && job.revision !== pending.revision)))) {
      throw requestError("Clipr returned a different submission. Check its status before trying again.");
    }
    if (!isCurrent(version)) return;
    failures = 0;
    pending = { ...pending, jobId: job.job_id };
    delete pending.awaitingPublishing;
    persist();
    emit({ job, submitting: false, cancelling: false, retrying: false, retryUnconfirmed: false, checkingStatus: false,
      lastCheckedAt: new Date().toISOString(), error: "", pollError: "", pollIssue: null, cancelError: "",
      retryError: "", canRecover: false, canStartNew: false });
    if (!terminal.has(job.status)) timer = setTimeout(() => poll(version), intervalMs);
  }
  // Reading the status again is always safe. Nothing here submits, retries or cancels a job.
  function again(error, read) {
    failures += 1;
    clearTimeout(timer);
    if (worthRetrying(error)) timer = setTimeout(read, retryMs(failures));
  }
  async function recoveryRequest(version) {
    if (projectId) {
      if (pending.jobId) return request(`/status/${encodeURIComponent(pending.jobId)}`, {}, version);
      const saved = await projectRequest("recoverSubmission", [pending.key, projectId], version);
      if (saved.project_id !== projectId || saved.idempotency_key !== pending.key || saved.client_id !== pending.clientId) {
        throw requestError("Clipr returned another project's submission. Check this project's saved jobs.");
      }
      pending = { ...pending, jobId: saved.id, revision: saved.revision };
      persist();
      return request(`/status/${encodeURIComponent(saved.id)}`, {}, version);
    }
    return request(`/submissions?key=${encodeURIComponent(pending.key)}`, { headers: submissionHeaders(clientId) }, version);
  }
  async function recoverSubmission() {
    if (!active || state.submitting || state.retrying || !pending) return;
    invalidate();
    const version = generation;
    emit({ submitting: true, error: "", canRecover: false });
    try {
      const data = await recoveryRequest(version);
      if (isCurrent(version)) accept(data, version);
    } catch (error) {
      if (isCurrent(version) && error.name !== "AbortError") {
        emit({ submitting: false, error: error.message, canRecover: error.status !== 404 || Boolean(pending?.jobId) });
        if (pending?.jobId) again(error, recoverSubmission);
      }
    }
  }
  async function poll(version, force = false) {
    if (!isCurrent(version) || !state.job || (!force && terminal.has(state.job.status)) || polling || state.submitting || state.cancelling || state.retrying) return;
    polling = true;
    emit({ checkingStatus: true });
    try {
      const data = validateJob(await request(`/status/${encodeURIComponent(state.job.job_id)}`, {}, version));
      if (!isCurrent(version)) return;
      if (data.job_id !== state.job.job_id) throw new Error("Clipr returned a different job. Please check status again.");
      if (projectId && (data.project_id !== projectId || data.revision !== state.job.revision || data.client_id !== state.job.client_id ||
          data.idempotency_key !== state.job.idempotency_key)) throw new Error("Clipr returned another project's revision. Check the saved job again.");
      failures = 0;
      emit({ job: data, pollError: "", pollIssue: null, lastCheckedAt: new Date().toISOString(),
        ...(state.retryUnconfirmed ? { retryError: "", retryUnconfirmed: false } : {}),
        ...((data.cancel_requested_at || terminal.has(data.status)) ? { cancelError: "" } : {}) });
      if (!terminal.has(data.status)) timer = setTimeout(() => poll(version), intervalMs);
    } catch (error) {
      if (isCurrent(version) && error.name !== "AbortError") {
        emit({ pollError: error.message, pollIssue: { status: error.status, code: error.code, retrying: worthRetrying(error) } });
        again(error, () => poll(version, true));
      }
    } finally {
      if (isCurrent(version)) { polling = false; emit({ checkingStatus: false }); }
    }
  }
  return {
    activate() {
      const wasActive = active;
      active = true;
      if (!wasActive && (state.submitting || state.cancelling || state.retrying)) emit({ submitting: false, cancelling: false, retrying: false });
      if (pending && !state.job && !state.submitting) recoverSubmission();
      else if (state.job && !terminal.has(state.job.status)) poll(generation);
    },
    dispose() { active = false; invalidate(); },
    reset() { invalidate(); pending = null; persist(); emit(initial()); },
    setError(error) { emit({ error }); },
    retryPoll() { if (!polling) { clearTimeout(timer); poll(generation, true); } },
    reconnect() {
      if (!state.job && state.canRecover) recoverSubmission();
      else if (state.pollError || state.cancelError || state.retryUnconfirmed ||
          (state.job && !terminal.has(state.job.status) && !polling)) {
        clearTimeout(timer);
        poll(generation, true);
      }
    },
    recoverSubmission,
    getState: () => state,
    async observe(saved) {
      if (!active || state.job || state.submitting || pending || !projectId) return;
      checked("Job", saved);
      if (saved.project_id !== projectId) throw new Error("Cannot reopen another project's job.");
      // Observing a saved result must not replace a submission recovery key.
      // Its stable route and backend history already carry the result identity.
      storageKey = null;
      pending = { path: scope, clientId: saved.client_id, key: saved.idempotency_key, projectId,
        jobId: saved.id, revision: saved.revision };
      persist();
      invalidate();
      const version = generation;
      emit({ submitting: true, error: "" });
      try {
        const data = await request(`/status/${encodeURIComponent(saved.id)}`, {}, version);
        if (isCurrent(version)) accept(data, version);
      } catch (error) {
        if (isCurrent(version) && error.name !== "AbortError") {
          emit({ submitting: false, error: error.message, canRecover: true });
          again(error, recoverSubmission);
        }
      }
    },
    async submitProject(expectedRevision, sourceJobId, replacementAssetId, fileMode, selectionMode, publishing) {
      if (!projectId || !active || state.submitting || state.retrying || state.canRecover || (pending?.jobId && !state.job) || (state.job && !terminal.has(state.job.status))) return;
      invalidate();
      const version = generation;
      emit({ ...initial(), job: sourceJobId ? state.job : null, submitting: true });
      const publishingKey = publishing && requestFingerprint("publishing", { body: publishing });
      const fingerprint = JSON.stringify([projectId, expectedRevision,
        ...[sourceJobId, replacementAssetId, fileMode, selectionMode, publishingKey].filter(Boolean)]);
      storageKey = keyFor(scope);
      if (!pending || pending.fingerprint !== fingerprint || pending.clientId !== clientId) {
        // A reopened draft stays editable. Reuse its pending key on an explicit retry of the same revision.
        const stored = readStored(storage, storageKey);
        const sameAttempt = stored?.projectId === projectId && stored.path === scope && stored.clientId === clientId &&
          stored.fingerprint === fingerprint && !stored.jobId && typeof stored.key === "string" && stored.key.length > 0;
        pending = { path: scope, projectId, fingerprint, clientId, key: sameAttempt ? stored.key : newSubmissionId() };
      }
      if (publishing) pending.awaitingPublishing = true;
      persist();
      try {
        const saved = await projectRequest("createCreation", [projectId, { schema_version: 1, expected_revision: expectedRevision,
          client_id: clientId, idempotency_key: pending.key, ...(sourceJobId ? { source_job_id: sourceJobId } : {}),
          ...(replacementAssetId ? { replacement_asset_id: replacementAssetId } : {}),
          ...(publishing ? { publishing } : {}),
          ...(fileMode ? { file_mode: fileMode } : {}), ...(selectionMode ? { selection_mode: selectionMode } : {}) }], version);
        if (!isCurrent(version)) return;
        if (saved.project_id !== projectId || saved.revision !== expectedRevision + 1 || saved.idempotency_key !== pending.key || saved.client_id !== clientId) {
          throw requestError("Clipr returned a different project submission. Check the saved job before trying again.");
        }
        pending = { ...pending, jobId: saved.id, revision: saved.revision };
        persist();
        accept(await request(`/status/${encodeURIComponent(saved.id)}`, {}, version), version);
      } catch (error) {
        if (!isCurrent(version) || error.name === "AbortError") return;
        let canRecover = error.status === undefined || error.status >= 500 || Boolean(pending.jobId);
        if (canRecover) {
          try {
            const data = await recoveryRequest(version);
            if (isCurrent(version)) accept(data, version);
            return;
          } catch (recoveryError) {
            if (!isCurrent(version)) return;
            canRecover = recoveryError.status !== 404 || Boolean(pending?.jobId);
          }
        }
        if (publishing && !canRecover) { delete pending.awaitingPublishing; persist(); }
        emit({ submitting: false, error: error.message, canRecover, canStartNew: error.code === "idempotency_conflict" });
      }
    },
    async cancel() {
      if (!active || state.submitting || state.cancelling || state.retrying || !state.job || terminal.has(state.job.status) || state.job.cancel_requested_at) return;
      const jobId = state.job.job_id;
      invalidate();
      const version = generation;
      emit({ cancelling: true, cancelError: "", pollError: "" });
      try {
        const data = validateJob(await request(`/cancel/${encodeURIComponent(jobId)}`,
          { method: "POST", headers: submissionHeaders(clientId) }, version));
        if (!isCurrent(version)) return;
        if (data.job_id !== jobId) throw requestError("Clipr returned a different job. Check status before requesting cancellation again.");
        accept(data, version);
      } catch (error) {
        if (!isCurrent(version) || error.name === "AbortError") return;
        emit({ cancelling: false, cancelError: error.ambiguous
          ? "Cancellation could not be confirmed. Checking job status; you can request cancellation again if it is still running."
          : error.message });
        poll(version);
      }
    },
    async retry() {
      if (!active || state.submitting || state.cancelling || state.retrying || state.retryUnconfirmed || state.pollError ||
        !["error", "partial"].includes(state.job?.status) || !state.job.can_retry || !state.job.retry_attempt_id) return;
      const jobId = state.job.job_id, attemptId = state.job.retry_attempt_id;
      invalidate();
      const version = generation;
      emit({ retrying: true, retryError: "", pollError: "" });
      try {
        const data = validateJob(await request(`/retry/${encodeURIComponent(jobId)}`, {
          method: "POST", headers: submissionHeaders(clientId, null, { "Content-Type": "application/json" }),
          body: JSON.stringify({ schema_version: 1, expected_attempt_id: attemptId }),
        }, version));
        if (!isCurrent(version)) return;
        if (data.job_id !== jobId) throw requestError("Clipr returned a different job. Check status before retrying again.");
        accept(data, version);
      } catch (error) {
        if (!isCurrent(version) || error.name === "AbortError") return;
        if (error.ambiguous) {
          try {
            const data = validateJob(await request(`/status/${encodeURIComponent(jobId)}`, {}, version));
            if (!isCurrent(version)) return;
            if (data.job_id !== jobId) throw requestError("Clipr returned a different job.");
            accept(data, version);
            return;
          } catch (statusError) {
            if (!isCurrent(version)) return;
          }
        }
        emit({ retrying: false, retryUnconfirmed: Boolean(error.ambiguous), retryError: error.ambiguous
          ? "The retry could not be confirmed. Check the saved job before requesting it again."
          : error.message });
      }
    },
    async submit(path, options) {
      if (!active || state.submitting || state.retrying || (state.job && !terminal.has(state.job.status))) return;
      invalidate();
      const version = generation;
      emit({ ...initial(), submitting: true });
      try {
        const fingerprint = requestFingerprint(path, options);
        storageKey = keyFor(path);
        if (!pending || pending.path !== path || pending.fingerprint !== fingerprint) {
          pending = { path, fingerprint, clientId, key: newSubmissionId() };
        }
        // Save before sending: refresh and an accepted-but-lost response retain
        // the same recovery key without storing the file or request text.
        persist();
        const uploading = path === "/create-short" && options.body instanceof FormData;
        const data = await request(path, { ...options, headers: submissionHeaders(clientId, pending.key, options.headers) },
          version, uploading ? uploadTimeoutMs : timeoutMs);
        if (!isCurrent(version)) return;
        accept(data, version);
      } catch (error) {
        if (!isCurrent(version) || error.name === "AbortError") return;
        let canRecover = Boolean(error.ambiguous && pending);
        if (canRecover) {
          try {
            const data = await recoveryRequest(version);
            if (isCurrent(version)) accept(data, version);
            return;
          } catch (recoveryError) {
            if (!isCurrent(version)) return;
            canRecover = recoveryError.status !== 404;
          }
        }
        const message = error.code === "idempotency_conflict" ? "This submission has different saved input. Start a new submission to use your changes." : error.message;
        emit({ submitting: false, error: message, canRecover, canStartNew: error.status === 409 });
      }
    },
  };
}
