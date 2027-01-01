import assert from "node:assert/strict";
import test from "node:test";
import { matchesClipSource } from "./features/clips/clipStyles.js";

const video = "https://www.youtube.com/watch?v=AbCdEfGhI_1";
const part = { part_start_seconds: 7200, part_end_seconds: 14400 };

test("a saved result belongs to the same video and the same part of it", () => {
  const same = (draft, url) => matchesClipSource({ url: video, ...draft }, { url });
  assert.ok(same({}, video));
  assert.ok(same({ url: "https://youtu.be/AbCdEfGhI_1?t=5" }, video));
  assert.ok(same({ url: `${video}#t=120` }, video));
  assert.ok(same(part, `${video}#t=7200-14400`));
  assert.ok(same({ url: `${video}#t=7200-14400` }, `${video}#t=7200-14400`));
  assert.ok(same({ url: `${video}#t=1-2`, ...part }, `${video}#t=7200-14400`));
  assert.ok(same({ part_end_seconds: 60 }, `${video}#t=0-60`));
  assert.ok(!same({}, `${video}#t=7200-14400`));
  assert.ok(!same(part, video));
  assert.ok(!same({ ...part, part_end_seconds: 14401 }, `${video}#t=7200-14400`));
  assert.ok(!same({ part_start_seconds: 7200 }, `${video}#t=7200-14400`));
  const stream = "https://www.twitch.tv/videos/2960555530";
  assert.ok(same({ url: "https://twitch.tv/videos/2960555530?t=5s", ...part }, `${stream}#t=7200-14400`));
  assert.ok(!same({ url: "https://twitch.tv/videos/2960555531" }, stream));
  assert.ok(!same({ url: stream }, video));
  const kick = "https://kick.com/xqc/videos/01a2c408-c5d8-7399-a5ae-94aa744f8f2f";
  assert.ok(same({ url: "https://www.kick.com/xQc/videos/01a2c408-c5d8-7399-a5ae-94aa744f8f2f?t=5", ...part }, `${kick}#t=7200-14400`));
  assert.ok(!same({ url: kick }, `${kick}#t=7200-14400`));
  assert.ok(!same({ url: "https://youtu.be/Different_1", ...part }, `${video}#t=7200-14400`));
});
