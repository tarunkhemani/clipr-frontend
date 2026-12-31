import test from "node:test";
import assert from "node:assert/strict";
import { onReturn, retryDelay, worthRetrying } from "./connection.js";
import { createJobClient } from "./jobClient.js";
import { createReadClient } from "./readClient.js";

const jobId = "a".repeat(32);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async condition => {
  for (let count = 0; count < 200; count += 1) { if (condition()) return; await wait(2); }
  throw new Error("Status did not settle");
};
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
const job = (status = "processing", progress = 10) => ({ job_id: jobId, status, clips: [], progress, message: "Working" });
const memory = () => ({ getItem: () => null, setItem() {}, removeItem() {} });

test("waits grow to 30 seconds and refused requests are not repeated", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 50].map(retryDelay), [2000, 5000, 15000, 30000, 30000, 30000]);
  for (const status of [undefined, 500, 502, 503, 408, 429]) assert.equal(worthRetrying({ status }), true);
  for (const status of [400, 401, 403, 404, 409]) assert.equal(worthRetrying({ status }), false);
});

test("the page asks again by itself after an outage and picks up the running job", async t => {
  let statusCalls = 0;
  const waits = [], posts = [];
  const client = createJobClient(() => {}, { storage: memory(), intervalMs: 1,
    retryMs: failures => { waits.push(failures); return 1; },
    fetchImpl: async (url, options) => {
      if (options.method === "POST") { posts.push(url); return response(job()); }
      statusCalls += 1;
      if (statusCalls <= 3) return new Response("<html>bad gateway</html>", { status: 502 });
      return response(statusCalls === 4 ? job("processing", 40) : job("done", 100));
    } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  await until(() => client.getState().pollError);
  assert.equal(client.getState().pollIssue.retrying, true);
  assert.equal(client.getState().job.progress, 10);
  await until(() => client.getState().job.status === "done");
  assert.equal(client.getState().pollError, "");
  assert.deepEqual(waits, [1, 2, 3]);
  assert.equal(posts.length, 1);
});

test("a missing job is not asked for again, but a returning tab checks once", async t => {
  let statusCalls = 0;
  const client = createJobClient(() => {}, { storage: memory(), intervalMs: 1, retryMs: () => 1,
    fetchImpl: async (url, options) => {
      if (options.method === "POST") return response(job());
      statusCalls += 1;
      return response({ detail: "Job not found" }, 404);
    } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  await until(() => client.getState().pollError);
  await wait(20);
  assert.equal(statusCalls, 1);
  assert.equal(client.getState().pollIssue.retrying, false);
  client.reconnect();
  await until(() => statusCalls === 2);
  await wait(20);
  assert.equal(statusCalls, 2);
});

test("a returning tab checks a running job at once instead of waiting for its timer", async t => {
  let statusCalls = 0;
  const client = createJobClient(() => {}, { storage: memory(), intervalMs: 60_000,
    fetchImpl: async (url, options) => { if (options.method !== "POST") statusCalls += 1; return response(job()); } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  client.reconnect();
  client.reconnect();
  await until(() => statusCalls === 1);
  await wait(5);
  assert.equal(statusCalls, 1);
});

test("leaving the page stops the retries", async () => {
  let statusCalls = 0;
  const client = createJobClient(() => {}, { storage: memory(), intervalMs: 1, retryMs: () => 10,
    fetchImpl: async (url, options) => {
      if (options.method === "POST") return response(job());
      statusCalls += 1;
      throw new TypeError("offline");
    } });
  await client.submit("/fixture", { method: "POST" });
  await until(() => client.getState().pollError);
  client.dispose();
  const before = statusCalls;
  await wait(30);
  assert.equal(statusCalls, before);
});

test("a failed read keeps its message and last values until a retry succeeds", async t => {
  const seen = [], waits = [];
  let attempts = 0;
  const client = createReadClient(async () => {
    attempts += 1;
    if (attempts === 2 || attempts === 3) throw Object.assign(new Error("Offline"), { status: 502 });
    return attempts;
  }, state => seen.push(state), { retryMs: failures => { waits.push(failures); return 1; } });
  t.after(() => client.dispose());
  await client.refresh();
  await client.refresh();
  await until(() => client.getState().data === 4 && !client.getState().loading);
  assert.deepEqual(waits, [1, 2]);
  assert.equal(client.getState().error, "");
  const failed = seen.findIndex(state => state.error);
  const recovered = seen.findIndex((state, index) => index > failed && !state.error);
  assert.ok(seen.slice(failed, recovered).every(state => state.error === "Offline" && state.data === 1));
});

test("a refused read waits for the user", async t => {
  let attempts = 0;
  const client = createReadClient(async () => { attempts += 1; throw Object.assign(new Error("Log in"), { status: 401 }); },
    () => {}, { retryMs: () => 1 });
  t.after(() => client.dispose());
  await client.refresh();
  await wait(15);
  assert.equal(attempts, 1);
});

test("the network and a visible tab both count as coming back", () => {
  const target = new EventTarget();
  target.document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  let calls = 0;
  const stop = onReturn(() => { calls += 1; }, target);
  target.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 0);
  target.document.visibilityState = "visible";
  target.document.dispatchEvent(new Event("visibilitychange"));
  target.dispatchEvent(new Event("online"));
  assert.equal(calls, 2);
  stop();
  target.document.dispatchEvent(new Event("visibilitychange"));
  target.dispatchEvent(new Event("online"));
  assert.equal(calls, 2);
});
