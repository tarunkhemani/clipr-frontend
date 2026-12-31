import test from "node:test";
import assert from "node:assert/strict";
import { createJobClient } from "./jobClient.js";

const projectId = "a".repeat(32), jobId = "b".repeat(32);
const copy = value => JSON.parse(JSON.stringify(value));
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(predicate) { for (let i = 0; i < 200; i++) { if (predicate()) return; await wait(5); } throw new Error("Expected project job state did not arrive."); }
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), values };
}
function job(overrides = {}) {
  return { schema_version: 1, id: jobId, project_id: projectId, revision: 3, kind: "script_video", state: "completed",
    idempotency_key: "saved", client_id: "browser", input_hash: "0".repeat(64), artifact_ids: ["c".repeat(32)],
    created_at: "2026-11-22T06:00:00Z", updated_at: "2026-11-22T06:01:00Z", ...overrides };
}
const status = saved => ({ job_id: saved.id, project_id: saved.project_id, revision: saved.revision,
  client_id: saved.client_id, idempotency_key: saved.idempotency_key, status: saved.state === "completed" ? "done" : "processing", clips: [] });
const response = body => new Response(JSON.stringify(body), { status: 200 });

test("saved-project duplicate submits use one captured revision and one scoped key", async t => {
  const memory = storage(), calls = [];
  let release, saved, state;
  const client = createJobClient(value => { state = value; }, { scope: "/script-to-video", projectId, storage: memory, clientId: "browser",
    projectClient: { createCreation: async (id, body) => {
      calls.push({ id, body: copy(body) });
      await new Promise(resolve => { release = resolve; });
      return saved = job({ idempotency_key: body.idempotency_key });
    } }, fetchImpl: async () => response(status(saved)) });
  t.after(() => client.dispose());
  const first = client.submitProject(2), duplicate = client.submitProject(2);
  await until(() => release);
  assert.equal(calls.length, 1);
  release();
  await Promise.all([first, duplicate]);
  assert.equal(state.job.project_id, projectId);
  assert.equal(state.job.revision, 3);
  assert.equal(calls[0].body.expected_revision, 2);
  assert.ok(memory.values.has(`clipr:submission:/script-to-video:${projectId}`));
  assert.equal(memory.values.has("clipr:submission:/script-to-video"), false);
});

test("accepted-but-lost project creation replies recover without another submission", async t => {
  let saved, requests = 0, recoveries = 0, state;
  const client = createJobClient(value => { state = value; }, { scope: "/script-to-video", projectId, clientId: "browser", storage: storage(),
    projectClient: { createCreation: async (id, body) => { requests++; saved = job({ idempotency_key: body.idempotency_key }); throw new Error("Lost response"); },
      recoverSubmission: async (key, id) => { recoveries++; assert.equal(id, projectId); assert.equal(key, saved.idempotency_key); return saved; } },
    fetchImpl: async () => response(status(saved)) });
  t.after(() => client.dispose());
  await client.submitProject(2);
  assert.equal(requests, 1);
  assert.equal(recoveries, 1);
  assert.equal(state.job.job_id, jobId);
  assert.equal(state.error, "");
});

test("automatic file submissions retain the retry key and stay distinct from manual review", async t => {
  const requests = [], memory = storage();
  const openDraft = () => createJobClient(() => {}, { scope: "/process", projectId, storage: memory, restore: false, clientId: "browser",
    projectClient: { createCreation: async (id, body) => {
      requests.push(body);
      throw Object.assign(new Error("Full queue"), { status: 429 });
    } } });
  const client = openDraft();
  await client.submitProject(2, undefined, undefined, "automatic");
  await client.submitProject(2, undefined, undefined, "automatic");
  client.dispose();
  const reopened = openDraft();
  t.after(() => reopened.dispose());
  await reopened.submitProject(2, undefined, undefined, "automatic");
  await reopened.submitProject(2);
  assert.equal(requests[0].file_mode, "automatic");
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(requests[2], requests[0]);
  assert.equal(requests[3].file_mode, undefined);
  assert.notEqual(requests[3].idempotency_key, requests[0].idempotency_key);
});

test("style selection has a separate submission key from retrying the same saved job", async t => {
  const requests = [];
  const client = createJobClient(() => {}, { scope: "/process", projectId, restore: false, clientId: "browser", storage: storage(),
    projectClient: { createCreation: async (id, body) => {
      requests.push(body);
      throw Object.assign(new Error("Full queue"), { status: 429 });
    } } });
  t.after(() => client.dispose());
  await client.submitProject(2, jobId);
  await client.submitProject(2, jobId, undefined, undefined, "new_style");
  await client.submitProject(2, jobId, undefined, undefined, "new_style");
  assert.equal(requests[0].selection_mode, undefined);
  assert.equal(requests[1].selection_mode, "new_style");
  assert.equal(requests[1].source_job_id, jobId);
  assert.notEqual(requests[1].idempotency_key, requests[0].idempotency_key);
  assert.deepEqual(requests[2], requests[1]);
  await client.submitProject(2, jobId, undefined, undefined, "transcribe_again");
  assert.equal(requests[3].selection_mode, "transcribe_again");
  assert.notEqual(requests[3].idempotency_key, requests[1].idempotency_key);
});

test("project identities coexist and reload without clobbering another project of the same type", async t => {
  const memory = storage(), jobs = [], clients = [];
  for (const [id, savedId] of [[projectId, jobId], ["d".repeat(32), "e".repeat(32)]]) {
    let saved;
    const client = createJobClient(() => {}, { scope: "/script-to-video", projectId: id, clientId: "browser", storage: memory,
      projectClient: { createCreation: async (target, body) => saved = job({ project_id: target, id: savedId, idempotency_key: body.idempotency_key }) },
      fetchImpl: async () => response(status(saved)) });
    clients.push(client);
    await client.submitProject(2);
    jobs.push(saved);
    client.dispose();
  }
  assert.equal(memory.values.size, 2);
  const reopened = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", storage: memory,
    fetchImpl: async path => { assert.ok(path.endsWith(`/status/${jobId}`)); return response(status(jobs[0])); } });
  clients.push(reopened);
  t.after(() => clients.forEach(client => client.dispose()));
  reopened.activate();
  await until(() => reopened.getState().job);
  assert.equal(reopened.getState().job.project_id, projectId);
});

test("older jobs and another local browser's outputs reopen by their captured job identity", async t => {
  const saved = job({ client_id: "other-local-browser" });
  let fail = true, keyLookups = 0;
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", storage: storage(),
    projectClient: { recoverSubmission: async () => { keyLookups++; throw new Error("Legacy job has creation scope"); } },
    fetchImpl: async () => { if (fail) { fail = false; throw new Error("Temporary status failure"); } return response(status(saved)); } });
  t.after(() => client.dispose());
  await client.observe(saved);
  assert.equal(client.getState().canRecover, true);
  await client.recoverSubmission();
  assert.equal(client.getState().job.revision, 3);
  assert.equal(client.getState().job.client_id, "other-local-browser");
  assert.equal(keyLookups, 0);
});

test("late project submit replies are ignored after reset and cannot reattach an old job", async t => {
  let release;
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", storage: storage(),
    projectClient: { createCreation: async (id, body) => { await new Promise(resolve => { release = resolve; }); return job({ idempotency_key: body.idempotency_key }); } },
    fetchImpl: async () => { throw new Error("Stale status must not be read"); } });
  t.after(() => client.dispose());
  const pending = client.submitProject(2);
  await until(() => release);
  client.reset();
  release();
  await pending;
  assert.equal(client.getState().job, null);
  assert.equal(client.getState().submitting, false);
});

test("mismatched project or revision status cannot replace the requested job", async t => {
  let saved;
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", storage: storage(),
    projectClient: { createCreation: async (id, body) => saved = job({ idempotency_key: body.idempotency_key }) },
    fetchImpl: async () => response({ ...status(saved), revision: 4 }) });
  t.after(() => client.dispose());
  await client.submitProject(2);
  assert.equal(client.getState().job, null);
  assert.equal(client.getState().canRecover, true);
});

test("an explicit draft view does not auto-attach a stored completed submission", async t => {
  const memory = storage();
  memory.setItem(`clipr:submission:/script-to-video:${projectId}`, JSON.stringify({ path: "/script-to-video", projectId,
    clientId: "browser", key: "saved", jobId, revision: 3 }));
  let requests = 0;
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", restore: false, storage: memory,
    fetchImpl: async () => { requests++; return response(status(job())); } });
  t.after(() => client.dispose());
  client.activate();
  await wait(10);
  assert.equal(client.getState().job, null);
  assert.equal(requests, 0);
  assert.equal(memory.values.size, 1);
});

test("a selected older result takes precedence without overwriting a newer submission recovery key", async t => {
  const memory = storage(), key = `clipr:submission:/script-to-video:${projectId}`;
  const newer = { path: "/script-to-video", projectId, clientId: "browser", key: "newer", jobId: "d".repeat(32), revision: 5 };
  memory.setItem(key, JSON.stringify(newer));
  const selected = job({ revision: 3, client_id: "another-local-browser", idempotency_key: "older" });
  const client = createJobClient(() => {}, { scope: "/script-to-video", projectId, clientId: "browser", restore: false, storage: memory,
    fetchImpl: async path => { assert.ok(path.endsWith(`/status/${selected.id}`)); return response(status(selected)); } });
  t.after(() => client.dispose());
  client.activate();
  await client.observe(selected);
  assert.equal(client.getState().job.revision, 3);
  assert.deepEqual(JSON.parse(memory.getItem(key)), newer);
});
