import { createProjectClient } from "./projectClient.js";
import { readStored, writeStored } from "./submissionIdentity.js";

export function draftStorage() {
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

const clone = value => JSON.parse(JSON.stringify(value));
const canonical = value => value && typeof value === "object" ? Array.isArray(value) ? value.map(canonical) :
  Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const content = workspace => ({ name: workspace.project.name, draft: workspace.draft });
export const newSaveId = () => globalThis.crypto.randomUUID().replaceAll("-", "");

// Merge only fields the user changed. Timeline edits never travel in a draft save.
export function mergeDraft(base, local, remote) {
  const draft = { ...remote.draft };
  for (const key of new Set([...Object.keys(base.draft), ...Object.keys(local.draft)])) {
    if (equal(local.draft[key], base.draft[key])) continue;
    if (local.draft[key] === undefined) delete draft[key];
    else draft[key] = local.draft[key];
  }
  return { name: local.name !== base.name ? local.name : remote.name, draft };
}

export function createDraftClient(onChange, { projectId, client = createProjectClient(), storage = draftStorage(),
  debounceMs = 600, timeoutMs = 30000 } = {}) {
  const storageKey = `clipr:unsynced-draft:${projectId}`;
  let recovery = readStored(storage, storageKey);
  if (!recovery || recovery.projectId !== projectId || !recovery.local?.draft || !recovery.base?.draft) recovery = null;
  let state = { workspace: null, name: recovery?.local.name ?? "", draft: recovery?.local.draft ?? null,
    loading: true, saving: false, dirty: Boolean(recovery), error: "", conflict: null, recovered: false };
  let base = recovery?.base ?? null, baseRevision = recovery?.baseRevision ?? null, pending = recovery?.pending ?? null;
  let active = true, generation = 0, timer = null, controller = null, savingPromise = null, loadingPromise = null;
  const local = () => ({ name: state.name, draft: state.draft });
  const emit = patch => { state = { ...state, ...patch }; if (active) onChange(state); };
  function persist() {
    const unsynced = state.draft && base && (!equal(local(), base) || pending);
    writeStored(storage, storageKey, unsynced ? { projectId, base: clone(base), baseRevision,
      local: clone(local()), pending: pending ? clone(pending) : null } : null);
  }
  function schedule() {
    clearTimeout(timer);
    if (active && state.workspace && state.dirty && !state.saving && !state.error && !state.conflict && !state.loading) {
      timer = setTimeout(() => save(), debounceMs);
    }
  }
  async function request(method, args, version) {
    const current = new AbortController();
    controller = current;
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; current.abort(); }, timeoutMs);
    try { return await client[method](...args, current.signal); }
    catch (error) {
      if (timedOut && active && version === generation) throw new Error("Saving could not be confirmed before the connection timed out. Retry to check the saved draft.");
      throw error;
    } finally {
      clearTimeout(deadline);
      if (controller === current) controller = null;
    }
  }
  function validate(workspace) {
    if (workspace.project.id !== projectId || workspace.project.kind !== workspace.draft.kind) {
      throw new Error("Clipr returned another project's draft. Retry loading this project.");
    }
    return workspace;
  }
  function accept(workspace, value = content(workspace)) {
    base = clone(content(workspace));
    baseRevision = workspace.project.current_revision;
    emit({ workspace, name: value.name, draft: clone(value.draft), loading: false, saving: false,
      dirty: !equal(value, base), error: "", conflict: null });
    persist();
    schedule();
  }
  async function load() {
    if (!active || loadingPromise || savingPromise) return loadingPromise;
    clearTimeout(timer);
    const version = generation;
    emit({ loading: true, error: "" });
    loadingPromise = (async () => {
      try {
        const workspace = validate(await request("workspace", [projectId], version));
        if (!active || generation !== version) return null;
        const remote = content(workspace);
        const savedLocal = state.draft ? clone(local()) : null;
        if (!base || !savedLocal || equal(savedLocal, remote)) {
          pending = null;
          accept(workspace);
        } else if (pending && workspace.save_id === pending.save_id && equal(remote, { name: pending.name, draft: pending.draft })) {
          pending = null;
          accept(workspace, savedLocal);
          emit({ recovered: true });
        } else if (equal(base, remote)) {
          // Another revision may change the timeline while keeping this input.
          // The server merges input with its current snapshot under a writer.
          if (pending && pending.expected_revision !== workspace.project.current_revision) pending = null;
          accept(workspace, savedLocal);
          emit({ recovered: Boolean(recovery) });
        } else {
          emit({ workspace, loading: false, saving: false, dirty: true, error: "",
            conflict: { workspace, base: clone(base), remote: clone(remote) }, recovered: Boolean(recovery) });
          persist();
        }
        recovery = null;
        return workspace;
      } catch (error) {
        if (active && generation === version && error.name !== "AbortError") emit({ loading: false, error: error.message });
        return null;
      } finally {
        if (generation === version) loadingPromise = null;
      }
    })();
    return loadingPromise;
  }
  async function save() {
    clearTimeout(timer);
    if (!active || state.loading || state.conflict || !state.workspace) return null;
    if (savingPromise) return savingPromise;
    if (!state.dirty && !pending) return state.workspace;
    if (!state.name.trim()) { emit({ error: "Give the project a name before saving." }); return null; }
    if (!pending) pending = { schema_version: 1, expected_revision: baseRevision, save_id: newSaveId(),
      name: state.name.trim(), draft: clone(state.draft) };
    const body = clone(pending), version = generation;
    persist();
    emit({ saving: true, error: "" });
    savingPromise = (async () => {
      try {
        const workspace = validate(await request("saveDraft", [projectId, body], version));
        if (!active || generation !== version) return null;
        if (workspace.save_id !== body.save_id || workspace.project.current_revision !== body.expected_revision + 1 ||
            !equal(workspace.draft, body.draft) || workspace.project.name !== body.name) {
          throw new Error("Clipr returned a different save receipt. Retry to check the saved draft.");
        }
        const value = clone(local());
        if (value.name === body.name || value.name.trim() === body.name) value.name = body.name;
        pending = null;
        accept(workspace, value);
        return workspace;
      } catch (error) {
        if (!active || generation !== version) return null;
        if (error.status === 409 && error.code === "revision_conflict") {
          pending = null;
          try {
            const workspace = validate(await request("workspace", [projectId], version));
            if (!active || generation !== version) return null;
            const remote = content(workspace);
            if (equal(base, remote)) {
              accept(workspace, clone(local()));
            } else {
              emit({ saving: false, dirty: true, error: "", workspace,
                conflict: { workspace, base: clone(base), remote: clone(remote) } });
            }
          } catch (loadError) {
            if (active && generation === version) emit({ saving: false, error: `Newer edits exist. ${loadError.message}` });
          }
        } else if (error.name !== "AbortError") {
          if (error.status && error.status < 500) pending = null;
          emit({ saving: false, error: error.message });
        }
        persist();
        return null;
      } finally {
        if (generation === version) { savingPromise = null; schedule(); }
      }
    })();
    return savingPromise;
  }
  return {
    activate() { active = true; generation += 1; loadingPromise = null; savingPromise = null; load(); },
    dispose() { persist(); active = false; generation += 1; clearTimeout(timer); controller?.abort(); controller = null; },
    edit(patch) {
      if (!state.draft) return;
      const draft = clone({ ...state.draft, ...patch.draft });
      const value = { name: patch.name ?? state.name, draft };
      emit({ ...value, dirty: !equal(value, base) || Boolean(pending), error: state.conflict ? state.error : "" });
      persist();
      schedule();
    },
    load,
    save,
    async flush() {
      if (loadingPromise) await loadingPromise;
      // A edit during a request gets another save after its receipt advances the base.
      while (active && !state.conflict && !state.loading && (state.dirty || pending || savingPromise)) {
        const result = await save();
        if (!result && (state.error || state.conflict || !state.workspace)) return null;
      }
      return active && !state.error && !state.conflict && !state.loading ? state.workspace : null;
    },
    resolveConflict(choice) {
      if (!state.conflict) return;
      const conflict = state.conflict;
      const value = choice === "remote" ? conflict.remote : mergeDraft(conflict.base, clone(local()), conflict.remote);
      pending = null;
      accept(conflict.workspace, value);
      emit({ recovered: false });
    },
    getState: () => state,
  };
}
