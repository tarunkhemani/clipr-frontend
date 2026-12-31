import test from "node:test";
import assert from "node:assert/strict";
import { collectEdits, noEdits, readKept, restoreEdits, writeKept } from "./features/clips/reviewEdits.js";

const group = (id, text, start) => ({ id, text, timeline: { start_us: start, end_us: start + 1_000_000 }, words: [] });
const review = (groups, changes = {}) => ({ source_asset: { metadata: { duration_us: 90_000_000 } }, proposed: { start_us: 10_000_000, end_us: 20_000_000 },
  captions: { groups, style: { look: "classic", size: 72, position: "bottom" } }, include_gameplay: true, gameplay: "gta", include_captions: true,
  clip_rate: "1/1", gameplay_rate: "1/1", ...changes });
const typed = (value, text, more = {}) => collectEdits(value, { ...noEdits(value), text, ...more });
const memory = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value),
  removeItem: key => map.delete(key), key: index => [...map.keys()][index] ?? null, get length() { return map.size; } }; };
const reload = value => JSON.parse(JSON.stringify(value));

test("an untouched clip has nothing to keep", () => {
  const value = review([group("a", "one", 0)]);
  assert.equal(collectEdits(value, noEdits(value)), null);
  assert.equal(typed(value, { a: "one" }, { look: "classic", clipRate: "1/1", style: { size: "72" } }), null);
});

test("typed captions and choices come back after a reload", () => {
  const value = review([group("a", "one", 0), group("b", "two", 1_000_000)]);
  const kept = reload(typed(value, { b: "TWO" }, { style: { position: "top" }, clipRate: "5/4", bounds: { start: "9", end: "" }, includeGameplay: false }));
  const { edits, unplaced } = restoreEdits(value, kept);
  assert.deepEqual([edits.text, edits.style, edits.clipRate, edits.bounds, edits.includeGameplay, unplaced],
    [{ b: "TWO" }, { position: "top" }, "5/4", { start: "9", end: "" }, false, []]);
});

test("a save whose answer was lost leaves nothing unsaved", () => {
  const kept = typed(review([group("a", "one", 0)]), { a: "ONE" }, { clipRate: "5/4", bounds: { start: "8", end: "20" } });
  const saved = review([group("new", "ONE", 2_000_000)], { clip_rate: "5/4", sequence: { reviewed_cut: { source: { start_us: 8_000_000, end_us: 20_000_000 } } } });
  const { edits, unplaced } = restoreEdits(saved, kept);
  assert.equal(collectEdits(saved, edits), null);
  assert.deepEqual(unplaced, []);
});

test("a text never lands on another caption, and is not thrown away either", () => {
  const kept = typed(review([group("a", "one", 0), group("b", "two", 1_000_000)]), { a: "ONE", b: "TWO" });
  // The same id now says something else, and the second caption is gone.
  const { edits, unplaced } = restoreEdits(review([group("a", "uno", 0), group("c", "three", 1_000_000)]), kept);
  assert.deepEqual(edits.text, {});
  assert.deepEqual(unplaced, [{ text: "ONE", at_us: 10_000_000, now: "uno" }, { text: "TWO", at_us: 11_000_000, now: null }]);
  // They stay with later changes until they are discarded.
  assert.equal(restoreEdits(review([]), { unplaced }).unplaced.length, 2);
});

test("a caption with a new id is found by its time and old text", () => {
  const kept = typed(review([group("a", "one", 500_000)]), { a: "ONE" });
  const moved = review([group("z", "one", 1_500_000)], { sequence: { reviewed_cut: { source: { start_us: 9_000_000, end_us: 20_000_000 } } } });
  assert.deepEqual(restoreEdits(moved, kept).edits.text, { z: "ONE" });
});

test("sizes and colours belong to the look they were chosen for", () => {
  const value = review([group("a", "one", 0)]), kept = typed(value, {}, { style: { size: "90" } });
  const other = review([group("a", "one", 0)]); other.captions.style = { ...other.captions.style, look: "big-yellow" };
  assert.deepEqual(restoreEdits(other, kept).edits.style, {});
});

test("changes are kept for each clip, old ones make room, and damaged entries are ignored", () => {
  const storage = memory();
  for (let index = 0; index < 45; index++) writeKept("job", "clip" + index, { clipRate: "5/4" }, storage, index);
  assert.equal(storage.length, 40);
  assert.equal(readKept("job", "clip0", storage), null);
  assert.deepEqual(readKept("job", "clip44", storage).edits, { clipRate: "5/4" });
  writeKept("job", "clip44", null, storage);
  assert.equal(readKept("job", "clip44", storage), null);
  storage.setItem("clipr:review-edits:job:source", '{"at":1,"edits":{"text":[{"id":1}]}}');
  assert.equal(readKept("job", null, storage), null);
  assert.equal(readKept("job", "x", null), null);
});
