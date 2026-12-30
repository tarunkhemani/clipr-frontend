import test from "node:test";
import assert from "node:assert/strict";
import { createFramingClient, cropFromControls, cropZoom, fillAperture, framingChoices, minimumCropZoom, validateFraming, validateFramingExport } from "./framingClient.js";

const id = n => n.toString(16).padStart(32, "0");
const identity = { jobId: id(1), projectId: id(2), revision: 3, assetId: id(3), cutId: id(4) };
const copy = value => structuredClone(value);
function fixture() {
  const item = { id: id(5), asset_id: id(6), source: { start_us: 400000, end_us: 1400000 },
    timeline: { start_us: 0, end_us: 1000000 }, framing: "fit", crop: [] };
  const capture = { job_id: identity.jobId, job_revision: 3, output_asset_id: identity.assetId, cut_id: identity.cutId,
    recipe_hash: "a".repeat(64), source_asset_id: id(6), source: copy(item.source) };
  const sequence = { id: id(7), width: 1080, height: 1920, frame_rate: { numerator: 30, denominator: 1 }, duration_us: 1000000,
    items: [item], audio: [{ asset_id: id(6), role: "original", source: copy(item.source), timeline: copy(item.timeline) }],
    captions: [{ id: id(9), text: "Keep the reaction", timeline: { start_us: 0, end_us: 1000000 }, word_ids: [id(8)] }],
    caption_style: { position: "bottom", size: 72 }, captured_clip: capture };
  return { job_id: identity.jobId, project_id: identity.projectId, job_revision: 3, output_asset_id: identity.assetId,
    cut_id: identity.cutId, recipe_hash: capture.recipe_hash, edit_revision: 3, current_revision: 3, saved: false,
    source_asset: { id: id(6), metadata: { width: 640, height: 360, kind: "video" }, availability: "available" },
    sequence, automatic_sequence: copy(sequence), subjects: [{ item_id: id(5), subject_id: "0:1", box: { x: .8, y: .3, width: .1, height: .2 } }],
    preview: null, export_job: null };
}
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
const exportJob = workspace => ({ id: id(11), project_id: workspace.project_id, revision: workspace.edit_revision,
  sequence_id: workspace.sequence.id, kind: "export", state: "completed", artifact_ids: [id(12)], export_ids: [id(13)] });

test("framing accepts the captured cut and rejects mismatched source, item and caption clocks", () => {
  const workspace = fixture();
  assert.equal(validateFraming(workspace, identity), workspace);
  for (const mutate of [value => { value.cut_id = id(20); }, value => { value.job_id = id(20); },
    value => { value.sequence.items[0].id = id(20); }, value => { value.sequence.items[0].source.start_us += 1000; },
    value => { value.sequence.audio[0].source.start_us += 1000; }, value => { value.sequence.captions[0].text = "Another claim"; },
    value => { value.sequence.width = 720; }, value => { value.subjects[0].item_id = id(20); }]) {
    const value = copy(workspace); mutate(value); assert.throws(() => validateFraming(value, identity), /framing|captured|shot/);
  }
});

test("framing preview and export must belong to the selected correction revision", () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  workspace.preview = { project_id: identity.projectId, sequence_id: workspace.sequence.id, revision: 3, preview_mode: "draft" };
  assert.throws(() => validateFraming(workspace, identity), /another saved correction/);
  workspace.preview = null;
  const job = exportJob(workspace);
  assert.equal(validateFramingExport(job, workspace), job);
  assert.throws(() => validateFramingExport({ ...job, revision: 3 }, workspace), /another saved correction/);
});

test("crop controls preserve portrait aspect, source rotation, pixel aspect and edge bounds", () => {
  const sequence = fixture().sequence;
  for (const metadata of [{ width: 640, height: 360 }, { width: 360, height: 640, rotation: 90 },
    { width: 720, height: 576, sample_aspect_ratio: { numerator: 16, denominator: 15 } }, { width: 360, height: 640 }]) {
    for (const horizontal of [0, 50, 100]) for (const vertical of [0, 100]) for (const zoom of [1, 4, 8]) {
      const rect = cropFromControls({ horizontal, vertical, zoom }, metadata, sequence);
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 1 && rect.y + rect.height <= 1);
      let aspect = metadata.width / metadata.height * (metadata.sample_aspect_ratio ? 16 / 15 : 1);
      if (metadata.rotation === 90) aspect = 1 / aspect;
      assert.ok(Math.abs(aspect * rect.width / rect.height - sequence.width / sequence.height) < 1e-8);
    }
  }
  assert.throws(() => cropFromControls({ zoom: NaN }, { width: 640, height: 360 }, sequence), /Choose a crop/);
});

test("a partial fit keeps both sides of the opening visible and reopens at the saved zoom", () => {
  const sequence = { width: 1080, height: 1920 };
  for (const metadata of [{ width: 426, height: 240 }, { width: 240, height: 426, rotation: 270 },
    { width: 240, height: 960 }]) {
    const fill = fillAperture(metadata, sequence);
    const min = minimumCropZoom(fill);
    const full = cropFromControls({ zoom: min }, metadata, sequence);
    assert.deepEqual(full, { x: 0, y: 0, width: 1, height: 1 });
    assert.equal(cropZoom(full, fill), min);
    const zoom = .75;
    const intermediate = cropFromControls({ zoom }, metadata, sequence);
    assert.ok(Math.abs(cropZoom(intermediate, fill) - zoom) < 1e-10);
    assert.ok(intermediate.width > fill.width || intermediate.height > fill.height);
    assert.ok(intermediate.width === 1 || intermediate.height === 1);
  }
  const opening = cropFromControls({ horizontal: 46, zoom: .4 }, { width: 426, height: 240 }, sequence);
  assert.ok(opening.x <= .08 && opening.x + opening.width >= .84);
  const custom = { x: .1, y: .2, width: .4, height: .6 }, source = { width: 426, height: 240 };
  const zoom = cropZoom(custom, fillAperture(source, sequence));
  const moved = cropFromControls({ horizontal: 70, zoom }, source, sequence, custom);
  assert.ok(Math.abs(moved.width - custom.width) < 1e-10 && Math.abs(moved.height - custom.height) < 1e-10);
});

test("lost framing acknowledgement reuses the saved identity after reloading the client", async () => {
  const workspace = fixture(), saved = copy(workspace), local = storage(), bodies = [];
  saved.saved = true; saved.edit_revision = saved.current_revision = 4;
  const api = { async saveFraming(job, asset, body) { bodies.push(copy(body)); if (bodies.length === 1) throw new Error("Lost reply"); return saved; } };
  const first = createFramingClient({ api, storage: local });
  await assert.rejects(() => first.save(workspace, id(5), { mode: "fit", crop: [], regions: [], subject_id: null }), /Lost reply/);
  assert.ok(first.pending(identity));
  const reloaded = createFramingClient({ api, storage: local });
  assert.equal((await reloaded.retrySave(identity)).edit_revision, 4);
  assert.deepEqual(bodies[1], bodies[0]); assert.equal(reloaded.pending(identity), null);
});

test("an unconfirmed shot correction cannot be reassigned to another item or crop", async () => {
  const workspace = fixture(), local = storage(); let writes = 0;
  const client = createFramingClient({ storage: local, api: { async saveFraming() { writes++; throw new Error("Connection lost"); } } });
  await assert.rejects(() => client.save(workspace, id(5), { mode: "fit" }), /Connection lost/);
  await assert.rejects(() => client.save(workspace, id(20), { mode: "fill" }), /unconfirmed/);
  assert.equal(writes, 1);
});

test("a rejected stale save can reload the new revision without duplicating the old request", async () => {
  const workspace = fixture(), local = storage(), bodies = [];
  const api = { async saveFraming(job, asset, body) { bodies.push(copy(body)); if (bodies.length === 1) {
    const error = new Error("Newer edits exist"); error.status = 409; throw error;
  } return { ...copy(workspace), saved: true, edit_revision: 5, current_revision: 5 }; } };
  const client = createFramingClient({ api, storage: local });
  await assert.rejects(() => client.save(workspace, id(5), { mode: "fit" }), /Newer edits/);
  assert.equal(client.pending(identity), null);
  await client.save({ ...workspace, edit_revision: 4, current_revision: 4 }, id(5), { mode: "fit" });
  assert.notEqual(bodies[0].save_id, bodies[1].save_id); assert.equal(bodies[1].expected_revision, 4);
});

test("preview preparation is bound to the saved item revision and checks its video", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  const calls = [];
  const record = { project_id: workspace.project_id, revision: 4, sequence_id: workspace.sequence.id, preview_mode: "draft", asset_id: id(12) };
  const api = { async createPreview(project, body) { calls.push(body); return record; }, async asset(assetId) { return { id: assetId, metadata: { kind: "video" }, availability: "available" }; },
    async checkAssetContent(assetId) { calls.push(assetId); }, assetUrl: assetId => `/assets/${assetId}` };
  assert.equal((await createFramingClient({ api }).preview(workspace)).url, `/assets/${id(12)}`);
  assert.equal(calls[0].revision, 4); assert.equal(calls[0].sequence_id, workspace.sequence.id); assert.equal(calls[1], id(12));
  record.revision = 3;
  await assert.rejects(() => createFramingClient({ api }).preview(workspace), /another saved correction/);
});

test("lost export reply recovers one durable submission after reload", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  const local = storage(), job = exportJob(workspace); let writes = 0, key;
  const api = { async createExport(project, body) { writes++; key = body.idempotency_key; throw new Error("Lost export reply"); },
    async recoverSubmission(savedKey, project) { assert.equal(savedKey, key); assert.equal(project, workspace.project_id); return job; } };
  await assert.rejects(() => createFramingClient({ api, storage: local }).export(workspace), /Lost export/);
  assert.equal((await createFramingClient({ api, storage: local }).export(workspace)).id, job.id); assert.equal(writes, 1);
});

test("a confirmed missing export retries the same submission key", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  const local = storage(), keys = [];
  const api = { async createExport(project, body) { keys.push(body.idempotency_key); if (keys.length === 1) throw new Error("Not delivered"); return exportJob(workspace); },
    async recoverSubmission() { const error = new Error("Missing"); error.status = 404; throw error; } };
  const client = createFramingClient({ api, storage: local });
  await assert.rejects(() => client.export(workspace), /Not delivered/);
  await client.export(workspace); assert.equal(keys[0], keys[1]);
});

test("the corrected download requires the export's validated artifact membership", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  const job = exportJob(workspace);
  const api = { async exportRecord() { return { kind: "export", project_id: workspace.project_id, revision: 4,
    sequence_id: workspace.sequence.id, asset_id: id(20) }; } };
  await assert.rejects(() => createFramingClient({ api }).download(job, workspace), /another correction/);
});

test("an older recovered receipt cannot overwrite a newer correction", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = 4; workspace.current_revision = 5;
  let writes = 0;
  const client = createFramingClient({ api: { async saveFraming() { writes++; } } });
  await assert.rejects(() => client.save(workspace, id(5), { mode: "fill" }), /Newer edits/);
  assert.equal(writes, 0);
});

test("a confirmed cancelled export can start a fresh submission for the same saved revision", async () => {
  const workspace = fixture(); workspace.saved = true; workspace.edit_revision = workspace.current_revision = 4;
  workspace.export_job = { ...exportJob(workspace), state: "cancelled" };
  let writes = 0;
  const api = { async job() { return workspace.export_job; }, async createExport(project, body) {
    writes++; assert.equal(body.revision, 4); return exportJob(workspace);
  } };
  const result = await createFramingClient({ api, storage: storage() }).export(workspace);
  assert.equal(result.state, "completed"); assert.equal(writes, 1);
});

test("people can be chosen only where Clipr saved them", () => {
  const workspace = fixture(), item = workspace.sequence.items[0], choose = mode => framingChoices(workspace, item, mode);
  assert.deepEqual([choose("automatic").both, choose("automatic").subject], [false, true]);
  workspace.subjects.push({ ...workspace.subjects[0], subject_id: "0:2" });
  assert.equal(choose("automatic").both, true);
  assert.match(choose("automatic").note, /numbered face/);
  workspace.subjects = [];
  assert.deepEqual([choose("automatic").both, choose("automatic").subject], [false, false]);
  assert.match(choose("automatic").note, /manual crop/);
  assert.equal(choose("both").both, true); // A saved choice stays selectable.
  workspace.automatic_sequence.items[0].panels = [{}, {}];
  assert.equal(choose("automatic").both, true);
});
