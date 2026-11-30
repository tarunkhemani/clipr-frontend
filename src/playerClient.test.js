import test from "node:test";
import assert from "node:assert/strict";
import { createResultPlayerClient } from "./playerClient.js";
import { createProjectClient } from "./projectClient.js";

const jobId = "a".repeat(32), projectId = "b".repeat(32), assetId = "c".repeat(32), sourceId = "d".repeat(32);
const identity = { jobId, projectId, revision: 2 };
const result = { id: jobId, project_id: projectId, revision: 2, state: "completed",
  artifact_ids: [sourceId, assetId], stages: [{ name: "import", state: "completed", artifact_ids: [sourceId] },
    { name: "render", state: "completed", artifact_ids: [assetId] }] };
const asset = { id: assetId, availability: "available", metadata: { kind: "video" } };

test("result playback chooses the captured render output and ignores original/narration artifacts and newer project revisions", async () => {
  const calls = [], signal = new AbortController().signal;
  const player = createResultPlayerClient({ projectClient: {
    job: async (id, forwarded) => { calls.push(["job", id]); assert.equal(forwarded, signal); return result; },
    asset: async (id, forwarded) => { calls.push(["asset", id]); assert.equal(forwarded, signal); return asset; },
    checkAssetContent: async (id, forwarded) => { calls.push(["content", id]); assert.equal(forwarded, signal); },
    assetUrl: (id, options) => "/api/v1/assets/" + id + "/content" + (options?.inline ? "?inline=true" : ""),
    revision: () => { throw new Error("Must not resolve the current project revision"); },
  } });
  assert.deepEqual(await player.load(identity, signal), { assetId, projectId, revision: 2,
    url: "/api/v1/assets/" + assetId + "/content?inline=true", downloadUrl: "/api/v1/assets/" + assetId + "/content" });
  assert.deepEqual(calls, [["job", jobId], ["asset", assetId], ["content", assetId]]);
});

test("clip playback selects its own validated partial output without guessing from result ordering", async () => {
  const player = createResultPlayerClient({ projectClient: {
    job: async () => ({ ...result, state: "partial", stages: [
      { name: "render", state: "failed", artifact_ids: [assetId, sourceId] },
    ] }),
    asset: async id => { assert.equal(id, assetId); return asset; },
    checkAssetContent: async () => {},
    assetUrl: id => `/api/v1/assets/${id}/content`,
  } });
  assert.equal((await player.load({ ...identity, assetId })).assetId, assetId);
});

test("playback refuses mismatched job/revision identities, incomplete renders, and ambiguous output lists", async () => {
  for (const invalid of [
    { ...result, revision: 3 }, { ...result, project_id: sourceId }, { ...result, id: sourceId },
    { ...result, state: "failed" }, { ...result, stages: [] },
    { ...result, stages: [{ name: "render", state: "running", artifact_ids: [assetId] }] },
    { ...result, stages: [{ name: "render", state: "completed", artifact_ids: [sourceId, assetId] }] },
  ]) {
    const player = createResultPlayerClient({ projectClient: {
      job: async () => invalid,
      asset: () => { throw new Error("An invalid job must not read output bytes"); },
    } });
    await assert.rejects(player.load(identity), /different job or revision|no single completed video/);
  }
});

test("expired and missing previews preserve distinct recovery information; nonvideo assets never enter the player", async () => {
  for (const [availability, code] of [["missing", "asset_missing"], ["expiring", "asset_expired"], ["expired", "asset_expired"]]) {
    const player = createResultPlayerClient({ projectClient: { job: async () => result,
      asset: async () => ({ ...asset, availability }), checkAssetContent: () => { throw new Error("Unavailable files must not read bytes"); } } });
    await assert.rejects(player.load({ ...identity, assetId }), error => error.code === code);
  }
  for (const invalid of [{ ...asset, id: sourceId }, { ...asset, metadata: { kind: "audio" } }]) {
    const player = createResultPlayerClient({ projectClient: { job: async () => result, asset: async () => invalid } });
    await assert.rejects(player.load({ ...identity, assetId }), /different preview asset|not a video/);
  }
});

test("player retains checked contracts and structured API failures without accepting path fragments", async () => {
  const player = createResultPlayerClient({ projectClient: createProjectClient({
    clientId: "player-test", fetchImpl: async () => new Response(JSON.stringify({
      error: { code: "asset_expired", stage: "storage", message: "File expired. Reimport this media.", retryable: false, trace_id: "preview" },
    }), { status: 410 }),
  }) });
  await assert.rejects(player.load({ ...identity, assetId }), error => error.status === 410 && error.code === "asset_expired");
  await assert.rejects(player.load({ ...identity, assetId: "../source" }), /identifier/);
  await assert.rejects(player.load({ ...identity, revision: 1.5, assetId }), /valid revision/);
});
