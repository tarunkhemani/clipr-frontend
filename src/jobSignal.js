import { limitedService } from "./jobPresentation.js";

// What the browser tab and the optional notification say about a job.
export const pageTitle = "Clipr — Video projects";
const ended = new Set(["done", "partial", "error", "cancelled"]);
export const hasEnded = job => ended.has(job?.status);

const clips = count => `${count} ${count === 1 ? "clip" : "clips"}`;

export function outcome(job) {
  if (job.status === "cancelled") return "Cancelled";
  if (job.status === "error") return "Job stopped";
  if (job.outcome === "no_candidates") return "No clips found";
  if (job.outcome === "manual_ready") return "Video ready to review";
  if (!job.clips?.length) return "Video ready";
  return clips(job.clips.length) + " ready" + (job.failures?.length ? `, ${job.failures.length} failed` : "");
}

export function tabTitle(job, { pollError } = {}) {
  if (!job) return pageTitle;
  if (hasEnded(job)) return `${["done", "partial"].includes(job.status) ? "✓ " : ""}${outcome(job)} · Clipr`;
  if (pollError) return "Reconnecting · Clipr";
  if (job.cancel_requested_at) return "Stopping · Clipr";
  if (limitedService(job)) return `Waiting for ${limitedService(job)} · Clipr`;
  if (job.waiting_for === "storage") return "Waiting for space · Clipr";
  if (job.waiting_for || job.retry_at) return "Waiting · Clipr";
  if (job.status === "pending") return "Queued · Clipr";
  return `${job.stage === "render" && job.progress_detail ? job.progress_detail : `${job.progress ?? 0}%`} · Clipr`;
}

const key = "clipr:notify";
const local = () => { try { return globalThis.localStorage || null; } catch { return null; } };

export const canNotify = (api = globalThis.Notification) => typeof api === "function" && api.permission !== "denied";
export const wantsNotice = (storage = local(), api = globalThis.Notification) =>
  canNotify(api) && api.permission === "granted" && storage?.getItem(key) === "on";

export async function chooseNotice(on, storage = local(), api = globalThis.Notification) {
  if (on && api.permission !== "granted" && await api.requestPermission() !== "granted") return false;
  try { storage?.setItem(key, on ? "on" : "off"); } catch { return false; }
  return on;
}

// Only for a job seen running, and only while the user is looking elsewhere.
export function notifyEnd(before, job, name, { hidden = document.hidden, storage = local(), api = globalThis.Notification } = {}) {
  if (!before || before.job_id !== job?.job_id || hasEnded(before) || !hasEnded(job) || job.status === "cancelled" ||
      !hidden || !wantsNotice(storage, api)) return null;
  try {
    const notice = new api(outcome(job), { body: name, tag: job.job_id });
    notice.onclick = () => { globalThis.focus?.(); notice.close(); };
    return notice;
  } catch { return null; }  // Android allows notifications only from a service worker.
}
