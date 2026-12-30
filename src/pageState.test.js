import test from "node:test";
import assert from "node:assert/strict";
import { draftGameplay, lastGameplay, rememberGameplay } from "./features/clips/gameplayChoice.js";
import { chooseNotice, notifyEnd, outcome, pageTitle, tabTitle } from "./jobSignal.js";
import { isStale, markStale, reloadOnce } from "./staleFiles.js";

const memory = (start = {}) => {
  const values = new Map(Object.entries(start));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test("a new project starts with Clip only, then with the last submitted choice", () => {
  const storage = memory();
  assert.deepEqual(draftGameplay({}, lastGameplay(storage)), { include_gameplay: false, gameplay: undefined });
  rememberGameplay({ include_gameplay: true, gameplay: "subway" }, storage);
  assert.deepEqual(draftGameplay({}, lastGameplay(storage)), { include_gameplay: true, gameplay: "subway" });
  // Clip only becomes the start again, while the game is remembered for when it is switched on.
  rememberGameplay({ include_gameplay: false }, storage);
  assert.deepEqual(lastGameplay(storage), { include_gameplay: false, gameplay: "subway" });
  assert.deepEqual(draftGameplay({}, lastGameplay(storage)), { include_gameplay: false, gameplay: undefined });
});

test("saved answers win over the starting choice, and a broken saved choice is ignored", () => {
  const last = { include_gameplay: true, gameplay: "gta" };
  assert.deepEqual(draftGameplay({ include_gameplay: false }, last), { include_gameplay: false, gameplay: undefined });
  assert.deepEqual(draftGameplay({ include_gameplay: true }, last), { include_gameplay: true, gameplay: undefined });
  // Older drafts could hold a game without the answer. They always meant "with gameplay".
  assert.deepEqual(draftGameplay({ gameplay: "subway" }, { include_gameplay: false }), { include_gameplay: true, gameplay: "subway" });
  for (const saved of ["{", "null", '{"include_gameplay":true,"gameplay":"chess"}', '{"include_gameplay":true}']) {
    assert.deepEqual(lastGameplay(memory({ "clipr:last-gameplay": saved })), { include_gameplay: false, gameplay: undefined });
  }
});

const job = (status, more = {}) => ({ job_id: "a", status, stage: "import", progress: 12, clips: [], ...more });

test("the tab title says how far a job is and how it ended", () => {
  const clips = [{}, {}];
  for (const [value, options, title] of [
    [null, {}, pageTitle],
    [job("pending"), {}, "Queued · Clipr"],
    [job("processing"), {}, "12% · Clipr"],
    [job("processing", { progress_detail: "340 of 1,524 pieces" }), {}, "12% · Clipr"],
    [job("processing", { stage: "render", progress_detail: "Clip 2 of 5" }), {}, "Clip 2 of 5 · Clipr"],
    [job("processing"), { pollError: "Offline" }, "Reconnecting · Clipr"],
    [job("processing", { cancel_requested_at: "now" }), {}, "Stopping · Clipr"],
    [job("pending", { waiting_for: "render" }), {}, "Waiting · Clipr"],
    [job("pending", { waiting_for: "storage" }), {}, "Waiting for space · Clipr"],
    [job("pending", { retry_at: "2026-12-30T20:00:00Z", chatgpt_wait: "reset" }), {}, "Waiting for ChatGPT · Clipr"],
    [job("pending", { retry_at: "2026-12-30T20:00:00Z", groq_wait: "check" }), {}, "Waiting for Groq · Clipr"],
    [job("done", { clips }), {}, "✓ 2 clips ready · Clipr"],
    [job("partial", { clips: [{}], failures: [{}] }), {}, "✓ 1 clip ready, 1 failed · Clipr"],
    [job("done", { outcome: "no_candidates" }), {}, "✓ No clips found · Clipr"],
    [job("done"), {}, "✓ Video ready · Clipr"],
    [job("error"), { pollError: "Offline" }, "Job stopped · Clipr"],
    [job("cancelled"), {}, "Cancelled · Clipr"],
  ]) assert.equal(tabTitle(value, options), title);
  assert.equal(outcome(job("done", { outcome: "manual_ready" })), "Video ready to review");
});

test("a notification needs a yes, a job seen running and a tab in the background", async () => {
  const shown = [], storage = memory();
  class Api {
    static permission = "default";
    static async requestPermission() { return Api.permission = "granted"; }
    constructor(title, options) { shown.push([title, options.body]); }
  }
  const running = job("processing"), done = job("done", { clips: [{}] });
  const tell = (before, after, hidden = true) => notifyEnd(before, after, "My video", { hidden, storage, api: Api });
  tell(running, done);
  assert.equal(shown.length, 0);
  assert.equal(await chooseNotice(true, storage, Api), true);
  tell(null, done); tell(done, done); tell(running, running); tell(running, done, false);
  tell(running, job("cancelled")); tell({ ...running, job_id: "b" }, done);
  assert.equal(shown.length, 0);
  tell(running, done);
  assert.deepEqual(shown, [["1 clip ready", "My video"]]);
  assert.equal(await chooseNotice(false, storage, Api), false);
  tell(running, done);
  assert.equal(shown.length, 1);
  Api.permission = "default";
  Api.requestPermission = async () => "denied";
  assert.equal(await chooseNotice(true, storage, Api), false);
  assert.equal(notifyEnd(running, done, "", { hidden: true, storage, api: undefined }), null);
});

test("a page file from an older release reloads once, and only when the server answers", async () => {
  const error = new TypeError("Failed to fetch dynamically imported module");
  assert.equal(isStale(error), false);
  markStale(error); markStale(null);
  assert.equal(isStale(error), true);
  let reloads = 0;
  const storage = memory();
  const run = (now, more = {}) => reloadOnce({ storage, now, reload: () => { reloads += 1; }, fetchImpl: async () => ({ ok: true }), ...more });
  assert.equal(await run(1e12, { fetchImpl: async () => { throw new TypeError("offline"); } }), false);
  assert.equal(await run(1e12, { fetchImpl: async () => ({ ok: false }) }), false);
  assert.equal(reloads, 0);
  assert.equal(await run(1e12), true);
  assert.equal(await run(1e12 + 30_000), false);
  assert.equal(reloads, 1);
  assert.equal(await run(1e12 + 90_000), true);
  assert.equal(await reloadOnce({ storage: null, reload: () => { reloads += 1; } }), false);
  assert.equal(reloads, 2);
});
