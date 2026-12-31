import test from "node:test";
import assert from "node:assert/strict";
import { checked } from "./projectClient.js";
import { createJobClient } from "./jobClient.js";
import { batchRequest, fromIndia, previewSlots, toIndia } from "./features/clips/publishing.js";
import { fitsDescription, queueDestinations, reelCaption, reelPermalink, shortLink } from "./features/clips/instagramQueue.js";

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
