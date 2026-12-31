import { createProjectClient } from "./projectClient.js";
import { browserStorage, newSubmissionId, readStored, requestFingerprint, writeStored } from "./submissionIdentity.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const saveId = () => newSubmissionId().replaceAll("-", "");

export function validateFraming(workspace, identity) {
  const { jobId, projectId, revision, assetId, cutId } = identity;
  if (workspace.job_id !== jobId || workspace.project_id !== projectId || workspace.job_revision !== revision ||
      workspace.output_asset_id !== assetId || workspace.cut_id !== cutId) throw new Error("This framing belongs to another captured clip.");
  const automatic = workspace.automatic_sequence, sequence = workspace.sequence, capture = automatic.captured_clip;
  if (!capture || capture.job_id !== jobId || capture.job_revision !== revision || capture.output_asset_id !== assetId ||
      capture.cut_id !== cutId || capture.recipe_hash !== workspace.recipe_hash || capture.source_asset_id !== workspace.source_asset.id ||
      sequence.id !== automatic.id || sequence.items.length !== automatic.items.length || !same(sequence.reviewed_cut, automatic.reviewed_cut) ||
      !same(sequence.audio, automatic.audio) || !same(sequence.captions, automatic.captions) || !same(sequence.caption_style, automatic.caption_style)) {
    throw new Error("The framing changed its captured source, captions or audio.");
  }
  const source = sequence.reviewed_cut?.source || capture.source;
  if (sequence.reviewed_cut && (sequence.reviewed_cut.job_id !== jobId || sequence.reviewed_cut.source_asset_id !== capture.source_asset_id)) {
    throw new Error("The revision belongs to another source.");
  }
  for (const [index, item] of sequence.items.entries()) {
    const original = automatic.items[index];
    if (item.id !== original.id || item.asset_id !== capture.source_asset_id || !same(item.source, original.source) ||
        !same(item.timeline, original.timeline) || item.source.start_us !== source.start_us + item.timeline.start_us ||
        item.source.end_us !== source.start_us + item.timeline.end_us) throw new Error("The framing belongs to another captured shot.");
  }
  if (sequence.duration_us !== source.end_us - source.start_us || sequence.duration_us !== automatic.duration_us ||
      sequence.width !== automatic.width || sequence.height !== automatic.height || !same(sequence.frame_rate, automatic.frame_rate) ||
      workspace.subjects.some(subject => !sequence.items.some(item => item.id === subject.item_id))) throw new Error("The framing has invalid shot geometry or timing.");
  if (workspace.preview && (workspace.preview.project_id !== projectId || workspace.preview.revision !== workspace.edit_revision ||
      workspace.preview.sequence_id !== sequence.id || workspace.preview.preview_mode !== "draft")) throw new Error("The preview belongs to another saved correction.");
  if (workspace.export_job) validateFramingExport(workspace.export_job, workspace);
  return workspace;
}

export function validateFramingExport(job, workspace) {
  if (job.project_id !== workspace.project_id || job.revision !== workspace.edit_revision || job.sequence_id !== workspace.sequence.id ||
      job.kind !== "export") throw new Error("This export belongs to another saved correction.");
  return job;
}

export function sourcePanelHeight(sequence, includeGameplay = Boolean(sequence.arcade_loop)) {
  return includeGameplay ? 2 * Math.round(sequence.height * 3 / 10) : sequence.height;
}

export function fillAperture(metadata, sequence) {
  const sar = metadata.sample_aspect_ratio, pixelAspect = sar ? sar.numerator / sar.denominator : 1;
  let sourceAspect = metadata.width * pixelAspect / metadata.height;
  if ([90, 270].includes(((metadata.rotation || 0) % 360 + 360) % 360)) sourceAspect = 1 / sourceAspect;
  const relative = (sequence.width / sourcePanelHeight(sequence)) / sourceAspect;
  return { width: Math.min(1, relative), height: Math.min(1, 1 / relative) };
}

export function minimumCropZoom(fill) {
  const fit = Math.min(fill.width, fill.height);
  // Place the fit endpoint on the slider's 0.05 grid so 1x remains selectable.
  return Math.floor(fit * 20) / 20 || fit;
}

export function cropZoom(rect, fill) {
  if (rect.width === 1 && rect.height === 1) return minimumCropZoom(fill);
  return Math.min(8, fill.width / rect.width, fill.height / rect.height);
}

export function cropFromControls({ horizontal = 50, vertical = 50, zoom = 1 }, metadata, sequence, previous) {
  const fill = fillAperture(metadata, sequence);
  if (![horizontal, vertical, zoom].every(Number.isFinite) || horizontal < 0 || horizontal > 100 || vertical < 0 || vertical > 100 ||
      zoom < minimumCropZoom(fill) || zoom > 8) {
    throw new Error("Choose a crop position from 0 to 100 and a zoom within the source range.");
  }
  let width = Math.min(1, fill.width / zoom), height = Math.min(1, fill.height / zoom);
  if (previous && zoom > minimumCropZoom(fill)) {
    // Older API-authored rectangles can have their own aspect even before either
    // edge reaches the source boundary. Preserve it when moving or resizing them.
    const oldZoom = cropZoom(previous, fill);
    if (Math.abs(previous.width - Math.min(1, fill.width / oldZoom)) > 1e-8 ||
        Math.abs(previous.height - Math.min(1, fill.height / oldZoom)) > 1e-8) {
      width = Math.min(1, previous.width * oldZoom / zoom);
      height = Math.min(1, previous.height * oldZoom / zoom);
    }
  }
  return { x: Math.min(1 - width, Math.max(0, horizontal / 100 - width / 2)),
    y: Math.min(1 - height, Math.max(0, vertical / 100 - height / 2)), width, height };
}

export function createFramingClient({ api = createProjectClient(), storage = browserStorage() } = {}) {
  const keyFor = identity => `clipr:framing-save:${identity.jobId}:${identity.assetId}:${identity.cutId}`;
  const identityOf = workspace => ({ jobId: workspace.job_id, projectId: workspace.project_id, revision: workspace.job_revision,
    assetId: workspace.output_asset_id, cutId: workspace.cut_id });
  async function media(assetId, signal) {
    const asset = await api.asset(assetId, signal);
    if (asset.id !== assetId || asset.metadata.kind !== "video" || asset.availability !== "available") {
      throw new Error("This video is unavailable. Retry its saved file check.");
    }
    await api.checkAssetContent(assetId, signal);
    return api.assetUrl(assetId, { inline: true });
  }
  async function post(identity, body, signal) {
    const result = validateFraming(await api.saveFraming(identity.jobId, identity.assetId, body, signal), identity);
    if (result.edit_revision !== body.expected_revision + 1) throw new Error("The save returned another correction revision. Check the saved shot.");
    writeStored(storage, keyFor(identity), null);
    return result;
  }
  return {
    api, media,
    async open(identity, signal) {
      return validateFraming(await api.framing(identity.jobId, identity.assetId, identity.revision, identity.cutId, signal), identity);
    },
    pending: identity => readStored(storage, keyFor(identity)),
    async save(workspace, itemId, override, signal) {
      if (workspace.edit_revision !== workspace.current_revision) throw new Error("Newer edits exist. Load saved framing before another correction.");
      const identity = identityOf(workspace), key = keyFor(identity);
      const pending = readStored(storage, key);
      const content = { item_id: itemId, override, recipe_hash: workspace.recipe_hash, cut_id: workspace.cut_id };
      const fingerprint = requestFingerprint(key, { body: content });
      if (pending && pending.fingerprint !== fingerprint) throw new Error("A previous framing save is unconfirmed. Retry that correction before changing another shot.");
      const body = pending?.body || { schema_version: 1, revision: workspace.job_revision, expected_revision: workspace.edit_revision,
        ...content, save_id: saveId() };
      writeStored(storage, key, { identity, body, fingerprint });
      try { return await post(identity, body, signal); }
      catch (error) {
        if (error.status && error.status < 500) writeStored(storage, key, null);
        throw error;
      }
    },
    async retrySave(identity, signal) {
      const pending = readStored(storage, keyFor(identity));
      if (!pending || !same(pending.identity, identity)) throw new Error("There is no unconfirmed correction for this captured clip.");
      try { return await post(identity, pending.body, signal); }
      catch (error) { if (error.status && error.status < 500) writeStored(storage, keyFor(identity), null); throw error; }
    },
    async preview(workspace, signal) {
      if (!workspace.saved) throw new Error("Save a correction before preparing its preview.");
      const record = await api.createPreview(workspace.project_id, { schema_version: 1, revision: workspace.edit_revision,
        sequence_id: workspace.sequence.id, mode: "draft" }, signal);
      if (record.project_id !== workspace.project_id || record.revision !== workspace.edit_revision || record.sequence_id !== workspace.sequence.id || record.preview_mode !== "draft") {
        throw new Error("This preview belongs to another saved correction.");
      }
      return { record, url: await media(record.asset_id, signal) };
    },
    async export(workspace, signal) {
      if (!workspace.saved) throw new Error("Save this shot before exporting.");
      const key = `clipr:framing-export:${workspace.project_id}:${workspace.sequence.id}:${workspace.edit_revision}`;
      if (workspace.export_job) {
        const job = validateFramingExport(await api.job(workspace.export_job.id, signal), workspace);
        if (job.state !== "cancelled") return job;
        writeStored(storage, key, null);
      }
      let pending = readStored(storage, key);
      if (pending) {
        try { return validateFramingExport(await api.recoverSubmission(pending.key, workspace.project_id, signal), workspace); }
        catch (error) { if (error.status !== 404) throw error; }
      } else {
        pending = { key: newSubmissionId() };
        writeStored(storage, key, pending);
      }
      try {
        return validateFramingExport(await api.createExport(workspace.project_id, { schema_version: 1,
          revision: workspace.edit_revision, sequence_id: workspace.sequence.id, idempotency_key: pending.key }, signal), workspace);
      } catch (error) {
        if (error.status && error.status < 500) writeStored(storage, key, null);
        throw error;
      }
    },
    async download(job, workspace, signal) {
      validateFramingExport(job, workspace);
      if (job.state !== "completed" || job.export_ids.length !== 1) throw new Error("This export is not ready to download.");
      const record = await api.exportRecord(job.export_ids[0], signal);
      if (record.kind !== "export" || record.project_id !== workspace.project_id || record.revision !== workspace.edit_revision ||
          record.sequence_id !== workspace.sequence.id || !job.artifact_ids.includes(record.asset_id)) throw new Error("The download belongs to another correction.");
      await media(record.asset_id, signal);
      return { record, url: api.exportUrl(record.id) };
    },
  };
}

// Which choices about people work in a shot, and why not. Clips from before people were saved have none.
export function framingChoices(workspace, item, mode) {
  const count = workspace.subjects.filter(subject => subject.item_id === item.id).length;
  const halves = Boolean(workspace.automatic_sequence.items.find(entry => entry.id === item.id)?.panels?.length);
  const both = count > 1 || halves || mode === "both", subject = count > 0 || mode === "subject";
  const note = count ? "Press a numbered face in the original to follow that person." : both && subject ? ""
    : workspace.subjects.length ? "Clipr saved no people for this shot. Use a manual crop to choose what it shows."
      : "Clipr saved no people for this clip. Use a manual crop to choose what each shot shows.";
  return { both, subject, note };
}
