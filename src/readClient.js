import { retryDelay, worthRetrying } from "./connection.js";

// A read can finish its deadline even when a transport ignores AbortSignal.
export async function boundedRead(load, controller, timeoutMs, timeoutMessage) {
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(controller.signal.reason || new DOMException("Aborted", "AbortError"));
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener("abort", onAbort, { once: true });
  });
  const deadline = setTimeout(() => controller.abort(new Error(timeoutMessage)), timeoutMs);
  try {
    return await Promise.race([Promise.resolve().then(() => load(controller.signal)), aborted]);
  } finally {
    clearTimeout(deadline);
    controller.signal.removeEventListener("abort", onAbort);
  }
}

export const emptyRead = () => ({ data: null, loading: false, error: "", issue: null });

export function createReadClient(load, onChange, { timeoutMs = 30000,
  timeoutMessage = "Loading timed out. Check the connection and retry.", retryMs = retryDelay } = {}) {
  let state = emptyRead(), active = true, generation = 0, controller = null, inFlight = false, timer = null, failures = 0;
  const emit = patch => { state = { ...state, ...patch }; if (active) onChange(state); };
  // An automatic retry keeps the message on the page until there is something newer to say.
  async function read(quiet) {
    if (!active || inFlight) return;
    clearTimeout(timer);
    inFlight = true;
    const version = generation, current = new AbortController();
    controller = current;
    emit(quiet ? { loading: true } : { loading: true, error: "", issue: null });
    try {
      const data = await boundedRead(load, current, timeoutMs, timeoutMessage);
      if (active && version === generation) { failures = 0; emit({ data, error: "", issue: null }); }
    } catch (error) {
      if (active && version === generation && error.name !== "AbortError") {
        emit({ error: error.message, issue: { status: error.status, code: error.code } });
        failures += 1;
        if (worthRetrying(error)) timer = setTimeout(() => read(true), retryMs(failures));
      }
    } finally {
      if (active && version === generation) {
        inFlight = false;
        controller = null;
        emit({ loading: false });
      }
    }
  }
  const refresh = () => read(false);
  return {
    refresh,
    getState: () => state,
    activate() {
      active = true;
      refresh();
    },
    reconnect() { if (state.error) read(true); },
    dispose() {
      active = false;
      generation += 1;
      clearTimeout(timer);
      controller?.abort();
      controller = null;
      inFlight = false;
    },
  };
}
