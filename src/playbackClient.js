import { createProjectClient } from "./projectClient.js";
import schema from "./contracts/schema.js";
import { outputTimeUs } from "./playbackTiming.js";

const mediaReadTimeoutMs = 30000;

export function validatePlayback(manifest, { jobId, projectId, revision, assetId }, recipeHash) {
  if (manifest.job_id !== jobId || manifest.project_id !== projectId || manifest.revision !== revision || manifest.output_asset_id !== assetId ||
      (recipeHash && recipeHash !== manifest.recipe_hash)) throw new Error("The playback belongs to a different saved output or revision.");
  const sequence = manifest.sequence, sourceIds = new Set(manifest.sources.map(source => source.asset_id));
  if (sourceIds.size !== manifest.sources.length || sourceIds.has(assetId) || manifest.clean_asset_id === assetId) {
    throw new Error("The clean preview does not match its saved sources.");
  }
  const captioned = manifest.captioned_asset_id;
  if (captioned && (!manifest.captions || !manifest.clean_asset_id || captioned === manifest.clean_asset_id ||
      captioned === assetId || sourceIds.has(captioned))) throw new Error("The captioned preview does not match the saved output.");
  let end = 0;
  for (const item of sequence.items) {
    if (item.timeline.start_us !== end || item.timeline.end_us > sequence.duration_us ||
        (item.asset_id && !sourceIds.has(item.asset_id)) || (item.source && item.source.end_us - item.source.start_us !== item.timeline.end_us - item.timeline.start_us)) {
      throw new Error("The saved playback has invalid source or sequence intervals.");
    }
    end = item.timeline.end_us;
  }
  if (end !== sequence.duration_us || sequence.audio.some(item => !sourceIds.has(item.asset_id))) {
    throw new Error("The saved playback has incomplete source coverage.");
  }
  const groups = manifest.captions?.groups || [], occurrences = new Set();
  const captionDuration = outputTimeUs(manifest, sequence.duration_us);
  const outputDuration = manifest.output_duration_us ?? sequence.duration_us;
  const accelerated = manifest.clip_rate && manifest.clip_rate !== "1/1";
  if ((accelerated && manifest.output_duration_us == null) || outputDuration < captionDuration ||
      (manifest.captions && manifest.captions.duration_us !== captionDuration)) throw new Error("The caption and video clocks disagree.");
  end = 0;
  for (const group of groups) {
    if (group.timeline.start_us < end || group.timeline.end_us > captionDuration) throw new Error("The saved captions have invalid intervals.");
    end = group.timeline.end_us;
    for (const word of group.words) {
      if (occurrences.has(word.id) || word.timeline.start_us < group.timeline.start_us || word.timeline.end_us > group.timeline.end_us) {
        throw new Error("The saved caption occurrences have invalid timing.");
      }
      occurrences.add(word.id);
    }
    if (group.words.length && (group.text !== group.words.map(word => word.text).join(" ") ||
      group.word_ids.join(":") !== group.words.map(word => word.id).join(":"))) throw new Error("The saved caption text does not match its timed occurrences.");
  }
  if ((!manifest.clean_asset_id && manifest.thumbnails.length) || manifest.thumbnails.some((thumbnail, index) =>
    thumbnail.time_us >= outputDuration || (index && thumbnail.time_us <= manifest.thumbnails[index - 1].time_us))) {
    throw new Error("The saved thumbnails do not match the sequence clock.");
  }
  return manifest;
}

export function createPlaybackClient({ projectClient = createProjectClient() } = {}) {
  async function checkMedia(assetId, kind, signal) {
    const asset = await projectClient.asset(assetId, signal);
    if (asset.id !== assetId || asset.metadata.kind !== kind) throw new Error("Clipr returned a different preview file.");
    if (asset.availability !== "available") {
      const error = new Error(asset.availability === "missing" ? "This preview file is missing. Retry its file check or use the exact output." :
        "This preview file has expired. The saved output has its own file check.");
      error.code = asset.availability === "missing" ? "asset_missing" : "asset_expired";
      throw error;
    }
    await projectClient.checkAssetContent(assetId, signal, kind);
    return projectClient.assetUrl(assetId, { inline: true });
  }
  async function draft(manifest, signal) {
    if (!manifest.clean_asset_id) throw new Error("The prepared preview has no clean video.");
    if (!manifest.captioned_asset_id) return { manifest, url: await checkMedia(manifest.clean_asset_id, "video", signal) };
    const [url, captionedUrl] = await Promise.all([
      checkMedia(manifest.clean_asset_id, "video", signal), checkMedia(manifest.captioned_asset_id, "video", signal),
    ]);
    return { manifest, url, captionedUrl };
  }
  return {
    async timeoutForPreview(manifest, signal) {
      if (manifest.clean_asset_id) return mediaReadTimeoutMs;
      let seconds = schema.$defs.LocalLimits.properties.execution_timeout_seconds.default;
      try {
        const limits = await projectClient.limits(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
        seconds = limits.execution_timeout_seconds ?? seconds;
      } catch {
        // An older or temporarily unavailable limits endpoint can use the API default.
        signal.throwIfAborted();
      }
      // Allow the server its full render budget, then time to check the saved media.
      return Math.min(2 ** 31 - 1, seconds * 1000 + mediaReadTimeoutMs);
    },
    async read(identity, signal) {
      return validatePlayback(await projectClient.playback(identity.jobId, identity.assetId, identity.revision, signal), identity);
    },
    async prepare(identity, recipeHash, signal) {
      const manifest = validatePlayback(await projectClient.preparePlayback(identity.jobId, identity.assetId, identity.revision, signal), identity, recipeHash);
      return draft(manifest, signal);
    },
    draft,
    thumbnail: (thumbnail, signal) => checkMedia(thumbnail.asset_id, "image", signal),
  };
}
