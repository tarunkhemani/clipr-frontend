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
  timeoutMessage = "Loading timed out. Check the connection and retry." } = {}) {
  let state = emptyRead(), active = true, generation = 0, controller = null, inFlight = false;
  const emit = patch => { state = { ...state, ...patch }; if (active) onChange(state); };
  async function refresh() {
    if (!active || inFlight) return;
    inFlight = true;
    const version = generation, current = new AbortController();
    controller = current;
    emit({ loading: true, error: "", issue: null });
    try {
      const data = await boundedRead(load, current, timeoutMs, timeoutMessage);
      if (active && version === generation) emit({ data, error: "", issue: null });
    } catch (error) {
      if (active && version === generation && error.name !== "AbortError") {
        emit({ error: error.message, issue: { status: error.status, code: error.code } });
      }
    } finally {
      if (active && version === generation) {
        inFlight = false;
        controller = null;
        emit({ loading: false });
      }
    }
  }
  return {
    refresh,
    getState: () => state,
    activate() {
      active = true;
      refresh();
    },
    reconnect() { if (state.error) refresh(); },
    dispose() {
      active = false;
      generation += 1;
      controller?.abort();
      controller = null;
      inFlight = false;
    },
  };
}
