import test from "node:test";
import assert from "node:assert/strict";
import { createDraftClient, mergeDraft } from "./draftClient.js";

const projectId = "a".repeat(32);
const copy = value => JSON.parse(JSON.stringify(value));
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await wait(5); }
  throw new Error("Expected draft state did not arrive.");
}
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), values };
}
function workspace(revision = 1, draft = { kind: "story", script: "Original script", voice: "christopher" }) {
  return { schema_version: 1, project: { schema_version: 1, id: projectId, name: "My project", kind: draft.kind,
    current_revision: revision, created_at: "2026-11-22T06:00:00Z", updated_at: "2026-11-22T06:00:00Z" },
    draft, draft_revision: revision > 1 ? revision : null, save_id: null, saved_at: null };
}
function conflict() {
  const error = new Error("Newer edits exist.");
  Object.assign(error, { status: 409, code: "revision_conflict", currentRevision: 2 });
  return error;
}
function server() {
  const state = { current: workspace(), saves: [], receipts: new Map() };
  const api = {
    workspace: async () => copy(state.current),
    saveDraft: async (id, body) => {
      assert.equal(id, projectId);
      state.saves.push(copy(body));
      if (state.receipts.has(body.save_id)) return copy(state.receipts.get(body.save_id));
      if (body.expected_revision !== state.current.project.current_revision) throw conflict();
      state.current = { ...workspace(body.expected_revision + 1, copy(body.draft)), save_id: body.save_id,
        project: { ...state.current.project, current_revision: body.expected_revision + 1, name: body.name }, saved_at: "2026-11-22T06:01:00Z" };
      state.receipts.set(body.save_id, copy(state.current));
      return copy(state.current);
    },
  };
  return { api, state };
}
async function open(t, options = {}) {
  const backend = options.backend || server();
  const memory = options.storage === undefined ? storage() : options.storage;
  const client = createDraftClient(() => {}, { projectId, client: backend.api, storage: memory, debounceMs: 60000, ...options });
  t.after(() => client.dispose());
  client.activate();
  await until(() => !client.getState().loading);
  return { client, backend, memory };
}

test("autosave debounces typing and saves the backend revision before declaring input saved", async t => {
  const { client, backend } = await open(t, { debounceMs: 15 });
  client.edit({ draft: { script: "First" } });
  client.edit({ draft: { script: "Final script", voice: "jenny" }, name: "Named draft" });
  assert.equal(client.getState().dirty, true);
  await until(() => backend.state.saves.length === 1 && !client.getState().dirty);
  assert.equal(backend.state.saves[0].expected_revision, 1);
  assert.equal(backend.state.current.project.name, "Named draft");
  assert.equal(backend.state.current.draft.script, "Final script");
  assert.equal(client.getState().workspace.project.current_revision, 2);
});

test("edits during an in-flight save await its receipt before saving the next revision", async t => {
  const backend = server(), original = backend.api.saveDraft;
  let release;
  backend.api.saveDraft = async (...args) => { if (!release) await new Promise(resolve => { release = resolve; }); return original(...args); };
  const { client } = await open(t, { backend });
  client.edit({ draft: { script: "First edit" } });
  const first = client.flush(), duplicate = client.flush();
  await until(() => release);
  client.edit({ draft: { script: "Second edit", voice: "aria" } });
  assert.equal(client.getState().saving, true);
  release();
  await Promise.all([first, duplicate]);
  assert.deepEqual(backend.state.saves.map(body => body.expected_revision), [1, 2]);
  assert.equal(backend.state.current.draft.script, "Second edit");
  assert.equal(backend.state.current.draft.voice, "aria");
  assert.equal(client.getState().dirty, false);
});

test("lost save acknowledgements retry the exact receipt before saving subsequent edits", async t => {
  const backend = server(), original = backend.api.saveDraft;
  let lose = true;
  backend.api.saveDraft = async (...args) => { const result = await original(...args); if (lose) { lose = false; throw new Error("Offline after accepting save"); } return result; };
  const { client, memory } = await open(t, { backend });
  client.edit({ draft: { script: "Accepted first edit" } });
  assert.equal(await client.flush(), null);
  assert.match(client.getState().error, /Offline/);
  assert.equal(memory.values.size, 1);
  client.edit({ draft: { script: "Later edit" } });
  await client.flush();
  assert.equal(backend.state.saves.length, 3);
  assert.deepEqual(backend.state.saves[0], backend.state.saves[1]);
  assert.equal(backend.state.current.project.current_revision, 3);
  assert.equal(backend.state.current.draft.script, "Later edit");
  assert.equal(memory.values.size, 0);
});

test("reload reconciles a committed save without sending it or losing unsynced later input", async t => {
  const backend = server(), original = backend.api.saveDraft, memory = storage();
  backend.api.saveDraft = async (...args) => { await original(...args); throw new Error("Lost acknowledgement"); };
  const first = (await open(t, { backend, storage: memory })).client;
  first.edit({ draft: { script: "Saved before reload" } });
  await first.flush();
  first.edit({ draft: { script: "Unsynced later input" } });
  first.dispose();
  backend.api.saveDraft = original;
  const second = (await open(t, { backend, storage: memory })).client;
  assert.equal(second.getState().draft.script, "Unsynced later input");
  assert.equal(second.getState().workspace.project.current_revision, 2);
  assert.equal(second.getState().recovered, true);
  assert.equal(backend.state.saves.length, 1);
  await second.flush();
  assert.equal(backend.state.saves[1].expected_revision, 2);
  assert.equal(backend.state.current.draft.script, "Unsynced later input");
});

test("competing tabs keep local edits and merge only changed fields after explicit review", async t => {
  const { client, backend } = await open(t);
  client.edit({ draft: { script: "My script" } });
  backend.state.current = workspace(2, { kind: "story", script: "Other script", voice: "jenny" });
  backend.state.current.project.name = "Other tab's title";
  assert.equal(await client.flush(), null);
  assert.equal(client.getState().draft.script, "My script");
  assert.equal(client.getState().conflict.remote.draft.script, "Other script");
  assert.equal(backend.state.current.draft.script, "Other script");
  client.resolveConflict("local");
  assert.equal(client.getState().draft.voice, "jenny");
  assert.equal(client.getState().name, "Other tab's title");
  await client.flush();
  assert.equal(backend.state.current.draft.script, "My script");
  assert.equal(backend.state.saves.at(-1).expected_revision, 2);
});

test("choosing the saved draft clears a conflict without submitting another save", async t => {
  const { client, backend, memory } = await open(t);
  client.edit({ draft: { script: "Local" } });
  backend.state.current = workspace(2, { kind: "story", script: "Remote", voice: "aria" });
  await client.flush();
  const count = backend.state.saves.length;
  client.resolveConflict("remote");
  assert.equal(client.getState().draft.script, "Remote");
  assert.equal(client.getState().dirty, false);
  assert.equal(memory.values.size, 0);
  await client.flush();
  assert.equal(backend.state.saves.length, count);
});

test("unsynced input survives refresh when the backend also advanced", async t => {
  const backend = server(), memory = storage();
  const first = (await open(t, { backend, storage: memory })).client;
  first.edit({ name: "My unsynced name", draft: { script: "My unsynced script" } });
  first.dispose();
  backend.state.current = workspace(2, { kind: "story", script: "Saved remote script", voice: "jenny" });
  const second = (await open(t, { backend, storage: memory })).client;
  assert.equal(second.getState().name, "My unsynced name");
  assert.equal(second.getState().draft.script, "My unsynced script");
  assert.ok(second.getState().conflict);
  assert.equal(backend.state.saves.length, 0);
});

test("timeline-only revision changes can advance the draft base without overwriting the timeline", async t => {
  const { client, backend } = await open(t);
  client.edit({ draft: { script: "Local draft" } });
  backend.state.current.project.current_revision = 2;
  await client.flush();
  assert.equal(client.getState().conflict, null);
  assert.equal(backend.state.saves.at(-1).expected_revision, 2);
  assert.equal(backend.state.current.project.current_revision, 3);
});

test("late responses after navigation cannot replace input or erase its pending receipt", async t => {
  const backend = server(), original = backend.api.saveDraft;
  let release, notifications = 0;
  backend.api.saveDraft = async (...args) => { await new Promise(resolve => { release = resolve; }); return original(...args); };
  const memory = storage();
  const client = createDraftClient(() => notifications++, { projectId, client: backend.api, storage: memory, debounceMs: 60000 });
  t.after(() => client.dispose());
  client.activate();
  await until(() => !client.getState().loading);
  client.edit({ draft: { script: "Keep this" } });
  const saving = client.flush();
  await until(() => release);
  client.dispose();
  const before = notifications;
  release();
  await saving;
  assert.equal(notifications, before);
  assert.equal(memory.values.size, 1);
  const restored = (await open(t, { backend, storage: memory })).client;
  assert.equal(restored.getState().draft.script, "Keep this");
  assert.equal(restored.getState().dirty, false);
});

test("HTTP 429 and 503 preserve input and permit deterministic retry", async t => {
  for (const status of [429, 503]) {
    const backend = server(), original = backend.api.saveDraft;
    let fail = true;
    backend.api.saveDraft = async (...args) => {
      if (fail) { fail = false; const error = new Error(`HTTP ${status}`); Object.assign(error, { status, code: "storage_unavailable" }); throw error; }
      return original(...args);
    };
    const { client } = await open(t, { backend });
    client.edit({ draft: { script: "Preserved after failure" } });
    await client.flush();
    assert.equal(client.getState().draft.script, "Preserved after failure");
    assert.match(client.getState().error, new RegExp(String(status)));
    await client.flush();
    assert.equal(client.getState().dirty, false);
  }
});

test("offline reload keeps unsynced input visible until loading can recover", async t => {
  const backend = server(), memory = storage();
  const first = (await open(t, { backend, storage: memory })).client;
  first.edit({ draft: { script: "Unsynced offline input" } });
  first.dispose();
  const original = backend.api.workspace;
  backend.api.workspace = async () => { throw new Error("Cannot reach Clipr"); };
  const second = (await open(t, { backend, storage: memory })).client;
  assert.equal(second.getState().draft.script, "Unsynced offline input");
  assert.match(second.getState().error, /Cannot reach/);
  backend.api.workspace = original;
  await second.load();
  await second.flush();
  assert.equal(backend.state.current.draft.script, "Unsynced offline input");
});

test("incorrect save identities keep local input and do not claim it was saved", async t => {
  const backend = server();
  backend.api.saveDraft = async () => ({ ...workspace(2), project: { ...workspace(2).project, id: "b".repeat(32) } });
  const { client } = await open(t, { backend });
  client.edit({ draft: { script: "Still mine" } });
  await client.flush();
  assert.match(client.getState().error, /another project's/);
  assert.equal(client.getState().draft.script, "Still mine");
  assert.equal(client.getState().dirty, true);
});

test("browser storage is optional and unchanged input creates no extra revision", async t => {
  const { client, backend } = await open(t, { storage: null });
  client.edit({ draft: { script: "Original script" } });
  await client.flush();
  assert.equal(backend.state.saves.length, 0);
  client.edit({ draft: { script: "Saved without browser storage" } });
  await client.flush();
  assert.equal(backend.state.current.draft.script, "Saved without browser storage");
});

test("blank project names remain editable and never enter a failed save loop", async t => {
  const { client, backend } = await open(t, { debounceMs: 5 });
  client.edit({ name: "   " });
  await until(() => client.getState().error);
  assert.equal(await client.flush(), null);
  assert.equal(backend.state.saves.length, 0);
  client.edit({ name: "New name" });
  await client.flush();
  assert.equal(backend.state.current.project.name, "New name");
});

test("field-level merge keeps remote settings when only local content changed", () => {
  assert.deepEqual(mergeDraft({ name: "A", draft: { kind: "template", topic: "A", voice: "guy", background_asset_id: null } },
    { name: "A", draft: { kind: "template", topic: "B", voice: "guy", background_asset_id: null } },
    { name: "Remote name", draft: { kind: "template", topic: "C", voice: "aria", background_asset_id: projectId } }),
  { name: "Remote name", draft: { kind: "template", topic: "B", voice: "aria", background_asset_id: projectId } });
});

test("merging a cleared clip preference removes the field and keeps an independent edit", () => {
  const draft = { kind: "clips", url: "https://www.youtube.com/watch?v=AbCdEfGhI_1", max_clips: 2 };
  assert.deepEqual(mergeDraft({ name: "Clips", draft: { ...draft, audience: "Editors" } },
    { name: "Clips", draft }, { name: "Clips", draft: { ...draft, audience: "Writers", max_clips: 3 } }),
  { name: "Clips", draft: { ...draft, max_clips: 3 } });
});
