import test from "node:test";
import assert from "node:assert/strict";
import { createJobDetailsClient } from "./jobDetailsClient.js";
import { stageStatus, processingTitle, retryLabel, usageSummary } from "./jobPresentation.js";

const jobId = "a".repeat(32), projectId = "b".repeat(32), assetId = "c".repeat(32);
const saved = (overrides = {}) => ({ schema_version: 1, id: jobId, project_id: projectId, revision: 2,
  kind: "script_video", client_id: "local-browser", idempotency_key: "saved-result", input_hash: "d".repeat(64),
  state: "running", stages: [{ name: "narration", input_hash: "e".repeat(64), state: "completed", artifact_ids: [],
    attempts: [] }, { name: "render", input_hash: "f".repeat(64), state: "running", artifact_ids: [], attempts: [] }],
  created_at: "2026-11-22T07:00:00Z", updated_at: "2026-11-22T07:01:00Z", ...overrides });
const status = record => ({ job_id: record.id, project_id: record.project_id, revision: record.revision,
  client_id: record.client_id, idempotency_key: record.idempotency_key, status: "processing", clips: [] });
const event = (id, overrides = {}) => ({ schema_version: 1, id, job_id: jobId, kind: "completed",
  stage: "narration", created_at: "2026-11-22T07:01:00Z", message: "Narration saved.", ...overrides });
const usage = (overrides = {}) => ({ schema_version: 1, job_id: jobId, currency: "USD", calls: [],
  known_cost_microunits: 0, held_cost_microunits: 0, cost_complete: false, ...overrides });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async condition => {
  for (let count = 0; count < 200; count += 1) { if (condition()) return; await wait(2); }
  throw new Error("Details did not settle");
};
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
function setup(t, api = {}, options = {}) {
  const client = createJobDetailsClient(() => {}, { projectClient: {
    job: async () => saved(), jobEvents: async () => [], jobUsage: async () => usage(),
    createCreation: () => { throw new Error("Detail recovery must never submit work"); },
    retryJob: () => { throw new Error("Detail recovery must never retry work"); },
    ...api,
  }, ...options });
  t.after(() => client.dispose());
  return client;
}

test("confirmed steps, ordered events and provider usage load for the selected revision", async t => {
  const signalSet = new Set();
  const client = setup(t, {
    job: async (id, signal) => { assert.equal(id, jobId); signalSet.add(signal); return saved(); },
    jobEvents: async (id, after, signal) => { assert.equal(id, jobId); assert.equal(after, 0); signalSet.add(signal); return [event(7), event(19)]; },
    jobUsage: async (id, signal) => { assert.equal(id, jobId); signalSet.add(signal); return usage({ known_cost_microunits: 15 }); },
  });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  assert.equal(client.getState().record.revision, 2);
  assert.deepEqual(client.getState().events.map(item => item.id), [7, 19]);
  assert.equal(client.getState().usage.known_cost_microunits, 15);
  assert.equal(signalSet.size, 1);
});

test("event recovery reads every page and then resumes after the last confirmed event", async t => {
  let available = 101;
  const cursors = [];
  const client = setup(t, { jobEvents: async (id, after) => {
    cursors.push(after);
    return Array.from({ length: available }, (_, index) => event(index + 1)).filter(item => item.id > after).slice(0, 100);
  } });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  assert.equal(client.getState().events.length, 101);
  assert.equal(client.getState().moreEvents, false);
  available = 102;
  await client.refresh();
  assert.deepEqual(cursors, [0, 100, 101]);
  assert.equal(new Set(client.getState().events.map(item => item.id)).size, 102);
});

test("large event histories expose their remaining pages without discarding earlier events", async t => {
  const client = setup(t, { jobEvents: async (id, after) =>
    Array.from({ length: 101 }, (_, index) => event(index + 1)).filter(item => item.id > after).slice(0, 100),
  }, { maxEventPages: 1 });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  assert.equal(client.getState().events.length, 100);
  assert.equal(client.getState().moreEvents, true);
  await client.refresh();
  assert.equal(client.getState().events.length, 101);
  assert.equal(client.getState().moreEvents, false);
});

test("a failed event page keeps its saved cursor, steps and usage and can reconnect", async t => {
  let failing = false;
  const client = setup(t, { jobEvents: async (id, after) => {
    if (failing) throw new Error("History connection interrupted");
    return after ? [event(after + 1)] : [event(1)];
  } });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  failing = true;
  await client.refresh();
  assert.equal(client.getState().events.length, 1);
  assert.match(client.getState().eventsError, /connection/);
  assert.ok(client.getState().record);
  assert.ok(client.getState().usage);
  failing = false;
  client.reconnect();
  await until(() => !client.getState().loading);
  assert.deepEqual(client.getState().events.map(item => item.id), [1, 2]);
  assert.equal(client.getState().eventsError, "");
});

test("bad identities and event order cannot overwrite confirmed details", async t => {
  let invalid = false;
  const client = setup(t, {
    job: async () => saved(invalid ? { revision: 3 } : {}),
    jobEvents: async (id, after) => invalid ? [event(after)] : [event(1)],
    jobUsage: async () => usage(invalid ? { job_id: assetId } : {}),
  });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  invalid = true;
  await client.refresh();
  assert.equal(client.getState().record.revision, 2);
  assert.equal(client.getState().usage.job_id, jobId);
  assert.deepEqual(client.getState().events.map(item => item.id), [1]);
  assert.match(client.getState().recordError, /different/);
  assert.match(client.getState().eventsError, /order/);
  assert.match(client.getState().usageError, /different/);
});

test("an earlier step snapshot cannot regress a confirmed stage", async t => {
  let older = false;
  const client = setup(t, { job: async () => saved(older ? { updated_at: "2026-11-22T07:00:30Z" } : {}) });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  older = true;
  await client.refresh();
  assert.equal(client.getState().record.updated_at, "2026-11-22T07:01:00Z");
  assert.match(client.getState().recordError, /older/);
});

test("navigation aborts every detail read and ignores a late response from another result", async t => {
  const held = deferred(), signals = [];
  const next = saved({ id: assetId, project_id: "1".repeat(32), revision: 4 });
  const client = setup(t, {
    job: async (id, signal) => { signals.push(signal); return id === jobId ? held.promise : next; },
    jobEvents: async (id, after, signal) => { signals.push(signal); return id === jobId ? held.promise.then(() => [event(1)]) : []; },
    jobUsage: async (id, signal) => { signals.push(signal); return id === jobId ? held.promise.then(() => usage()) : usage({ job_id: next.id }); },
  });
  client.observe(status(saved()));
  await until(() => signals.length === 3);
  client.observe(status(next));
  assert.equal(signals.slice(0, 3).every(signal => signal.aborted), true);
  await until(() => !client.getState().loading);
  held.resolve(saved());
  await wait(5);
  assert.equal(client.getState().record.id, next.id);
  assert.equal(client.getState().record.revision, 4);
  assert.equal(client.getState().usage.job_id, next.id);
  assert.deepEqual(client.getState().events, []);
});

test("status updates coalesce during a slow read instead of overlapping it", async t => {
  const held = deferred();
  let calls = 0, running = 0, peak = 0;
  const client = setup(t, { job: async () => {
    calls += 1; running += 1; peak = Math.max(peak, running);
    const result = calls === 1 ? await held.promise : saved();
    running -= 1;
    return result;
  } });
  client.observe(status(saved()));
  await until(() => calls === 1);
  client.observe(status(saved()));
  client.observe(status(saved()));
  held.resolve(saved());
  await until(() => calls === 2 && !client.getState().loading);
  assert.equal(peak, 1);
  assert.equal(calls, 2);
});

test("a stuck history request does not hide confirmed steps or usage and late events stay fenced", async t => {
  const held = deferred();
  let fail = true;
  const client = setup(t, { jobEvents: async () => fail ? held.promise : [event(2)] }, { timeoutMs: 15 });
  client.observe(status(saved()));
  await until(() => !client.getState().loading);
  assert.ok(client.getState().record);
  assert.ok(client.getState().usage);
  assert.equal(client.getState().recordError, "");
  assert.equal(client.getState().usageError, "");
  assert.match(client.getState().eventsError, /timed out/);
  fail = false;
  await client.refresh();
  held.resolve([event(1)]);
  await wait(5);
  assert.deepEqual(client.getState().events.map(item => item.id), [2]);
  assert.equal(client.getState().eventsError, "");
});

test("partial, waiting, stopping and incomplete price states stay explicit", () => {
  const render = { state: "failed", artifact_ids: [assetId] };
  assert.equal(stageStatus(render, { state: "partial" }).label, "Partial result");
  const oldRender = { ...render, name: "render" };
  const limited = { state: "partial", kind: "clip_extraction", errors: [{ stage: "model" }] };
  const output = { clips: [{ asset_id: assetId }], failures: [] };
  assert.equal(stageStatus(oldRender, limited, output).label, "Clips saved");
  assert.equal(stageStatus(oldRender, limited, { ...output, failures: [{ clip_number: 2 }] }).label, "Partial result");
  assert.equal(stageStatus({ state: "completed" }, {}).label, "Complete · saved");
  assert.equal(processingTitle({ status: "pending" }), "QUEUED");
  assert.equal(processingTitle({ status: "processing", waiting_for: "render" }), "WAITING FOR CAPACITY");
  assert.equal(processingTitle({ status: "pending", waiting_for: "storage" }), "WAITING FOR SPACE");
  assert.equal(processingTitle({ retry_at: "2026-11-22T07:01:00Z" }), "RETRY SCHEDULED");
  assert.equal(processingTitle({ retry_at: "2026-11-22T07:01:00Z", chatgpt_wait: "check" }), "WAITING FOR CHATGPT");
  assert.equal(processingTitle({ retry_at: "2026-11-22T07:01:00Z", groq_wait: "reset" }), "WAITING FOR GROQ");
  assert.deepEqual([{ groq_wait: "reset" }, { groq_wait: "check" }].map(retryLabel), ["Continues", "Asks again"]);
  assert.deepEqual([{}, { chatgpt_wait: "reset" }, { chatgpt_wait: "check" }].map(retryLabel), ["Retry scheduled for", "Continues", "Asks again"]);
  const waiting = code => stageStatus({ name: "selection", state: "waiting_retry", artifact_ids: [], attempts: [{ error: { code } }] }, {}).label;
  assert.deepEqual(["provider_usage_limit", "transcription_limit", "provider_connection"].map(waiting), ["Waiting for ChatGPT", "Waiting for Groq", "Retry scheduled"]);
  assert.equal(processingTitle({ cancel_requested_at: "2026-11-22T07:01:00Z" }), "STOPPING");
  const summary = usageSummary(usage({ held_cost_microunits: 100, calls: [{ outcome: "unknown" }, { outcome: "pending" }] }));
  assert.equal(summary.complete, false);
  assert.equal(summary.unknown, 1);
  assert.equal(summary.pending, 1);
  assert.match(summary.reserved, /0[.,]0001/);
});
