import { checked, createProjectClient } from "./projectClient.js";
import { boundedRead } from "./readClient.js";

export const emptyJobDetails = () => ({ key: "", record: null, events: [], usage: null, loading: false,
  recordError: "", eventsError: "", usageError: "", moreEvents: false });

// Status polling drives these reads. This client has no polling timer and never
// submits, retries, or cancels work. Each response is bound to the selected job.
export function createJobDetailsClient(onChange, { projectClient = createProjectClient(), timeoutMs = 30000,
  maxEventPages = 5 } = {}) {
  let state = emptyJobDetails(), selected = null, active = true, generation = 0;
  let controller = null, inFlight = false, refreshRequested = false;
  const emit = patch => { state = { ...state, ...patch }; if (active) onChange(state); };
  const current = version => active && version === generation;
  const invalidate = () => {
    generation += 1;
    controller?.abort();
    controller = null;
    inFlight = false;
    refreshRequested = false;
  };
  function verifyIdentity(record, job) {
    checked("Job", record);
    if (record.id !== job.job_id || record.project_id !== job.project_id || record.revision !== job.revision ||
      record.client_id !== job.client_id || record.idempotency_key !== job.idempotency_key) {
      throw new Error("The processing details belong to a different saved job. Check this result again.");
    }
    if (state.record && Date.parse(record.updated_at) < Date.parse(state.record.updated_at)) {
      throw new Error("Clipr returned older processing details. The last confirmed steps are kept.");
    }
    return record;
  }
  async function readEvents(job, signal, version) {
    let after = state.events.at(-1)?.id || 0;
    for (let page = 0; page < maxEventPages; page += 1) {
      const events = await projectClient.jobEvents(job.job_id, after, signal);
      if (!current(version) || signal.aborted) return;
      if (!Array.isArray(events) || events.length > 100) throw new Error("The processing history is invalid. Retry loading it.");
      let previous = after;
      for (const event of events) {
        checked("JobEvent", event);
        if (event.job_id !== job.job_id || event.id <= previous) {
          throw new Error("The processing history does not match this job or event order. The confirmed history is kept.");
        }
        previous = event.id;
      }
      emit({ events: [...state.events, ...events], eventsError: "", moreEvents: events.length === 100 });
      after = previous;
      if (events.length < 100) return;
    }
  }
  async function refresh() {
    if (!active || !selected) return;
    if (inFlight) { refreshRequested = true; return; }
    inFlight = true;
    const version = ++generation, job = selected, currentController = new AbortController();
    controller = currentController;
    emit({ loading: true });
    const pending = new Set(["record", "events", "usage"]);
    async function track(name, load, signal) {
      try {
        const value = await load();
        if (current(version) && !signal.aborted) {
          emit({ ...(name !== "events" ? { [name]: value } : {}), [name + "Error"]: "" });
        }
      } catch (error) {
        const reason = signal.aborted ? signal.reason : error;
        if (current(version) && reason.name !== "AbortError") emit({ [name + "Error"]: reason.message });
      } finally {
        pending.delete(name);
      }
    }
    try {
      await boundedRead(signal => Promise.allSettled([
        track("record", async () => verifyIdentity(await projectClient.job(job.job_id, signal), job), signal),
        track("events", () => readEvents(job, signal, version), signal),
        track("usage", async () => {
          const usage = await projectClient.jobUsage(job.job_id, signal);
          checked("JobUsage", usage);
          if (usage.job_id !== job.job_id || (usage.admission && usage.admission.job_id !== job.job_id) ||
            usage.calls.some(call => call.job_id !== job.job_id) ||
            (usage.execution && (usage.execution.id !== job.job_id ||
              (usage.execution.job_id && usage.execution.job_id !== job.job_id)))) {
            throw new Error("The provider usage belongs to a different saved job. The confirmed usage is kept.");
          }
          return usage;
        }, signal),
      ]), currentController, timeoutMs, "Loading processing details timed out. Retry to reconnect.");
    } catch (error) {
      if (current(version) && error.name !== "AbortError") {
        emit(Object.fromEntries([...pending].map(name => [name + "Error", error.message])));
      }
    } finally {
      if (current(version)) {
        inFlight = false;
        controller = null;
        emit({ loading: false });
        if (refreshRequested) { refreshRequested = false; refresh(); }
      }
    }
  }
  return {
    refresh,
    getState: () => state,
    observe(job) {
      const key = job ? [job.job_id, job.project_id, job.revision, job.client_id, job.idempotency_key].join(":") : "";
      if (key !== state.key) {
        invalidate();
        selected = job;
        emit({ ...emptyJobDetails(), key });
      } else selected = job;
      if (job) refresh();
    },
    activate() { active = true; if (selected) refresh(); },
    reconnect() { if (state.recordError || state.eventsError || state.usageError) refresh(); },
    dispose() { active = false; invalidate(); },
  };
}
