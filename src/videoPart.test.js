import assert from "node:assert/strict";
import test from "node:test";
import { clockText, createVideoLengths, draftPart, limitText, needsPart, parseTime, partEdit, partProblem, queueLinkProblem, sourceLink, sourceTimes, linkedVideo, linkProblem, linkWords } from "./features/clips/videoPart.js";

const video = "https://www.youtube.com/watch?v=AbCdEfGhI_1";

test("times are read as people write them, and shown as a clock", () => {
  for (const [text, seconds] of [["1:30:00", 5400], ["90:00", 5400], [" 0:45 ", 45], ["0", 0], ["0:00", 0], ["10:48:09", 38889], ["01:02:03", 3723],
    ["", undefined], ["  ", undefined]]) assert.equal(parseTime(text), seconds, text);
  for (const text of ["90", "1:75:00", "1:5:00", "1:30:60", "1h", "-1:00", "1:30:00:00", "1.5", "١:٣٠"]) assert.equal(parseTime(text), null, text);
  for (const [seconds, text] of [[0, "0:00:00"], [5400, "1:30:00"], [38889.9, "10:48:09"]]) assert.equal(clockText(seconds), text);
  assert.deepEqual([10800, 3600, 9000].map(limitText), ["3 hours", "1 hour", "2:30:00"]);
});

test("the part comes from the draft's fields, or from its link", () => {
  assert.equal(draftPart({ url: video }), null);
  assert.equal(draftPart({ url: video + "#t=120" }), null);
  assert.deepEqual(draftPart({ url: video + "#t=1-2" }), { start: 1, end: 2 });
  assert.deepEqual(draftPart({ url: video + "#t=1-2", part_end_seconds: 60 }), { start: undefined, end: 60 });
  // A change leaves only one place that names the part, and the whole video leaves none.
  assert.deepEqual(partEdit({ url: video + "#t=1-2" }, { start: 5, end: 9 }), { part_start_seconds: 5, part_end_seconds: 9, url: video });
  assert.deepEqual(partEdit({ url: video, part_start_seconds: 5 }, null), { part_start_seconds: undefined, part_end_seconds: undefined });
});

test("a clip of a part shows where it is in the whole video", () => {
  const clip = { start_us: 20_000_000, end_us: 27_500_000 }, chosen = { start_seconds: 7200, end_seconds: 14400 };
  assert.equal(sourceTimes(clip), "Source 00:20.000 – 00:27.500");
  assert.equal(sourceTimes(clip, { ...chosen, start_us: 7_196_000_000 }), "In the whole video 02:00:16.000 – 02:00:23.500");
  // The real start of an uploaded part is not known.
  assert.equal(sourceTimes(clip, chosen), "In the whole video about 02:00:20.000 – 02:00:27.500");
});

test("only links to one video have an identity", () => {
  for (const url of [video, "https://youtu.be/AbCdEfGhI_1?t=5", "https://m.youtube.com/live/AbCdEfGhI_1", video + "#t=1-2"]) assert.deepEqual(linkedVideo(url), { site: "youtube", name: "YouTube", url: video });
  for (const url of ["", "AbCdEfGhI_1", "https://www.youtube.com/@channel", "https://youtu.be/short", "https://example.com/watch?v=AbCdEfGhI_1"]) assert.equal(linkedVideo(url), null);
  const stream = "https://www.twitch.tv/videos/2960555530";
  for (const url of [stream, " https://twitch.tv/videos/2960555530/?t=1h2m ", "http://m.twitch.tv/videos/2960555530", stream + "#t=1-2"]) {
    assert.deepEqual(linkedVideo(url), { site: "twitch", name: "Twitch", url: stream });
  }
  for (const url of ["https://www.twitch.tv/monstercat", "https://clips.twitch.tv/2960555530", "https://www.twitch.tv/videos/0", "https://www.twitch.tv/videos/12a",
    "https://www.twitch.tv/videos/2960555530/x", "https://a@twitch.tv/videos/2960555530", "https://twitch.tv:443/videos/2960555530", "https://eviltwitch.tv/videos/2960555530"]) {
    assert.equal(linkedVideo(url), null, url);
  }
});

test("a Kick link names its channel and recording", () => {
  const id = "01a2c408-c5d8-7399-a5ae-94aa744f8f2f", stream = `https://kick.com/xqc/videos/${id}`;
  for (const url of [stream, ` http://www.kick.com/xQc/videos/${id}/?t=60 `, `https://kick.com/xqc/videos/${id.toUpperCase()}`, stream + "#t=1-2"]) {
    assert.deepEqual(linkedVideo(url), { site: "kick", name: "Kick", url: stream });
    assert.equal(linkProblem(url), null);
  }
  for (const url of ["https://kick.com/xqc", "https://kick.com/xqc/videos", `https://kick.com/video/${id}`, `${stream}/x`, `${stream}0`, "https://kick.com/xqc?clip=clip_01GY",
    "https://kick.com/xqc/videos/123", `https://player.kick.com/xqc/videos/${id}`, `https://kick.com/x%2Fy/videos/${id}`]) {
    assert.equal(linkedVideo(url), null, url);
    assert.match(linkProblem(url), /recorded Kick stream.*Kick clips do not work/, url);
  }
  for (const url of [stream.replace("//", "//a@"), stream.replace(".com", ".com:443"), stream.replace("//", "//evil"), stream.replace(".com", ".com.evil.invalid")]) assert.equal(linkedVideo(url), null, url);
  assert.equal(linkProblem("https://evilkick.com/xqc"), null);
});

test("a Twitch link that is not a recording is explained beside the link", () => {
  for (const url of ["https://www.twitch.tv/monstercat", " https://clips.twitch.tv/abc ", "https://www.twitch.tv/videos/12a"]) assert.match(linkProblem(url), /recorded Twitch stream/, url);
  for (const url of ["", "twitch", video, "https://twitch.tv/videos/12", "https://eviltwitch.tv/x", "https://www.youtube.com/@channel"]) assert.equal(linkProblem(url), null, url);
});

test("a site that the server has switched off is neither named nor accepted", () => {
  assert.deepEqual([[], ["twitch"], ["kick"], ["twitch", "kick"]].map(off => linkWords(off).sites),
    ["YouTube, Twitch or Kick", "YouTube or Kick", "YouTube or Twitch", "YouTube"]);
  assert.equal(linkWords().example, "A YouTube video, or a recorded Twitch or Kick stream");
  assert.equal(linkWords(["kick"]).example, "A YouTube video, or a recorded Twitch stream");
  for (const url of ["https://twitch.tv/videos/12", "https://www.twitch.tv/monstercat"]) assert.match(linkProblem(url, ["twitch"]), /^Links to Twitch are switched off.*YouTube or Kick link/, url);
  assert.equal(linkProblem("https://twitch.tv/videos/12", ["kick"]), null);
  assert.equal(linkProblem(video, ["twitch", "kick"]), null);
});

test("each wrong part says what to change and where", () => {
  const limits = { seconds: 20703, longest: 10800 };
  assert.equal(partProblem({ start: 7200, end: 18000 }, limits), null);
  assert.equal(partProblem({ end: 60 }, {}), null);
  assert.equal(partProblem({ start: 20000, end: 20704 }, limits), null);
  for (const [part, find, text] of [
    [{ badStart: true, end: 60 }, "#part-start", /1:30:00 or 90:00/], [{ start: 1, badEnd: true }, "#part-end", /1:30:00 or 90:00/],
    [{ start: 60 }, "#part-end", /where the part ends/], [{ start: 60, end: 60 }, "#part-end", /after the start/],
    [{ start: 0, end: 10801 }, "#part-end", /up to 3 hours. This one is 3:00:01 long/],
    [{ start: 20000, end: 20705 }, "#part-end", /only 5:45:03 long/], [{ start: 20703, end: 20800 }, "#part-start", /only 5:45:03 long/],
  ]) {
    const problem = partProblem(part, limits);
    assert.equal(problem.find, find);
    assert.match(problem.text, text);
  }
});

test("a length is asked once, and not knowing it never stops a job", async () => {
  let calls = 0, answer = async () => ({ duration_seconds: 20703, live: false });
  const lengths = createVideoLengths((url, signal) => { calls++; return answer(url, signal); }, { timeoutMs: 20 });
  const [first, second] = await Promise.all([lengths.ask("a", video), lengths.ask("a", video)]);
  assert.deepEqual(first, { seconds: 20703, live: false });
  assert.equal(first, second);
  await lengths.ask("a", video);
  assert.equal(calls, 1);
  assert.ok(needsPart(first, 10800) && !needsPart(first, 0) && !needsPart(first, 30000) && !needsPart(undefined, 10800));

  answer = async () => { throw new Error("refused"); };
  assert.deepEqual(await lengths.ask("b", video), { failed: true });
  assert.ok(!needsPart(lengths.known("b"), 10800));
  answer = () => new Promise(() => {}); // An answer that never comes.
  assert.deepEqual(await lengths.ask("b", video), { failed: true });
  assert.equal(calls, 3);

  // A job found the video too long. That stays true when the length cannot be asked.
  lengths.tooLong("c");
  assert.ok(needsPart(lengths.known("c"), 10800));
  assert.ok(needsPart(await lengths.ask("c", video), 10800));
  lengths.tooLong("a");
  assert.equal(lengths.known("a").seconds, 20703);
});

test("a confirmed link names the chosen part, as the server compares it", () => {
  const stream = "https://www.twitch.tv/videos/123";
  assert.equal(sourceLink({ url: " https://m.twitch.tv/videos/123?t=1h ", part_start_seconds: 7200, part_end_seconds: 14400 }), stream + "#t=7200-14400");
  assert.equal(sourceLink({ url: stream, part_end_seconds: 60 }), stream + "#t=0-60");
  assert.equal(sourceLink({ url: stream + "#t=1-2" }), stream + "#t=1-2");
  assert.equal(sourceLink({ url: stream + "#t=1-2", part_start_seconds: 5, part_end_seconds: 9 }), stream + "#t=5-9");
  // A whole video keeps the link as it was written, so a repeated request stays the same one.
  assert.equal(sourceLink({ url: " https://youtu.be/AbCdEfGhI_1?t=5 " }), "https://youtu.be/AbCdEfGhI_1?t=5");
});

test("before a link is queued, every wrong link is explained", () => {
  for (const url of [video, "https://youtu.be/AbCdEfGhI_1", "https://twitch.tv/videos/12", "https://kick.com/xqc/videos/01a2c408-c5d8-7399-a5ae-94aa744f8f2f"]) assert.equal(queueLinkProblem(url), null, url);
  assert.match(queueLinkProblem(" "), /^Paste a YouTube, Twitch or Kick link here/);
  for (const url of ["hello", "https://example.com/v", "https://www.youtube.com/@channel", "https://www.youtube.com/playlist?list=PL1", "https://youtu.be/AbCdEfGhI_1?v=AbCdEfGhI_2"]) {
    assert.match(queueLinkProblem(url), /one YouTube video, or of a recorded Twitch or Kick stream/, url);
  }
  assert.match(queueLinkProblem("https://kick.com/xqc"), /recorded Kick stream/);
  assert.match(queueLinkProblem("https://twitch.tv/videos/12", ["twitch"]), /switched off/);
  assert.match(queueLinkProblem("hello", ["twitch", "kick"]), /^Use the link of one YouTube video\.$/);
});
