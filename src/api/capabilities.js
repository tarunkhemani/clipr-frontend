import { createProjectClient } from "../projectClient.js";

export const loadCapabilities = signal => createProjectClient().capabilities(signal);

export function creationAvailable(capabilities, kind, uploaded = false) {
  const needsUpload = kind === "template" || (kind === "clips" && uploaded);
  return Boolean(capabilities?.projects && capabilities.project_drafts && capabilities.durable_jobs &&
    capabilities.export_render && (kind !== "clips" || uploaded || capabilities.url_import) &&
    (!needsUpload || capabilities.asset_upload));
}

export function capabilityMessage(capabilities, kind, job, uploaded) {
  if (!capabilities) return "";
  if (!creationAvailable(capabilities, kind, uploaded)) {
    if (kind === "clips" && !uploaded && creationAvailable(capabilities, kind, true)) {
      return "YouTube link import is unavailable. Choose a video file to find clips.";
    }
    return "Video creation is unavailable. Check the local Clipr setup, then check availability again. Your saved input is kept.";
  }
  if (capabilities.worker_required && !capabilities.worker_running) {
    if (job && !["pending", "processing"].includes(job.status)) return "";
    return "Local processing was offline at the last check. You can queue a video now. Start Clipr's processing worker on its computer to continue.";
  }
  return "";
}
