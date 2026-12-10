import test from "node:test";
import assert from "node:assert/strict";
import { createPlaybackClient, validatePlayback } from "./playbackClient.js";
import { createProjectClient, checked } from "./projectClient.js";

const jobId = "a".repeat(32), projectId = "b".repeat(32), assetId = "c".repeat(32), sourceId = "d".repeat(32), cleanId = "e".repeat(32), imageId = "f".repeat(32);
const identity = { jobId, projectId, revision: 2, assetId }, interval = { start_us: 0, end_us: 1_000_000 };
const manifest = { schema_version: 1, version: "result-playback-v1", job_id: jobId, project_id: projectId, revision: 2,
  output_asset_id: assetId, recipe_hash: "0".repeat(64), sequence: { schema_version: 1, id: "1".repeat(32), width: 96, height: 160,
    frame_rate: { numerator: 30000, denominator: 1001 }, duration_us: 1_000_000,
    items: [{ id: "2".repeat(32), asset_id: sourceId, source: { start_us: 133367, end_us: 1133367 }, timeline: interval }], audio: [] },
  captions: null, sources: [{ asset_id: sourceId, kind: "video", duration_us: 2_000_000, availability: "available" }], loop_asset_ids: [],
  clean_asset_id: null, thumbnails: [], warnings: [] };

test("playback reads the exact saved job/output/revision without preparing media or selecting newer edits", async () => {
  const signal = new AbortController().signal, calls = [];
  const client = createPlaybackClient({ projectClient: { playback: async (...args) => { calls.push(args); return manifest; },
    preparePlayback: () => { throw new Error("A read must not start a render"); } } });
  assert.equal((await client.read(identity, signal)).revision, 2);
  assert.deepEqual(calls, [[jobId, assetId, 2, signal]]);
  checked("PlaybackManifest", manifest);
});

test("output/revision/recipe mismatches cannot enter the synchronized player", () => {
  for (const changed of [{ job_id: sourceId }, { project_id: sourceId }, { revision: 3 }, { output_asset_id: cleanId }]) {
    assert.throws(() => validatePlayback({ ...manifest, ...changed }, identity), /different saved output/);
  }
  assert.throws(() => validatePlayback(manifest, identity, "1".repeat(64)), /different saved output/);
});

test("a clean preview cannot reuse burned-in output bytes or missing source references", () => {
  for (const changed of [{ clean_asset_id: assetId }, { sources: [{ asset_id: assetId }] }, { sources: [] },
    { sources: [manifest.sources[0], manifest.sources[0]] }]) assert.throws(() => validatePlayback({ ...manifest, ...changed }, identity), /sources|intervals/);
});

test("invalid timeline/caption/thumbnail clocks are rejected before displaying or seeking", () => {
  const variants = [
    { sequence: { ...manifest.sequence, duration_us: 999999 } },
    { sequence: { ...manifest.sequence, items: [{ ...manifest.sequence.items[0], timeline: { start_us: 1, end_us: 1_000_000 } }] } },
    { captions: { duration_us: 2_000_000, groups: [] } },
    { thumbnails: [{ asset_id: imageId, time_us: 0 }] },
    { clean_asset_id: cleanId, thumbnails: [{ asset_id: imageId, time_us: 1_000_000 }] },
  ];
  for (const changed of variants) assert.throws(() => validatePlayback({ ...manifest, ...changed }, identity), /intervals|clock|thumbnails/);
});

test("interactive preparation checks video membership, metadata and content before exposing a safe inline URL", async () => {
  const signal = new AbortController().signal, calls = [];
  const saved = { ...manifest, clean_asset_id: cleanId, thumbnails: [{ asset_id: imageId, time_us: 0 }] };
  const client = createPlaybackClient({ projectClient: {
    preparePlayback: async (...args) => { calls.push(["prepare", ...args]); return saved; },
    asset: async id => { calls.push(["asset", id]); return { id, metadata: { kind: "video" }, availability: "available" }; },
    checkAssetContent: async (...args) => calls.push(["content", ...args]),
    assetUrl: (id, options) => "/safe/" + id + (options.inline ? "?inline=true" : ""),
  } });
  assert.equal((await client.prepare(identity, manifest.recipe_hash, signal)).url, "/safe/" + cleanId + "?inline=true");
  assert.deepEqual(calls, [["prepare", jobId, assetId, 2, signal], ["asset", cleanId], ["content", cleanId, signal, "video"]]);
});

test("cold previews get the configured execution budget and saved previews use a media read", async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = createPlaybackClient({ projectClient: {
    limits: async () => { calls++; return { execution_timeout_seconds: 600 }; },
  } });
  assert.equal(await client.timeoutForPreview(manifest, controller.signal), 630000);
  assert.equal(await client.timeoutForPreview({ ...manifest, clean_asset_id: cleanId }, controller.signal), 30000);
  assert.equal(calls, 1);
  const older = createPlaybackClient({ projectClient: { limits: async () => { throw new Error("Unavailable"); } } });
  assert.equal(await older.timeoutForPreview(manifest, controller.signal), 1830000);
  controller.abort();
  await assert.rejects(older.timeoutForPreview(manifest, controller.signal), { name: "AbortError" });
});

test("missing/expired previews never fetch bytes or hide the separately checked exact output", async () => {
  for (const [availability, code] of [["missing", "asset_missing"], ["expired", "asset_expired"], ["expiring", "asset_expired"]]) {
    const client = createPlaybackClient({ projectClient: { asset: async id => ({ id, metadata: { kind: "video" }, availability }),
      checkAssetContent: () => { throw new Error("Must not read unavailable bytes"); } } });
    await assert.rejects(client.draft({ ...manifest, clean_asset_id: cleanId }), error => error.code === code);
  }
});

test("protected captions use their own checked draft URL and retain the matching clean video", async () => {
  const captionedId = "3".repeat(32), calls = [], signal = new AbortController().signal;
  const saved = { ...manifest, clean_asset_id: cleanId, captioned_asset_id: captionedId,
    captions: { duration_us: interval.end_us, groups: [{ timeline: interval, text: "The result", words: [] }] } };
  for (const changed of [{ captioned_asset_id: cleanId }, { captioned_asset_id: assetId },
    { captioned_asset_id: sourceId }, { captions: null }, { clean_asset_id: null }]) {
    assert.throws(() => validatePlayback({ ...saved, ...changed }, identity), /captioned preview/);
  }
  const client = createPlaybackClient({ projectClient: {
    preparePlayback: async () => saved,
    asset: async id => ({ id, metadata: { kind: "video" }, availability: "available" }),
    checkAssetContent: async (...args) => calls.push(args),
    assetUrl: id => "/safe/" + id,
  } });
  assert.deepEqual(await client.prepare(identity, saved.recipe_hash, signal),
    { manifest: saved, url: "/safe/" + cleanId, captionedUrl: "/safe/" + captionedId });
  assert.deepEqual(calls, [[cleanId, signal, "video"], [captionedId, signal, "video"]]);
});

test("thumbnail loading uses checked image MIME and only a safe asset URL", async () => {
  const calls = [], signal = new AbortController().signal;
  const client = createPlaybackClient({ projectClient: { asset: async id => ({ id, metadata: { kind: "image" }, availability: "available" }),
    checkAssetContent: async (...args) => calls.push(args), assetUrl: id => "/safe/" + id } });
  assert.equal(await client.thumbnail({ asset_id: imageId, time_us: 0 }, signal), "/safe/" + imageId);
  assert.deepEqual(calls, [[imageId, signal, "image"]]);
});

test("configured APIs distinguish read and prepare and retain schema/body/abort checks", async () => {
  const calls = [], signal = new AbortController().signal;
  const client = createProjectClient({ base: "https://media.example/api/v1", clientId: "p064-test", fetchImpl: async (url, options) => {
    calls.push([url, options]); return new Response(JSON.stringify(manifest));
  } });
  await client.playback(jobId, assetId, 2, signal);
  await client.preparePlayback(jobId, assetId, 2, signal);
  assert.equal(calls[0][0], `https://media.example/api/v1/jobs/${jobId}/outputs/${assetId}/playback?revision=2`);
  assert.equal(calls[0][1].method, "GET"); assert.equal(calls[0][1].signal, signal);
  assert.equal(calls[1][1].method, "POST"); assert.deepEqual(JSON.parse(calls[1][1].body), { schema_version: 1, revision: 2 });
  assert.throws(() => client.playback(jobId, "../source", 2), /identifier/);
  assert.throws(() => client.playback(jobId, assetId, 1.5), /revision/);
});
