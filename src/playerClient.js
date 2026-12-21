import { createProjectClient } from "./projectClient.js";

function unavailable(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Read the output captured by the job, even if the project has newer revisions.
export function createResultPlayerClient({ projectClient = createProjectClient() } = {}) {
  async function check(assetId, signal, jobId) {
    const asset = await projectClient.asset(assetId, signal);
    if (asset.id !== assetId) throw new Error("Clipr returned a different preview asset.");
    if (["expiring", "expired"].includes(asset.availability)) {
      throw unavailable("This output file has expired. Create a new output from your saved input.", "asset_expired");
    }
    if (asset.availability === "missing") {
      throw unavailable("This output file is missing. Restore the file and retry, or create a new output from your saved input.", "asset_missing");
    }
    if (asset.metadata.kind !== "video") throw new Error("The saved output is not a video.");
    await projectClient.checkAssetContent(assetId, signal, "video", jobId);
    return { assetId, url: projectClient.assetUrl(assetId, { inline: true, jobId }), downloadUrl: projectClient.assetUrl(assetId, { jobId }) };
  }
  return {
    check,
    async load({ jobId, projectId, revision, assetId }, signal) {
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("The saved output has no valid revision.");
      if (assetId && !/^[0-9a-f]{32}$/.test(assetId)) throw new Error("Invalid project or asset identifier.");
      const job = await projectClient.job(jobId, signal);
      if (job.id !== jobId || job.project_id !== projectId || job.revision !== revision) {
        throw new Error("The saved output belongs to a different job or revision. Reload its status.");
      }
      const render = job.stages.find(stage => stage.name === "render");
      if (!["completed", "partial"].includes(job.state) ||
        !(render?.state === "completed" || (job.state === "partial" && render?.state === "failed")) ||
        (!assetId && render.artifact_ids.length !== 1)) {
        throw new Error("This job has no single completed video to preview.");
      }
      assetId ||= render.artifact_ids[0];
      if (!render.artifact_ids.includes(assetId) || !job.artifact_ids.includes(assetId)) {
        throw new Error("The preview asset is not a validated output of this saved job.");
      }
      return { ...(await check(assetId, signal, jobId)), projectId, revision };
    },
  };
}
