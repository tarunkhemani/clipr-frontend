import test from "node:test";
import assert from "node:assert/strict";
import { createProjectClient } from "./projectClient.js";
import { createResultPlayerClient } from "./playerClient.js";

const jobId = "a".repeat(32), projectId = "b".repeat(32), assetId = "c".repeat(32), sourceId = "d".repeat(32);
const identity = { jobId, projectId, revision: 2, assetId };
const result = { id: jobId, project_id: projectId, revision: 2, state: "completed", artifact_ids: [assetId],
  stages: [{ name: "render", state: "completed", artifact_ids: [assetId] }] };
const asset = { id: assetId, availability: "available", metadata: { kind: "video" } };

test("preview checks a single byte with the configured API and closes the response body", async () => {
  let closed = false;
  const client = createProjectClient({ base: "https://media.example/v1", clientId: "file-check", fetchImpl: async (url, options) => {
    assert.equal(url, "https://media.example/v1/assets/" + assetId + "/content?inline=true");
    assert.equal(new Headers(options.headers).get("range"), "bytes=0-0");
    return new Response(new ReadableStream({ cancel() { closed = true; } }), { status: 206, headers: { "Content-Type": "video/mp4" } });
  } });
  await client.checkAssetContent(assetId);
  assert.equal(closed, true);
  await assert.rejects(client.checkAssetContent("../source"), /identifier/);
});

test("content checks expose distinct missing, expired and changed files before any preview or download", async () => {
  for (const [status, code] of [[404, "asset_missing"], [410, "asset_expired"], [409, "asset_changed"]]) {
    const api = createProjectClient({ clientId: "media-recovery", fetchImpl: async () => new Response(JSON.stringify({
      schema_version: 1, error: { code, stage: "storage", message: "The stored output is unavailable.", retryable: false, trace_id: "file-check" },
    }), { status }) });
    const player = createResultPlayerClient({ projectClient: {
      job: async () => result, asset: async () => asset, checkAssetContent: api.checkAssetContent,
      assetUrl: () => { throw new Error("Unavailable files must not expose download links"); },
    } });
    await assert.rejects(player.load(identity), error => error.status === status && error.code === code);
  }
});

test("a source or another job's asset cannot enter playback through an explicit clip ID", async () => {
  const player = createResultPlayerClient({ projectClient: {
    job: async () => result,
    asset: () => { throw new Error("Must not inspect an unrelated asset"); },
  } });
  await assert.rejects(player.load({ ...identity, assetId: sourceId }), /not a validated output/);
});

test("an HTML media response and offline check remain recoverable without guessing a video URL", async () => {
  const html = createProjectClient({ clientId: "html", fetchImpl: async () =>
    new Response("<html>proxy error</html>", { headers: { "Content-Type": "text/html" } }) });
  await assert.rejects(html.checkAssetContent(assetId), /not a playable video response/);
  const offline = createProjectClient({ clientId: "offline", fetchImpl: async () => { throw new TypeError("Offline"); } });
  await assert.rejects(offline.checkAssetContent(assetId), /connection and retry the file check/);
});
