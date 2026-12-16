import test from "node:test";
import assert from "node:assert/strict";
import { activeGroupIndex, activeWordIds, captionVtt, formatTime, outputTimeUs, secondsToUs, sourceClocks, sourceSeekOptions } from "./playbackTiming.js";

const span = (start_us, end_us) => ({ start_us, end_us });
const first = { id: "first", text: "Go, go!", timeline: span(100003, 650009), word_ids: ["occurrence-1", "occurrence-2"],
  words: [{ id: "occurrence-1", text: "Go,", timeline: span(100003, 250001) }, { id: "occurrence-2", text: "go!", timeline: span(500007, 650009) }] };
const phrase = { id: "phrase", text: "The next phrase", timeline: span(900011, 1300017), word_ids: [], words: [] };

test("browser seconds convert at one boundary and never expose the encoded padded tail as source content", () => {
  assert.equal(secondsToUs(.100003, 1_000_000), 100003);
  assert.equal(secondsToUs(.1000036, 1_000_000), 100004);
  assert.equal(secondsToUs(1.04, 973469), 973469);
  for (const value of [NaN, Infinity, -1, undefined]) assert.equal(secondsToUs(value, 973469), 0);
});

test("absolute clock labels retain millisecond precision without cumulative rounding", () => {
  assert.equal(formatTime(100003), "00:00.100");
  assert.equal(formatTime(3_661_999_999), "01:01:01.999");
  assert.equal(formatTime(120_000_000), "02:00.000");
  for (const value of [-1, 1.5, NaN, undefined]) assert.equal(formatTime(value), "—");
});

test("caption synchronization uses half-open measured intervals and leaves pauses unselected", () => {
  const groups = [first, phrase];
  for (const time of [0, 100002, 650009, 850000, 1300017]) assert.equal(activeGroupIndex(groups, time), -1);
  assert.equal(activeGroupIndex(groups, 100003), 0);
  assert.equal(activeGroupIndex(groups, 650008), 0);
  assert.equal(activeGroupIndex(groups, 900011), 1);
  assert.deepEqual([...activeWordIds(first, 100003)], ["occurrence-1"]);
  assert.deepEqual([...activeWordIds(first, 500007)], ["occurrence-2"]);
  assert.equal(activeWordIds(first, 400000).size, 0);
  assert.equal(activeWordIds(phrase, 1_000_000).size, 0);
});

test("overlapping timed words retain their occurrence identities", () => {
  const overlapping = { words: [{ id: "one", timeline: span(0, 100) }, { id: "two", timeline: span(50, 200) }] };
  assert.deepEqual([...activeWordIds(overlapping, 50)], ["one", "two"]);
  assert.deepEqual([...activeWordIds(overlapping, 100)], ["two"]);
});

const item = (id, asset_id, source, timeline) => ({ id, asset_id, source, timeline });
test("source and sequence clocks honor nonzero cuts and switch sources exactly at an edit boundary", () => {
  const manifest = { sequence: { duration_us: 1_000_000, items: [item("one", "source", span(10_000_003, 10_500_003), span(0, 500000)),
    item("two", "other", span(200001, 700001), span(500000, 1_000_000))], audio: [] },
  sources: [{ asset_id: "source", duration_us: 20_000_000 }, { asset_id: "other", duration_us: 2_000_000 }], loop_asset_ids: [] };
  assert.deepEqual(sourceClocks(manifest, 100003), [{ label: "Source", assetId: "source", timeUs: 10_100_006, loop: false }]);
  assert.equal(sourceClocks(manifest, 500000)[0].timeUs, 200001);
  assert.equal(sourceClocks(manifest, 1_000_000)[0].timeUs, 700001);
  assert.deepEqual(sourceClocks(manifest, 1_000_001), []);
});

test("looping backgrounds show the source loop while narration retains its independent clock", () => {
  const manifest = { sequence: { duration_us: 2_000_000, items: [item("one", "background", span(0, 2_000_000), span(0, 2_000_000))],
    audio: [{ ...item("voice", "audio", span(123, 2_000_123), span(0, 2_000_000)), role: "narration" }] },
    sources: [{ asset_id: "background", duration_us: 600000 }, { asset_id: "audio", duration_us: 3_000_000 }], loop_asset_ids: ["background"] };
  assert.deepEqual(sourceClocks(manifest, 600000), [{ label: "Source", assetId: "background", timeUs: 0, loop: true },
    { label: "Narration", assetId: "audio", timeUs: 600123, loop: false }]);
  assert.equal(sourceClocks(manifest, 1_700_003)[0].timeUs, 500003);
});

test("accelerated playback seeks on the output clock and clamps the last encoded frame to the source cut", () => {
  const manifest = { clip_rate: "3/2", output_duration_us: 20_033_334, sequence: { duration_us: 30_000_001,
    items: [item("cut", "source", span(10_000_000, 40_000_001), span(0, 30_000_001))], audio: [] },
  sources: [{ asset_id: "source", duration_us: 50_000_000 }], loop_asset_ids: [] };
  assert.equal(outputTimeUs(manifest, manifest.sequence.duration_us), 20_000_001);
  assert.equal(sourceClocks(manifest, 5_000_000)[0].timeUs, 17_500_000);
  assert.equal(sourceClocks(manifest, 20_030_000)[0].timeUs, 40_000_001);
  assert.deepEqual(sourceClocks(manifest, 20_033_335), []);
  assert.deepEqual(sourceSeekOptions(manifest, "source", 17_500_001), [{ itemId: "cut", timeUs: 5_000_001 }]);
});

test("still images have no invented source clock and narration remains seekable", () => {
  const manifest = { sequence: { duration_us: 1_000_000, items: [item("image", "visual", null, span(0, 1_000_000))],
    audio: [{ ...item("voice", "audio", span(0, 1_000_000), span(0, 1_000_000)), role: "narration" }] },
    sources: [{ asset_id: "visual" }, { asset_id: "audio", duration_us: 1_000_000 }], loop_asset_ids: [] };
  assert.deepEqual(sourceClocks(manifest, 250001), [{ label: "Narration", assetId: "audio", timeUs: 250001, loop: false }]);
});

test("a reused source returns explicit sequence occurrences instead of silently choosing the first", () => {
  const manifest = { sequence: { items: [item("first", "source", span(10, 20), span(0, 10)), item("second", "source", span(10, 20), span(10, 20))] }, loop_asset_ids: [] };
  assert.deepEqual(sourceSeekOptions(manifest, "source", 15), [{ itemId: "first", timeUs: 5 }, { itemId: "second", timeUs: 15 }]);
  assert.deepEqual(sourceSeekOptions(manifest, "source", 20), []);
  assert.deepEqual(sourceSeekOptions(manifest, "source", 1.5), []);
});

test("WebVTT retains pauses, coarse phrases and repeated-word highlights without redistributing timing", () => {
  const result = captionVtt({ groups: [first, phrase] });
  assert.match(result, /00:00:00\.100 --> 00:00:00\.250/u);
  assert.match(result, /<c\.active>Go,<\/c> go!/u);
  assert.match(result, /Go, <c\.active>go!<\/c>/u);
  assert.match(result, /00:00:00\.900 --> 00:00:01\.300/u);
  assert.equal((result.match(/The next phrase/gu) || []).length, 1);
  assert.match(result, /00:00:00\.250 --> 00:00:00\.500[^\n]*\nGo, go!/u);
});

test("caption content cannot create WebVTT tags, timestamps or extra cues", () => {
  const malicious = { ...phrase, text: '<script> & arrow -->\n\n00:00:00.000 --> 00:01:00.000' };
  const result = captionVtt({ groups: [malicious] });
  assert.match(result, /&lt;script&gt; &amp; arrow --&gt;/u);
  assert.equal((result.match(/ --> /gu) || []).length, 1);
  assert.equal(result.split("\n\n").length, 2);
});
