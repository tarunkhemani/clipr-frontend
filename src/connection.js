// How a page recovers after a failed read: it asks again after 2, 5 and 15 seconds, then every
// 30 seconds, and at once when the network or the tab comes back.
const waits = [2000, 5000, 15000, 30000];

export const retryDelay = failures => waits[Math.min(Math.max(failures, 1), waits.length) - 1];

// Another try cannot fix a missing job, a lost login or a refused request.
export const worthRetrying = error => error.status === undefined || error.status >= 500 || [408, 429].includes(error.status);

export function onReturn(callback, target = globalThis) {
  const visible = () => { if (target.document?.visibilityState === "visible") callback(); };
  target.addEventListener("online", callback);
  target.document?.addEventListener("visibilitychange", visible);
  return () => {
    target.removeEventListener("online", callback);
    target.document?.removeEventListener("visibilitychange", visible);
  };
}
