import test from "node:test";
import assert from "node:assert/strict";
import { legacyUrl, resolveApiConfig } from "./api/config.js";
import { loadVoices } from "./api/voices.js";
import { createProjectClient } from "./projectClient.js";

test("API configuration supports the local gateway, a direct origin, and an independent project endpoint", () => {
  assert.deepEqual(resolveApiConfig(), { legacy: "/api", project: "/api/v1" });
  assert.deepEqual(resolveApiConfig({ VITE_API_BASE_URL: " http://127.0.0.1:8001/// " }), {
    legacy: "http://127.0.0.1:8001", project: "http://127.0.0.1:8001/api/v1",
  });
  assert.deepEqual(resolveApiConfig({ VITE_API_BASE_URL: "https://clipr.example/api/" }), {
    legacy: "https://clipr.example/api", project: "https://clipr.example/api/v1",
  });
  assert.deepEqual(resolveApiConfig({ VITE_API_BASE_URL: "/", VITE_PROJECT_API_BASE_URL: "https://media.example/v1/" }), {
    legacy: "", project: "https://media.example/v1",
  });
  assert.equal(legacyUrl("/download/short/saved"), "/api/download/short/saved");
  for (const path of ["https://example.com/file", "//example.com/file", "download/file", "/download\\file", undefined]) {
    assert.throws(() => legacyUrl(path), /API path/);
  }
});

test("configured media links distinguish inline playback from attachment download and validate IDs", () => {
  const client = createProjectClient({ base: "https://media.example/api/v1", clientId: "config-test" });
  const assetId = "a".repeat(32);
  assert.equal(client.assetUrl(assetId), `https://media.example/api/v1/assets/${assetId}/content`);
  assert.equal(client.assetUrl(assetId, { inline: true }), `https://media.example/api/v1/assets/${assetId}/content?inline=true`);
  assert.equal(client.exportUrl(assetId, { inline: true }), `https://media.example/api/v1/exports/${assetId}/content?inline=true`);
  const jobId = "b".repeat(32);
  assert.equal(client.assetUrl(assetId, { inline: true, jobId }), client.assetUrl(assetId) + "?inline=true&job_id=" + jobId);
  assert.equal(client.assetUrl(assetId, { jobId }), client.assetUrl(assetId) + "?job_id=" + jobId);
  assert.throws(() => client.assetUrl(assetId, { jobId: "../job" }), /identifier/);
  assert.throws(() => client.assetUrl("../source", { inline: true }), /identifier/);
});

test("shared voice loading validates options and forwards abort rather than offering malformed data", async () => {
  const signal = new AbortController().signal;
  const voices = [{ key: "christopher", label: "Christopher" }, { key: "aria", label: "Aria" }];
  assert.deepEqual(await loadVoices(signal, async (url, options) => {
    assert.equal(url, "/api/voices");
    assert.equal(options.signal, signal);
    return new Response(JSON.stringify(voices));
  }), voices);
  for (const invalid of [[], {}, [null], [{ key: "x" }], [voices[0], voices[0]]]) {
    await assert.rejects(loadVoices(signal, async () => new Response(JSON.stringify(invalid))), /voice list/);
  }
  await assert.rejects(loadVoices(signal, async () => { throw new DOMException("Aborted", "AbortError"); }),
    error => error.name === "AbortError");
});
