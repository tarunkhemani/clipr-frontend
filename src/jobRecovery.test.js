import test from "node:test";
import assert from "node:assert/strict";
import { createJobClient } from "./jobClient.js";

const jobId = "a".repeat(32), projectId = "b".repeat(32), oldAttempt = "c".repeat(32), nextAttempt = "d".repeat(32);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async condition => {
  for (let count = 0; count < 100; count += 1) { if (condition()) return; await wait(2); }
  throw new Error("Status did not settle");
};
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
const job = (status = "done", overrides = {}) => ({ job_id: jobId, status, clips: [], progress: 100,
  message: "Saved result", ...overrides });
const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test("an acknowledged project job remains recoverable after status 404 and cannot be submitted again", async t => {
  let saved, creations = 0, missing = true;
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", storage: memory(),
    projectClient: { createCreation: async (id, body) => {
      creations += 1;
      return saved = { schema_version: 1, id: jobId, project_id: projectId, revision: 3, kind: "script_video",
        client_id: "browser", idempotency_key: body.idempotency_key, input_hash: "e".repeat(64), state: "queued",
        created_at: "2026-11-22T07:00:00Z", updated_at: "2026-11-22T07:00:00Z" };
    } },
    fetchImpl: async () => missing ? response({ detail: "Job not found" }, 404) : response(job("done", {
      project_id: projectId, revision: saved.revision, client_id: saved.client_id, idempotency_key: saved.idempotency_key,
    })),
  });
  t.after(() => client.dispose());
  await client.submitProject(2);
  assert.equal(client.getState().canRecover, true);
  await client.submitProject(2);
  assert.equal(creations, 1);
  missing = false;
  await client.recoverSubmission();
  assert.equal(client.getState().job.job_id, jobId);
  assert.equal(client.getState().canRecover, false);
  assert.equal(creations, 1);
});

test("an unconfirmed retry is blocked until a read recovers the exact saved job", async t => {
  let recover = false, retryRequests = 0;
  const client = createJobClient(() => {}, { storage: memory(), fetchImpl: async url => {
    if (url.endsWith("/fixture")) return response(job("error", { can_retry: true, retry_attempt_id: oldAttempt }));
    if (url.includes("/retry/")) { retryRequests += 1; throw new TypeError("Lost retry reply"); }
    if (!recover) throw new TypeError("Still offline");
    return response(job("error", { can_retry: true, retry_attempt_id: nextAttempt }));
  } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  await client.retry();
  assert.equal(client.getState().retryUnconfirmed, true);
  await client.retry();
  assert.equal(retryRequests, 1);
  recover = true;
  client.retryPoll();
  await until(() => client.getState().retryUnconfirmed === false);
  assert.equal(client.getState().retryError, "");
  assert.equal(client.getState().job.retry_attempt_id, nextAttempt);
  assert.equal(retryRequests, 1);
});

test("retrying partial clips sends the failed render attempt and keeps the saved job identity", async t => {
  const clip = { clip_number: 1, asset_id: projectId };
  const partial = job("partial", { can_retry: true, retry_attempt_id: oldAttempt, clips: [clip] });
  const retryRequests = [];
  const client = createJobClient(() => {}, { storage: memory(), fetchImpl: async (url, options) => {
    if (url.includes("/retry/")) {
      retryRequests.push(JSON.parse(options.body));
      return response(job("done", { clips: [clip, { clip_number: 2, asset_id: nextAttempt }] }));
    }
    return response(partial);
  } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  await client.retry();
  assert.deepEqual(retryRequests, [{ schema_version: 1, expected_attempt_id: oldAttempt }]);
  assert.equal(client.getState().job.job_id, jobId);
  assert.deepEqual(client.getState().job.clips[0], clip);
  assert.equal(client.getState().job.clips.length, 2);
});

test("terminal result refresh and online recovery only check status and preserve the last result on 404", async t => {
  const calls = [];
  let missing = true;
  const client = createJobClient(() => {}, { storage: memory(), fetchImpl: async (url, options) => {
    calls.push({ url, method: options.method || "GET" });
    if (url.endsWith("/fixture")) return response(job());
    if (missing) return response({ detail: "Job not found" }, 404);
    return response(job());
  } });
  t.after(() => client.dispose());
  await client.submit("/fixture", { method: "POST" });
  const confirmedAt = client.getState().lastCheckedAt;
  client.retryPoll();
  await until(() => client.getState().pollError);
  assert.equal(client.getState().job.status, "done");
  assert.equal(client.getState().pollIssue.status, 404);
  assert.equal(client.getState().lastCheckedAt, confirmedAt);
  missing = false;
  client.reconnect();
  await until(() => !client.getState().pollError);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
  assert.equal(calls.filter(call => call.url.includes("/status/")).length, 2);
});
