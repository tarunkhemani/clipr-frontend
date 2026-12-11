import test from "node:test";
import assert from "node:assert/strict";
import { createReadClient } from "./readClient.js";
import { creationAvailable, capabilityMessage } from "./api/capabilities.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test("loading retries do not overlap and a failed refresh keeps the confirmed choices", async t => {
  let fail = false, requests = 0;
  const held = deferred();
  const client = createReadClient(async () => {
    requests += 1;
    if (requests === 1) return held.promise;
    if (fail) throw new Error("Voices unavailable");
    return ["new voice"];
  }, () => {});
  t.after(() => client.dispose());
  const first = client.refresh();
  await client.refresh();
  assert.equal(requests, 1);
  held.resolve(["saved voice"]);
  await first;
  fail = true;
  await client.refresh();
  assert.deepEqual(client.getState().data, ["saved voice"]);
  assert.equal(client.getState().error, "Voices unavailable");
  fail = false;
  await client.refresh();
  assert.deepEqual(client.getState().data, ["new voice"]);
  assert.equal(client.getState().error, "");
});

test("StrictMode remounts ignore an earlier uncooperative load", async t => {
  const old = deferred();
  let calls = 0, firstSignal;
  const client = createReadClient(async signal => {
    if (++calls === 1) { firstSignal = signal; return old.promise; }
    return ["current"];
  }, () => {});
  t.after(() => client.dispose());
  const pending = client.refresh();
  await wait(0);
  client.dispose();
  assert.equal(firstSignal.aborted, true);
  client.activate();
  await wait(5);
  old.resolve(["stale"]);
  await pending;
  assert.deepEqual(client.getState().data, ["current"]);
});

test("a read deadline remains visible when the transport ignores abort", async t => {
  const held = deferred();
  let signal;
  const client = createReadClient(forwarded => { signal = forwarded; return held.promise; }, () => {},
    { timeoutMs: 10, timeoutMessage: "Voice loading timed out. Retry." });
  t.after(() => client.dispose());
  await client.refresh();
  assert.equal(signal.aborted, true);
  assert.equal(client.getState().loading, false);
  assert.match(client.getState().error, /timed out/);
  held.resolve(["late"]);
  await wait(0);
  assert.equal(client.getState().data, null);
});

test("reconnecting retries only a failed read", async t => {
  let attempts = 0;
  const client = createReadClient(async () => {
    if (++attempts === 1) throw new Error("Offline");
    return { available: true };
  }, () => {});
  t.after(() => client.dispose());
  await client.refresh();
  client.reconnect();
  await wait(5);
  assert.equal(client.getState().error, "");
  assert.deepEqual(client.getState().data, { available: true });
  client.reconnect();
  await wait(5);
  assert.equal(attempts, 2);
});

test("capability checks allow queued work and keep live verification separate from availability", () => {
  const ready = { projects: true, project_drafts: true, durable_jobs: true, export_render: true,
    asset_upload: true, url_import: true, worker_required: true, worker_running: false,
    narration_live_verified: false, transcription_live_verified: false };
  for (const kind of ["clips", "template", "story"]) assert.equal(creationAvailable(ready, kind), true);
  assert.match(capabilityMessage(ready, "story"), /queue a video/);
  assert.equal(capabilityMessage({ ...ready, worker_running: true }, "story"), "");
  for (const status of ["done", "partial", "cancelled", "error"]) assert.equal(capabilityMessage(ready, "story", { status }), "");
  assert.equal(creationAvailable(null, "story"), false);
  assert.equal(creationAvailable({ ...ready, projects: false }, "story"), false);
  assert.equal(creationAvailable({ ...ready, asset_upload: false }, "template"), false);
  assert.equal(creationAvailable({ ...ready, url_import: false }, "clips"), false);
  assert.equal(creationAvailable({ ...ready, url_import: false }, "clips", true), true);
  assert.match(capabilityMessage({ ...ready, url_import: false }, "clips"), /Choose a video file/);
  assert.match(capabilityMessage({ ...ready, durable_jobs: false }, "story"), /saved input is kept/);
});
