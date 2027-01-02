import test from "node:test";
import assert from "node:assert/strict";
import { checked } from "./projectClient.js";
import { createJobClient } from "./jobClient.js";
import { batchRequest, fromIndia, previewSlots, toIndia } from "./features/clips/publishing.js";
import { answers, forPlatform, notReady, placeProblem, postMissing, similarText, startTitle, titleProblem } from "./features/clips/clipPosts.js";
import { captionText, chosenCaption, cleanHashtags, entrySource, fitsDescription, hasWritten, keepHashtags, lastHashtags, nextPosts, queueDestinations, queueMissing, reelCaption, reelPermalink, shortLink, youtubeLimit } from "./features/clips/instagramQueue.js";

function fields() {
  const data = new FormData();
  for (const [key, value] of Object.entries({ youtube: "private-identity", instagram: "creator",
    interval: "60", title: "Private title", description: "Sample", reel_caption: "Test caption", language: "en",
    visibility: "private", synthetic: "no", kids: "yes", review: "on", rights: "on", confirmed: "on" })) data.set(key, value);
  return data;
}

test("IST schedule crosses midnight independently of the browser timezone", () => {
  const start = "2026-12-24T23:45";
  assert.equal(fromIndia(start), "2026-12-24T18:15:00.000Z");
  assert.equal(toIndia(fromIndia(start)), start);
  assert.deepEqual(previewSlots(start, 30, 2), ["24 Dec, 23:45", "25 Dec, 00:15"]);
  assert.deepEqual(previewSlots("", 60), ["When ready", "+1 h", "+2 h", "+3 h", "+4 h"]);
  assert.deepEqual(previewSlots("", 0), []);
});

test("Instagram captions preserve emoji, line breaks and spacing, and require intentional blank text", () => {
  const exact = "🌊\n\nCoast #Weekend  ";
  assert.equal(reelCaption(exact, false).reel_caption, exact);
  assert.equal(reelCaption("🎞️".repeat(1100), false).reel_caption.length, 3300);
  assert.equal(reelCaption("", true).without_caption, true);
  for (const value of [" ", "a\tb", "a<b", "#a #b #c #d #e #f", "🌊".repeat(2201)]) {
    assert.throws(() => reelCaption(value, false));
  }
  assert.throws(() => reelCaption("caption", true));
});

test("Instagram queue accepts shared and numbered captions and validates every entry", () => {
  const captions = ["First", "Second 🎞️\n #Clip", "", "Fourth", "Fifth"].map(text => reelCaption(text, !text));
  const request = metadata => checked("InstagramQueueRequest", {
    schema_version: 1, expected_revision: 1, idempotency_key: "link", source_url: "https://youtu.be/AbCdEfGhI_1",
    consent: { account: { platform: "instagram", account_id: "creator" }, confirmed: true,
      rights_confirmed: true, interval_minutes: 60, metadata },
  });
  for (const metadata of [captions[0], captions.slice(0, 4), captions]) {
    assert.deepEqual(request(metadata).consent.metadata, metadata);
  }
  for (const metadata of [[], [...captions, captions[0]], [captions[0], {}]]) {
    assert.throws(() => request(metadata));
  }
});

test("Clipr writes the captions that nobody typed, and the contract knows them", () => {
  const written = { written_by: "clipr", visibility: "public" }, metadata = (draft, byClipr = true) => chosenCaption(draft, { byClipr }).metadata;
  for (const draft of [undefined, {}, { text: " \n" }]) assert.deepEqual(metadata(draft), written);
  assert.deepEqual(metadata({ text: "My words" }), reelCaption("My words", false));
  assert.deepEqual(metadata({ text: "kept for later", blank: true }), reelCaption("", true));
  assert.equal(metadata({}, false), undefined);
  assert.match(chosenCaption({ text: "a<b" }, { byClipr: true }).error, /angle brackets/u);
  assert.match(chosenCaption({ text: "🌊".repeat(1500) }, { byClipr: true, toYouTube: true }).error, /YouTube description/u);
  assert.ok(!chosenCaption({}, { byClipr: true, toYouTube: true }).error);
  const consent = { account: { platform: "instagram", account_id: "creator" }, confirmed: true, rights_confirmed: true, interval_minutes: 60 };
  for (const captions of [written, [written, reelCaption("Mine", false), reelCaption("", true)]]) {
    const request = checked("InstagramQueueRequest", { schema_version: 1, expected_revision: 1, idempotency_key: "link",
      source_url: "https://youtu.be/AbCdEfGhI_1", consent: { ...consent, metadata: captions } });
    assert.equal(hasWritten(request.consent.metadata), true);
  }
  assert.equal(hasWritten([reelCaption("Mine", false)]), false);
  assert.match(captionText(written), /Clipr writes this/u);
  assert.equal(captionText(reelCaption("", true)), "No caption");
  assert.equal(captionText(reelCaption("Mine", false)), "Mine");
});

test("typed hashtags become clean, and repeats go", () => {
  for (const [typed, clean] of [["gaming, valorant", "#gaming #valorant"], ["#gaming #valorant", "#gaming #valorant"], ["#a#b;c\n#d", "#a #b #c #d"],
    ["Gaming gaming #GAMING", "#Gaming"], [" , # ", ""], ["", ""], ["हिन्दी, #क्लिप", "#हिन्दी #क्लिप"], ["rock-n-roll a<b 🔥", "#rocknroll #ab"],
    ["cafe\u0301 caf\u00e9", "#caf\u00e9"], ["x".repeat(150), "#" + "x".repeat(100)], ["a b c d e f", "#a #b #c #d #e #f"]]) {
    assert.equal(cleanHashtags(typed), clean);
    assert.equal(cleanHashtags(clean), clean);
  }
});

test("hashtags go below a caption, at most five in one post", () => {
  const hashtags = "#gaming #valorant", chosen = (draft, options) => chosenCaption(draft, { hashtags, ...options });
  const says = (...all) => chosen(...all).metadata.reel_caption;
  assert.equal(says({ text: "My words" }), "My words\n\n#gaming #valorant");
  assert.equal(says({ text: "My words  \n" }), "My words\n\n#gaming #valorant");
  assert.equal(says({ text: "Big #Gaming night" }), "Big #Gaming night\n\n#valorant"); // No hashtag twice.
  assert.equal(says({ text: "#valorant #gaming  " }), "#valorant #gaming  ");
  assert.equal(says({ text: "kept  " }, { hashtags: "" }), "kept  ");
  assert.deepEqual(chosen({ text: "kept for later", blank: true }).metadata, reelCaption("", true));
  assert.equal(chosen({}).metadata, undefined); // A forgotten caption is still asked for.
  assert.equal(says({}, { alone: true }), hashtags);
  const written = chosen({}, { byClipr: true }).metadata;
  assert.deepEqual(written, { written_by: "clipr", visibility: "public", hashtags });
  assert.match(captionText(written), /is finished\.\n\n#gaming #valorant$/u);
  const consent = { account: { platform: "instagram", account_id: "creator" }, confirmed: true, rights_confirmed: true, interval_minutes: 60, metadata: [written] };
  assert.ok(checked("InstagramQueueRequest", { schema_version: 1, expected_revision: 1, idempotency_key: "link", source_url: "https://youtu.be/AbCdEfGhI_1", consent }));

  const four = { text: "#a #b #c #d" }, six = "#a #b #c #d #e #f";
  assert.equal(chosen(four).metadata, undefined);
  assert.equal(chosen(four, { number: 2 }).hashtagError, "Use up to five hashtags in one post. The caption of clip 2 already has 4, which makes 6.");
  assert.equal(chosen({ text: "Hi" }, { hashtags: six }).hashtagError, "Use up to five hashtags. These are 6.");
  assert.equal(chosen({}, { hashtags: six, byClipr: true }).hashtagError, "Use up to five hashtags. These are 6.");
  assert.equal(chosen({ blank: true }, { hashtags: six }).hashtagError, undefined);
  assert.match(chosen({ text: "a<b" }).error, /angle brackets/u);
  assert.match(chosen({ text: "x".repeat(2195) }).error, /With your hashtags it is longer/u);
  assert.match(chosen({ text: "🌊".repeat(1246) }, { toYouTube: true }).error, /YouTube description/u);

  const good = { destination: "instagram", instagram: {}, short: {}, rights: true };
  const problem = queueMissing({ ...good, captions: [chosen({ text: "Hi" }), chosen(four, { number: 2 })] });
  assert.equal(problem.find, "[name=hashtags]");
  assert.match(problem.text, /clip 2 already has 4/u);
  assert.equal(queueMissing({ ...good, captions: [chosen(four), chosen({ text: "" })] }).find, "[data-caption='2']");
  const check = { problem: null, similar: [], youtube: {} }, clip = { ...good, check, title: "", again: {}, youtube: {} };
  assert.equal(postMissing({ ...clip, captions: [chosen(four)] }).find, "[name=hashtags]");
});

test("the browser remembers the last hashtags", () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) };
  assert.equal(lastHashtags(storage), "");
  keepHashtags("#gaming #valorant", storage);
  assert.equal(lastHashtags(storage), "#gaming #valorant");
  keepHashtags("", storage);
  assert.equal(lastHashtags(storage), "");
  saved.set("clipr:hashtags", "{broken");
  assert.equal(lastHashtags(storage), "");
  assert.equal(lastHashtags(null), "");
});

test("queue consent covers Instagram, YouTube or both and requires a destination", () => {
  const instagram = { platform: "instagram", account_id: "creator", display_name: "Creator" };
  const youtube = { platform: "youtube", account_id: "channel", display_name: "Channel" };
  const short = { visibility: "public", kids: "no", synthetic: "no" };
  const request = consent => checked("InstagramQueueRequest", { schema_version: 1, expected_revision: 1,
    idempotency_key: "link", source_url: "https://youtu.be/AbCdEfGhI_1", consent: { ...consent, confirmed: true,
      rights_confirmed: true, interval_minutes: 60, metadata: reelCaption("Caption", false) } }).consent;
  const both = request(queueDestinations("both", instagram, youtube, short));
  assert.deepEqual(both.youtube, { account: { platform: "youtube", account_id: "channel" }, visibility: "public",
    made_for_kids: false, contains_synthetic_media: false });
  assert.equal(both.account.account_id, "creator");
  assert.equal(request(queueDestinations("youtube", instagram, youtube, short)).account, undefined);
  assert.equal(request(queueDestinations("instagram", instagram, undefined, short)).youtube, undefined);
  assert.equal(fitsDescription("🌊".repeat(1250)), true);
  assert.equal(fitsDescription("🌊".repeat(1251)), false);
  assert.equal(shortLink("https://www.youtube.com/shorts/short-001"), "https://www.youtube.com/shorts/short-001");
  assert.equal(shortLink("https://www.youtube.com.evil.invalid/shorts/a"), null);
});

test("posted Reel links use the Instagram origin and a Reel path", () => {
  assert.equal(reelPermalink("https://www.instagram.com/reel/Fixture_7/?igsh=fixture"),
    "https://www.instagram.com/reel/Fixture_7/");
  assert.equal(reelPermalink("https://www.instagram.com.evil.invalid/reel/Fixture_7/"), null);
  assert.equal(reelPermalink("https://www.instagram.com/accounts/login/"), null);
});

test("opt-in requires accounts, rights and explicit confirmation and matches the generated contract", () => {
  for (const key of ["rights", "confirmed", "kids", "synthetic"]) {
    const data = fields();
    data.delete(key);
    assert.throws(() => batchRequest(data));
  }
  const data = fields();
  const request = batchRequest(data);
  checked("PublishingRequest", request);
  assert.equal(request.simulation.metadata.made_for_kids, true);
  assert.equal(request.simulation.review_first, true);
  data.delete("review");
  data.delete("youtube");
  const reel = batchRequest(data);
  assert.equal(reel.simulation.metadata.visibility, "public");
  assert.equal(reel.simulation.review_first, false);
  assert.equal(reel.destinations.length, 1);
  data.delete("instagram");
  assert.throws(() => batchRequest(data));
});

test("only the same publishing consent reuses a retry key, with no text or account in storage", async t => {
  let stored;
  const requests = [];
  const client = createJobClient(() => {}, { scope: "/process", projectId: "a".repeat(32), clientId: "browser",
    storage: { getItem: () => stored, setItem: (_, value) => { stored = value; } },
    projectClient: { createCreation: async (_, body) => {
      requests.push(body);
      throw Object.assign(new Error("Busy"), { status: 429 });
    } } });
  t.after(() => client.dispose());
  const data = fields();
  const submit = () => client.submitProject(2, undefined, undefined, undefined, undefined, batchRequest(data));
  await submit();
  await submit();
  assert.doesNotMatch(stored, /private-identity|Private title|Test caption/);
  data.set("interval", "45");
  await submit();
  await client.submitProject(2);
  assert.deepEqual(requests[0], requests[1]);
  assert.notEqual(requests[1].idempotency_key, requests[2].idempotency_key);
  assert.notEqual(requests[2].idempotency_key, requests[3].idempotency_key);
  assert.equal(requests[3].publishing, undefined);
});

test("a clip is offered for posting only when the shown version is ready and the chosen place takes it", () => {
  assert.equal(notReady({ state: "ready" }), null);
  assert.match(notReady({ state: "running" }), /still being made/u);
  assert.match(notReady({ state: "unscheduled" }), /no MP4 yet/u);
  const check = { problem: "too_short", youtube: { problem: "not_vertical" } };
  assert.match(placeProblem(check, "instagram"), /at least 3 seconds/u);
  assert.match(placeProblem(check, "youtube"), /vertical or square/u);
  assert.equal(placeProblem({ problem: null, youtube: {} }, "youtube"), null);
});

test("a Short gets a title that YouTube takes", () => {
  assert.equal(startTitle(" Who <won>\nthe race? "), "Who won the race?");
  assert.equal(startTitle("x".repeat(120)).length, 100);
  assert.equal(startTitle("🏁".repeat(60)), "🏁".repeat(50));
  for (const title of ["Who won? 🏁", "x".repeat(100), "🏁".repeat(50)]) assert.equal(titleProblem(title), null);
  for (const [title, text] of [[" ", /Write a title/], ["x".repeat(101), /It has 101/], ["🏁".repeat(51), /It has 102/], ["a<b", /angle brackets/]]) assert.match(titleProblem(title), text);
});

test("the first missing answer for one clip is named, separately for each place", () => {
  const seen = (version, count = 0, problem = null) => ({ problem, similar: Array(count).fill({}), similar_version: version });
  const check = { ...seen("one"), youtube: seen("two") }, accounts = { instagram: {}, youtube: {} };
  const caption = text => { try { return { text, metadata: reelCaption(text, false) }; } catch (error) { return { text, error: text && error.message }; } };
  const good = { check, ...accounts, destination: "both", short: { kids: "no", synthetic: "no" }, title: "Title", again: {}, captions: [caption("Hi")], rights: true };
  const missing = change => postMissing({ ...good, ...change });
  const twice = { ...seen("one", 1), youtube: seen("two", 2) };
  assert.equal(missing({}), null);
  for (const [change, find, text] of [
    [{ loading: true }, "[name=post-destination]", /being checked/], [{ youtube: undefined }, "[name=post-destination]", /Connect your YouTube channel/],
    [{ check: { ...check, youtube: seen("two", 0, "too_long") } }, "[name=post-destination]", /shorter than 3 minutes. Choose only the other place/],
    [{ check: { ...seen("one", 0, "expired"), youtube: seen("two", 0, "expired") } }, "[name=post-destination]", /from the saved video.$/],
    [{ check: twice }, "[name=again-instagram]", /on Instagram a second time/], [{ check: twice, again: { instagram: "one" } }, "[name=again-youtube]", /on YouTube a second time/],
    [{ check: twice, again: { instagram: "one", youtube: "older" } }, "[name=again-youtube]", /YouTube/],
    [{ short: { kids: "", synthetic: "" }, title: "" }, "[name=post-kids]", /this Short is made for kids/], [{ short: { kids: "no", synthetic: "" } }, "[name=post-synthetic]", /this Short shows/],
    [{ title: "", captions: [caption("")] }, "[name=post-title]", /Write a title/], [{ captions: [caption("")], rights: false }, "[data-caption='1']", /Write a caption/],
    [{ rights: false }, "[name=post-rights]", /publish this clip/],
  ]) {
    const problem = missing(change);
    assert.equal(problem?.find, find);
    assert.match(problem.text, text);
  }
  // Earlier Shorts, a Short's problems and its title do not matter for Instagram, and the other way round.
  assert.equal(missing({ destination: "instagram", title: "", youtube: undefined, check: { ...check, youtube: seen("two", 1, "too_long") } }), null);
  assert.equal(missing({ destination: "youtube", instagram: undefined, check: { ...seen("one", 1, "too_short"), youtube: seen("two") } }), null);
});

test("earlier posts of the same moment are named, and every answer that changes something asks first", () => {
  const post = { sequence: 7, clip_number: 2, at: "2026-12-31T06:30:00Z" }, format = () => "31 Dec, 12:00";
  assert.equal(similarText({ ...post, state: "published" }, format), "Posted 31 Dec, 12:00 IST (#7, clip 2)");
  assert.match(similarText({ ...post, state: "unclear" }, format), /no clear answer/u);
  assert.deepEqual(Object.keys(answers).filter(key => !answers[key].confirm), ["check"]);
  const check = { state: "ready", media_asset_id: "a".repeat(32), similar_version: "b".repeat(64),
    similar: [{ ...post, state: "scheduled" }], next_slot: post.at };
  assert.equal(checked("ClipPostCheck", check), check);
  const both = { ...check, youtube: { similar: [], similar_version: "c".repeat(64), problem: "not_vertical" } };
  assert.equal(checked("ClipPostCheck", both), both);
  assert.throws(() => checked("ClipPostCheck", { ...check, similar: [{ ...post, state: "gone" }] }));
});

test("Queue questions name the place the post goes to", () => {
  const text = answers.missing.confirm + " " + answers.posted.label;
  assert.equal(forPlatform(text, "instagram"), text);
  assert.equal(forPlatform("Instagram gave no clear answer. The next Reels wait for this Reel.", "youtube"),
    "YouTube gave no clear answer. The next Shorts wait for this Short.");
});

test("the first missing answer is named, with the field to go to", () => {
  const instagram = { platform: "instagram" }, youtube = { platform: "youtube" }, caption = text => {
    try { return { text, metadata: reelCaption(text, false) }; } catch (error) { return { text, error: text && error.message }; }
  };
  const good = { destination: "both", instagram, youtube, short: { kids: "no", synthetic: "no" }, captions: [caption("Hi")], rights: true };
  const missing = change => queueMissing({ ...good, ...change });
  assert.equal(missing({}), null);
  for (const [change, find, text] of [
    [{ loading: true }, "[name=refresh-accounts]", /still being checked/], [{ error: "Renew the owner session." }, "[name=refresh-accounts]", /Renew the owner session/],
    [{ instagram: undefined }, "[name=post-destination]", /Connect Instagram, or choose YouTube Shorts only/],
    [{ instagram: undefined, destination: "instagram", youtube: undefined }, "[name=post-destination]", /^Connect Instagram, then refresh/],
    [{ youtube: undefined }, "[name=post-destination]", /Connect your YouTube channel, or choose Instagram Reels only/],
    [{ short: { kids: "", synthetic: "" } }, "[name=post-kids]", /made for kids/], [{ short: { kids: "no", synthetic: "" } }, "[name=post-synthetic]", /altered or synthetic/],
    [{ captions: [caption("")] }, "[data-caption='1']", /^Write a caption, or tick "Post without a caption"/],
    [{ captions: [caption("Hi"), caption(" ")] }, "[data-caption='2']", /caption for clip 2, or tick "Post clip 2 without/],
    [{ captions: [caption("a<b")] }, "[data-caption='1']", /angle brackets/],
    [{ captions: [caption("🌊".repeat(1500))] }, "[data-caption='1']", /YouTube description/],
    [{ captions: [chosenCaption({}, { byClipr: true }), caption("a<b")] }, "[data-caption='2']", /angle brackets/],
    [{ rights: false }, "[name=post-rights]", /rights/],
  ]) {
    const problem = missing(change);
    assert.equal(problem?.find, find);
    assert.match(problem.text, text);
  }
  assert.equal(missing({ captions: [chosenCaption({}, { byClipr: true })] }), null);
  // What only YouTube asks is not asked for Instagram.
  assert.equal(missing({ destination: "instagram", youtube: undefined, short: { kids: "", synthetic: "" }, captions: [caption("🌊".repeat(1500))] }), null);
  assert.equal(missing({ destination: "youtube", instagram: undefined }), null);
});

test("a queue entry shows its site, link and part", () => {
  const id = "01a2c408-c5d8-7399-a5ae-94aa744f8f2f";
  assert.deepEqual(entrySource({ video_id: "AbCdEfGhI_1" }), { name: "YouTube", url: "https://www.youtube.com/watch?v=AbCdEfGhI_1", label: "AbCdEfGhI_1", part: null });
  assert.deepEqual(entrySource({ video_id: "twitch:123", source: { site: "twitch", url: "https://www.twitch.tv/videos/123", start_seconds: 0, end_seconds: 60 } }),
    { name: "Twitch", url: "https://www.twitch.tv/videos/123", label: "twitch.tv/videos/123", part: "0:00:00 to 0:01:00" });
  assert.deepEqual(entrySource({ video_id: "kick:" + id, source: { site: "kick", url: `https://kick.com/xqc/videos/${id}` } }),
    { name: "Kick", url: `https://kick.com/xqc/videos/${id}`, label: `kick.com/xqc/videos/${id}`, part: null });
  assert.equal(entrySource({ video_id: "AbCdEfGhI_1", source: { site: "youtube", url: "https://www.youtube.com/watch?v=AbCdEfGhI_1", start_seconds: 5, end_seconds: 9 } }).label, "AbCdEfGhI_1");
  // Nothing but a known video address becomes a link.
  assert.equal(entrySource({ video_id: "twitch:1", source: { site: "twitch", url: "javascript:alert(1)" } }).url, null);
});

const at = hour => `2027-01-02T${hour}:00Z`, clock = value => value.slice(11, 16);
const post = (platform, state, due, more) => ({ platform, state, reason: null, scheduled_at: at(due), next_attempt: null, ...more });
const refused = (due, next = due) => post("youtube", "retrying", due, { reason: "quota_exhausted", next_attempt: at(next) });

test("the queue shows one time while the accounts share it, and each its own when they do not", () => {
  const next = (...reels) => nextPosts(reels, clock);
  assert.equal(next(post("instagram", "queued", "09:26"), post("youtube", "queued", "09:26")), "Next post at 09:26");
  assert.equal(next(post("youtube", "queued", "17:19"), post("youtube", "queued", "16:19")), "Next post at 16:19");
  assert.equal(next(refused("16:19"), post("instagram", "published", "08:26"), post("instagram", "queued", "10:26"), post("instagram", "queued", "09:26")),
    "Next on Instagram at 09:26 · Next on YouTube at 16:19");
  assert.equal(next(refused("08:26", "16:19")), "Next post at 16:19");
  assert.equal(next(refused("16:19", "08:26")), "Next post at 16:19");
  for (const state of ["published", "failed", "cancelled", "needs_review"]) assert.equal(next(post("youtube", state, "09:26")), null);
  assert.equal(next(), null);
});

test("a YouTube limit is said once, with the next try, and Instagram is only said to continue when it does", () => {
  const entry = (reels, account_connected = true) => ({ account_connected, reels }), said = (...entries) => youtubeLimit(entries, clock);
  const limited = "YouTube’s limit is reached, next try at 16:19.";
  assert.equal(said(entry([refused("16:19")]), entry([post("instagram", "queued", "09:26")])), `${limited} Instagram continues.`);
  assert.equal(said(entry([refused("20:00"), refused("08:26", "16:19")])), limited);
  for (const state of ["published", "paused", "needs_review"]) assert.equal(said(entry([refused("16:19"), post("instagram", state, "09:26")])), limited);
  assert.equal(said(entry([refused("16:19"), post("instagram", "needs_review", "09:26"), post("instagram", "queued", "10:26")])), limited);
  assert.equal(said(entry([refused("16:19")], false)), null);
  assert.equal(said(entry([post("youtube", "queued", "16:19"), post("youtube", "retrying", "16:19", { reason: "provider_unavailable", next_attempt: at("16:20") }),
    post("youtube", "failed", "16:19", { reason: "youtube_limit" })])), null);
  assert.equal(said(), null);
});
