import test from "node:test";
import assert from "node:assert/strict";
import { createJobClient, countWords, requestJson } from "./jobClient.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const job = (status = "pending") => ({ job_id: "test", status, clips: [], progress: 10, message: "Working" });
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function setup(fetchImpl) {
  let state;
  const client = createJobClient(value => { state = value; }, { fetchImpl, intervalMs: 5, timeoutMs: 500 });
  return { client, get state() { return state; } };
}

test("failed-step retries identify an attempt and reject duplicate in-flight actions", async () => {
  const held = deferred(), calls = [];
  const view = setup(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/fixture")) return response({ ...job("error"), can_retry: true, retry_attempt_id: "a".repeat(32) });
    if (url.includes("/retry/")) return held.promise;
    return response(job("done"));
  });
  await view.client.submit("/fixture", { method: "POST" });
  const first = view.client.retry();
  await view.client.retry();
  assert.equal(view.state.retrying, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].options.body), { schema_version: 1, expected_attempt_id: "a".repeat(32) });
  held.resolve(response(job("pending"), 202));
  await first;
  await wait(20);
  assert.equal(view.state.job.status, "done");
  assert.equal(view.state.retrying, false);
  view.client.dispose();
});

test("a lost retry response checks status and never repeats a later failed attempt", async () => {
  const calls = [];
  const view = setup(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/fixture")) return response({ ...job("error"), can_retry: true, retry_attempt_id: "a".repeat(32) });
    if (url.includes("/retry/")) throw new TypeError("response lost");
    return response({ ...job("error"), can_retry: true, retry_attempt_id: "b".repeat(32) });
  });
  await view.client.submit("/fixture", { method: "POST" });
  await view.client.retry();
  assert.equal(calls.filter(call => call.url.includes("/retry/")).length, 1);
  assert.equal(view.state.job.retry_attempt_id, "b".repeat(32));
  assert.equal(view.state.retryError, "");
  view.client.dispose();
});

test("late retry responses cannot replace reset inputs", async () => {
  const held = deferred();
  const view = setup(async url => url.includes("/retry/") ? held.promise : response({ ...job("error"), can_retry: true, retry_attempt_id: "a".repeat(32) }));
  await view.client.submit("/fixture", { method: "POST" });
  const pending = view.client.retry();
  view.client.reset();
  held.resolve(response(job("pending"), 202));
  await pending;
  assert.equal(view.state.job, null);
  assert.equal(view.state.retrying, false);
  view.client.dispose();
});

test("permanent or cancelled jobs do not offer a failed-step retry", async () => {
  for (const status of ["error", "cancelled"]) {
    let calls = 0;
    const view = setup(async () => { calls++; return response({ ...job(status), can_retry: false }); });
    await view.client.submit("/fixture", { method: "POST" });
    await view.client.retry();
    assert.equal(calls, 1);
    view.client.dispose();
  }
});

test("creation forms display bounded-import error messages", async () => {
  await assert.rejects(requestJson("/create-short", {}, async () => response({
    schema_version: 1, error: { code: "import_too_large", message: "Import exceeds the configured byte limit." },
  }, 413)), /Import exceeds the configured byte limit/);
});

test("background uploads have a bounded deadline separate from short API requests", async () => {
  let state;
  const client = createJobClient(value => { state = value; }, { timeoutMs: 5, uploadTimeoutMs: 200,
    fetchImpl: async (url, { signal }) => {
      await wait(25);
      assert.equal(signal.aborted, false);
      return response(job("done"));
    },
  });
  await client.submit("/create-short", { body: new FormData() });
  assert.equal(state.job.status, "done");
  assert.equal(state.submitting, false);
  client.dispose();
});

test("duplicate submission is blocked before the first response", async () => {
  const pending = deferred();
  let count = 0;
  const view = setup(() => { count++; return pending.promise; });
  const first = view.client.submit("/process", { method: "POST" });
  assert.equal(view.state.submitting, true);
  await view.client.submit("/process", { method: "POST" });
  assert.equal(count, 1);
  pending.resolve(response(job("done")));
  await first;
  assert.equal(view.state.submitting, false);
  view.client.dispose();
});

test("a 404 poll keeps the job visible and can be retried without resubmitting", async () => {
  let calls = 0;
  const view = setup(async () => ++calls === 1 ? response(job()) : calls === 2 ? response({ detail: "Job not found" }, 404) : response(job("done")));
  await view.client.submit("/process", {});
  await wait(30);
  assert.equal(view.state.job.status, "pending");
  assert.equal(view.state.pollError, "Job not found");
  view.client.retryPoll();
  await wait(20);
  assert.equal(view.state.job.status, "done");
  assert.equal(view.state.pollError, "");
  assert.equal(calls, 3);
  view.client.dispose();
});

test("polls never overlap, including repeated status-check clicks", async () => {
  const pending = deferred();
  let calls = 0;
  const view = setup(async () => ++calls === 1 ? response(job()) : pending.promise);
  await view.client.submit("/process", {});
  await wait(30);
  view.client.retryPoll(); view.client.retryPoll();
  await wait(20);
  assert.equal(calls, 2);
  pending.resolve(response(job("partial")));
  await wait(20);
  assert.equal(view.state.job.status, "partial");
  assert.equal(calls, 2);
  view.client.dispose();
});

test("reset aborts polling and rejects a stale response even if fetch ignores abort", async () => {
  const pending = deferred();
  let signal, calls = 0;
  const view = setup(async (url, options) => {
    if (++calls === 1) return response(job());
    signal = options.signal;
    return pending.promise;
  });
  await view.client.submit("/process", {});
  await wait(20);
  view.client.reset();
  assert.equal(signal.aborted, true);
  pending.resolve(response(job("done")));
  await wait(20);
  assert.equal(view.state.job, null);
  assert.equal(view.state.pollError, "");
  view.client.dispose();
});

test("unmount ignores a late submission response", async () => {
  const pending = deferred();
  const view = setup(() => pending.promise);
  const request = view.client.submit("/process", {});
  const before = view.state;
  view.client.dispose();
  pending.resolve(response(job()));
  await request;
  assert.equal(view.state, before);
});

test("429, server HTML, invalid JSON and network failures remain visible", async () => {
  for (const [fetchImpl, expected] of [
    [async () => response({ detail: "Daily limit reached" }, 429), /Daily limit/],
    [async () => ({ ok: false, status: 502, json: async () => { throw Error(); } }), /HTTP 502/],
    [async () => response({ detail: { message: "Invalid video" } }, 400), /Invalid video/],
    [async () => response({ status: "pending" }), /invalid job/],
    [async () => { throw TypeError("fetch failed"); }, /Cannot reach Clipr/],
  ]) {
    const view = setup(fetchImpl);
    await view.client.submit("/process", {});
    assert.match(view.state.error, expected);
    assert.equal(view.state.submitting, false);
    view.client.dispose();
  }
});

test("timed-out requests show an actionable error", async () => {
  let state;
  const client = createJobClient(value => { state = value; }, { timeoutMs: 10, fetchImpl: (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }) });
  await client.submit("/process", {});
  assert.match(state.error, /timed out/);
  assert.equal(state.submitting, false);
  client.dispose();
});

test("word counts match server whitespace splitting", () => {
  assert.equal(countWords("  one\n\ntwo\tthree  "), 3);
  assert.equal(countWords(" \n\t "), 0);
  assert.equal(countWords(Array(20).fill("word").join("\n")), 20);
});

test("invalid JSON never becomes job state", async () => {
  await assert.rejects(() => requestJson("/status/test", {}, async () => response(null)), /invalid response/);
});

const memoryStorage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test("accepted but lost submission recovers once without repeating the upload", async () => {
  const storage = memoryStorage(), calls = [];
  let state, key, clientId;
  const client = createJobClient(value => { state = value; }, { storage, scope: "/create-short",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (options.method === "POST") {
        key = options.headers["idempotency-key"]; clientId = options.headers["x-clipr-client-id"];
        assert.equal(JSON.parse(storage.getItem("clipr:submission:/create-short")).key, key);
        throw TypeError("response was lost");
      }
      return response({ ...job("done"), client_id: clientId, idempotency_key: key });
    },
  });
  const body = new FormData(); body.append("topic", "A retained topic"); body.append("background_video", new Blob(["original"]), "source.mp4");
  await client.submit("/create-short", { method: "POST", body });
  assert.equal(state.job.status, "done");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.body, body);
  assert.equal(calls[1].options.body, undefined);
  assert.match(calls[1].url, /\/submissions\?key=/);
  assert.equal(state.error, "");
  assert.equal(state.canRecover, false);
  client.dispose();
});

test("an unaccepted retry retains its key and edited input receives a new key", async () => {
  const keys = [];
  const client = createJobClient(() => {}, { fetchImpl: async (url, options) => {
    if (url.includes("/submissions")) return response({ error: { message: "Not accepted" } }, 404);
    keys.push(options.headers["idempotency-key"]);
    throw TypeError("connection unavailable");
  } });
  const first = { method: "POST", body: JSON.stringify({ youtube_url: "first" }) };
  await client.submit("/process", first);
  await client.submit("/process", first);
  await client.submit("/process", { ...first, body: JSON.stringify({ youtube_url: "changed" }) });
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
  client.dispose();
});

test("remount recovers the original submission using stored identity and no file", async () => {
  const storage = memoryStorage();
  const old = createJobClient(() => {}, { storage, scope: "/create-short", fetchImpl: async () => { throw TypeError("offline"); } });
  const body = new FormData(); body.append("background_video", new Blob(["video"]), "original.mp4");
  await old.submit("/create-short", { method: "POST", body });
  old.dispose();
  const saved = JSON.parse(storage.getItem("clipr:submission:/create-short"));
  let state;
  const calls = [];
  const client = createJobClient(value => { state = value; }, { storage, scope: "/create-short", fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return response({ ...job("done"), client_id: saved.clientId, idempotency_key: saved.key });
  } });
  client.activate();
  await wait(10);
  assert.equal(state.job.status, "done");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.body, undefined);
  assert.equal(calls[0].options.headers["x-clipr-client-id"], saved.clientId);
  assert.ok(!JSON.stringify(saved).includes("original.mp4"));
  assert.ok(!JSON.stringify(saved).includes("video"));
  client.dispose();
});

test("a timed-out accepted request uses its original recovery key", async () => {
  let state, key, calls = 0;
  const client = createJobClient(value => { state = value; }, { timeoutMs: 10,
    fetchImpl: (url, options) => {
      calls++;
      if (url.includes("/submissions")) return Promise.resolve(response({ ...job("done"), idempotency_key: key }));
      key = options.headers["idempotency-key"];
      return new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    },
  });
  await client.submit("/process", { method: "POST" });
  assert.equal(state.job.status, "done");
  assert.equal(calls, 2);
  client.dispose();
});

test("a conflict stays visible and is never masked by recovering another request", async () => {
  let state, calls = 0;
  const client = createJobClient(value => { state = value; }, { fetchImpl: async () => {
    calls++;
    return response({ error: { message: "This key identifies different inputs." } }, 409);
  } });
  await client.submit("/process", { method: "POST" });
  assert.match(state.error, /different inputs/);
  assert.equal(state.canRecover, false);
  assert.equal(calls, 1);
  client.dispose();
});

test("starting anew after a conflict explicitly replaces the submission key", async () => {
  let state;
  const keys = [];
  const client = createJobClient(value => { state = value; }, { fetchImpl: async (url, options) => {
    keys.push(options.headers["idempotency-key"]);
    if (keys.length === 1) return response({ error: { code: "idempotency_conflict", message: "Different inputs" } }, 409);
    return response(job("done"));
  } });
  const options = { method: "POST", body: "same form data" };
  await client.submit("/process", options);
  assert.equal(state.canStartNew, true);
  assert.match(state.error, /different saved input/);
  assert.equal(keys.length, 1);
  client.reset();
  assert.equal(state.canStartNew, false);
  await client.submit("/process", options);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(state.job.status, "done");
  client.dispose();
});

test("reset rejects a stale recovery response and starts a fresh submission", async () => {
  const storage = memoryStorage(), delayed = deferred();
  let state, recovering = false;
  const client = createJobClient(value => { state = value; }, { storage, scope: "/process", fetchImpl: async (url) => {
    if (url.includes("/submissions")) {
      if (recovering) return delayed.promise;
      return response({ error: { message: "Not accepted" } }, 404);
    }
    throw TypeError("lost response");
  } });
  await client.submit("/process", { method: "POST" });
  recovering = true;
  const recovery = client.recoverSubmission();
  client.reset();
  delayed.resolve(response(job("done")));
  await recovery;
  assert.equal(state.job, null);
  assert.equal(state.canRecover, false);
  assert.equal(storage.getItem("clipr:submission:/process"), null);
  client.dispose();
});

test("one cancellation invalidates an in-flight poll and waits for confirmed stop", async () => {
  const stale = deferred(), cancelled = deferred();
  let cancelCalls = 0, statusCalls = 0, oldSignal;
  const view = setup(async (url, options) => {
    if (url.includes("/cancel/")) { cancelCalls++; return cancelled.promise; }
    if (url.includes("/status/")) {
      statusCalls++;
      if (statusCalls === 1) { oldSignal = options.signal; return stale.promise; }
      return response({ ...job("cancelled"), cancel_requested_at: "2026-11-21T10:00:00Z" });
    }
    return response(job());
  });
  await view.client.submit("/process", { method: "POST" });
  await wait(20);
  const first = view.client.cancel();
  assert.equal(view.state.cancelling, true);
  await view.client.cancel();
  view.client.retryPoll();
  assert.equal(cancelCalls, 1);
  assert.equal(oldSignal.aborted, true);
  stale.resolve(response({ ...job(), progress: 95 }));
  cancelled.resolve(response({ ...job("processing"), cancel_requested_at: "2026-11-21T10:00:00Z" }, 202));
  await first;
  assert.equal(view.state.job.status, "processing");
  assert.equal(view.state.job.progress, 10);
  assert.equal(view.state.cancelling, false);
  await view.client.cancel();
  assert.equal(cancelCalls, 1);
  await wait(20);
  assert.equal(view.state.job.status, "cancelled");
  assert.equal(statusCalls, 2);
  view.client.dispose();
});

test("a lost cancellation response is confirmed by status without another submission", async () => {
  let cancelCalls = 0, statusCalls = 0, submitCalls = 0;
  const view = setup(async (url) => {
    if (url.includes("/cancel/")) { cancelCalls++; throw TypeError("response lost"); }
    if (url.includes("/status/")) {
      statusCalls++;
      return response({ ...job(statusCalls === 1 ? "processing" : "cancelled"), cancel_requested_at: "2026-11-21T10:00:00Z" });
    }
    submitCalls++;
    return response(job());
  });
  await view.client.submit("/process", { method: "POST" });
  await view.client.cancel();
  await wait(20);
  assert.equal(cancelCalls, 1);
  assert.equal(submitCalls, 1);
  assert.equal(view.state.job.status, "cancelled");
  assert.equal(view.state.cancelError, "");
  assert.equal(view.state.pollError, "");
  view.client.dispose();
});

test("unconfirmed cancellation keeps last progress and can be retried after connection recovery", async () => {
  let cancelCalls = 0;
  const view = setup(async url => {
    if (url.includes("/cancel/")) {
      cancelCalls++;
      if (cancelCalls === 1) throw TypeError("offline");
      return response(job("cancelled"));
    }
    if (url.includes("/status/")) throw TypeError("still offline");
    return response(job());
  });
  await view.client.submit("/process", { method: "POST" });
  await view.client.cancel();
  await wait(10);
  assert.equal(view.state.job.status, "pending");
  assert.equal(view.state.cancelling, false);
  assert.match(view.state.cancelError, /could not be confirmed/);
  assert.match(view.state.pollError, /Cannot reach/);
  await view.client.cancel();
  assert.equal(cancelCalls, 2);
  assert.equal(view.state.job.status, "cancelled");
  assert.equal(view.state.cancelError, "");
  assert.equal(view.state.pollError, "");
  view.client.dispose();
});

test("reset aborts cancellation and ignores its late response", async () => {
  const late = deferred();
  let signal;
  const view = setup(async (url, options) => {
    if (url.includes("/cancel/")) { signal = options.signal; return late.promise; }
    return response(job());
  });
  await view.client.submit("/process", { method: "POST" });
  const pending = view.client.cancel();
  view.client.reset();
  assert.equal(signal.aborted, true);
  late.resolve(response(job("cancelled")));
  await pending;
  assert.equal(view.state.job, null);
  assert.equal(view.state.cancelling, false);
  view.client.dispose();
});

test("remount recovers a cancelled job without repeating cancellation or upload", async () => {
  const storage = memoryStorage();
  const old = createJobClient(() => {}, { storage, scope: "/create-short", intervalMs: 5000,
    fetchImpl: async url => response(job(url.includes("/cancel/") ? "cancelled" : "pending")) });
  const body = new FormData(); body.append("background_video", new Blob(["video"]), "original.mp4");
  await old.submit("/create-short", { method: "POST", body });
  await old.cancel();
  old.dispose();
  let state;
  const calls = [];
  const resumed = createJobClient(value => { state = value; }, { storage, scope: "/create-short",
    fetchImpl: async (url, options) => { calls.push({ url, options }); return response(job("cancelled")); } });
  resumed.activate();
  await wait(10);
  assert.equal(state.job.status, "cancelled");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/submissions\?key=/);
  assert.equal(calls[0].options.method, undefined);
  assert.equal(calls[0].options.body, undefined);
  resumed.dispose();
});
