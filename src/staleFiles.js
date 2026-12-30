// After a release, an open tab can ask for files that are gone. One reload fetches the new page.
const stale = new WeakSet();
const key = "clipr:reloaded-at", pauseMs = 60_000;

export const markStale = error => { if (error && typeof error === "object") stale.add(error); };
export const isStale = error => Boolean(error && typeof error === "object" && stale.has(error));

function sessionTab() {
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

// Returns whether the page is reloading. Never twice in a minute, and never while the server is away,
// because that would swap the page for the browser's own error screen.
export async function reloadOnce({ storage = sessionTab(), now = Date.now(), fetchImpl = fetch,
  reload = () => location.reload() } = {}) {
  try {
    const last = Number(storage.getItem(key));
    if (last && now - last < pauseMs) return false;
    const response = await fetchImpl("/", { cache: "no-store" });
    if (!response.ok) return false;
    storage.setItem(key, String(now));
  } catch { return false; }
  reload();
  return true;
}
