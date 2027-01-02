import { PROJECT_API_BASE } from "../../api/config.js";
import { checked } from "../../projectClient.js";
import { browserStorage, readStored, writeStored } from "../../submissionIdentity.js";
import { linkedVideo, partText } from "./videoPart.js";

export async function instagramApi(path, { method = "GET", body, signal = AbortSignal.timeout(30000), contract } = {}) {
  const url = new URL(`${PROJECT_API_BASE}/publishing/${path}`, location.origin);
  if (url.origin !== location.origin || url.protocol !== "https:") {
    throw new Error("Open Clipr through the HTTPS owner site to use the Instagram queue.");
  }
  const response = await fetch(url, { method, signal, cache: "no-store", credentials: "same-origin",
    redirect: "error", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || data == null) {
    const message = response.status === 401 || (response.status === 403 && data?.error?.code === "publishing_callback_invalid")
      ? "Renew the owner session and try again." : data?.error?.message || "Could not check Instagram publishing. Try again.";
    throw Object.assign(new Error(message), { status: response.status, code: data?.error?.code });
  }
  if (contract?.endsWith("[]")) {
    if (!Array.isArray(data)) throw new Error("Invalid Instagram queue response. Reload Clipr and retry.");
    return data.map(item => checked(contract.slice(0, -2), item));
  }
  return contract ? checked(contract, data) : data;
}

export async function ownerRead(load, signal) {
  try {
    return await load();
  } catch (error) {
    if (error.status !== 401 && error.code !== "publishing_callback_invalid") throw error;
    await instagramApi("session", { method: "POST", signal });
    return load();
  }
}

// Hindi vowel signs are marks (\p{M}), and a word can hold joiners.
const hashtagsIn = text => text.match(/(?<![\p{L}\p{N}_])#[\p{L}\p{N}_][\p{L}\p{N}\p{M}_\u200c\u200d]*/gu) || [];

/** What is typed in the hashtag box, as the post shows it: "gaming, Valorant" becomes "#gaming #Valorant". */
export function cleanHashtags(typed) {
  const seen = new Map();
  for (const word of typed.normalize("NFC").split(/[\s,;#]+/u)) {
    const name = [...word.replace(/[^\p{L}\p{N}\p{M}_\u200c\u200d]/gu, "").replace(/^[\p{M}\u200c\u200d]+/u, "")].slice(0, 100).join("");
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), "#" + name);
  }
  return [...seen.values()].join(" ");
}

// Remembered in this browser only.
const HASHTAGS = "clipr:hashtags";
export function lastHashtags(storage = browserStorage()) {
  const saved = readStored(storage, HASHTAGS);
  return typeof saved === "string" ? cleanHashtags(saved) : "";
}
export const keepHashtags = (hashtags, storage = browserStorage()) => writeStored(storage, HASHTAGS, hashtags);

export function reelCaption(text, blank) {
  const reel_caption = text.replace(/\r\n?/gu, "\n");
  if (blank ? Boolean(reel_caption) : !reel_caption.trim()) {
    throw new Error("Enter a Reel caption or choose to post without one.");
  }
  if ([...reel_caption].length > 2200 || /[<>\p{Cs}]|(?:(?!\n)\p{Cc})/u.test(reel_caption)) {
    throw new Error("Use up to 2,200 characters. Remove angle brackets and unsupported characters.");
  }
  if (hashtagsIn(reel_caption).length > 5) {
    throw new Error("Use up to five hashtags in the Reel caption.");
  }
  return { reel_caption, without_caption: blank, visibility: "public" };
}

// YouTube counts bytes in a description.
export const fitsDescription = text => new TextEncoder().encode(text).length <= 5000;

// Clipr fills this caption in with the clip's title, once the clip exists.
const WRITTEN = { written_by: "clipr", visibility: "public" };
export const hasWritten = metadata => [metadata].flat().some(caption => "written_by" in caption);

/**
 * One caption field. What is typed wins over a caption by Clipr. `hashtags` come from cleanHashtags and go below either,
 * but not below a post without a caption. `alone` lets them go out without a text. `number` names the clip in a message.
 */
export function chosenCaption({ text = "", blank = false } = {}, { byClipr = false, toYouTube = false, hashtags = "", alone = false, number }) {
  const own = blank || !hashtags ? [] : hashtags.split(" "), typed = Boolean(text.trim());
  const tooMany = (inText, all) => ({ text, blank, hashtagError: inText
    ? `Use up to five hashtags in one post. ${number ? `The caption of clip ${number}` : "The caption"} already has ${inText}, which makes ${all}.`
    : `Use up to five hashtags. These are ${all}.` });
  if (byClipr && !blank && !typed) {
    return own.length > 5 ? tooMany(0, own.length) : { text, blank, metadata: own.length ? { ...WRITTEN, hashtags } : WRITTEN };
  }
  try {
    let full = blank ? "" : text;
    if (own.length && (typed || alone)) {
      if (typed) reelCaption(text, false); // What is wrong with the caption itself comes first.
      const inText = hashtagsIn(text.normalize("NFC")).map(tag => tag.toLowerCase());
      const added = own.filter(tag => !inText.includes(tag.toLowerCase()));
      if (added.length && inText.length + added.length > 5) return tooMany(inText.length, inText.length + added.length);
      if (added.length) full = [typed && text.trimEnd(), added.join(" ")].filter(Boolean).join("\n\n");
      if ([...full.replace(/\r\n?/gu, "\n")].length > 2200) throw new Error("Shorten the caption. With your hashtags it is longer than 2,200 characters.");
    }
    const metadata = reelCaption(full, blank);
    return { text, blank, metadata, error: toYouTube && !fitsDescription(metadata.reel_caption) && "Shorten the caption to fit a YouTube description." };
  } catch (error) {
    return { text, blank, error: text && error.message };
  }
}

export const captionText = caption => "written_by" in caption
  ? ["Clipr writes this caption from the clip’s title when the clip is finished.", caption.hashtags].filter(Boolean).join("\n\n")
  : caption.without_caption ? "No caption" : caption.reel_caption;

export function queueDestinations(destination, instagram, youtube, short) {
  const target = account => ({ platform: account.platform, account_id: account.account_id });
  return {
    ...(destination !== "youtube" && { account: target(instagram) }),
    ...(destination !== "instagram" && { youtube: { account: target(youtube), visibility: short.visibility,
      made_for_kids: short.kids === "yes", contains_synthetic_media: short.synthetic === "yes" } }),
  };
}

/** The first answer that is missing before a link can be approved for posting, and the field it belongs to. */
export function queueMissing({ loading, error, destination, instagram, youtube, short, captions, rights }) {
  const at = (find, text) => ({ find, text });
  if (loading) return at("[name=refresh-accounts]", "Your accounts are still being checked. Try again in a moment.");
  if (error) return at("[name=refresh-accounts]", `${error} Then refresh the accounts.`);
  if (destination !== "youtube" && !instagram) return at("[name=post-destination]", youtube
    ? "Connect Instagram, or choose YouTube Shorts only." : "Connect Instagram, then refresh the accounts.");
  if (destination !== "instagram" && !youtube) return at("[name=post-destination]", "Connect your YouTube channel, or choose Instagram Reels only.");
  if (destination !== "instagram" && !short.kids) return at("[name=post-kids]", "Answer whether these Shorts are made for kids.");
  if (destination !== "instagram" && !short.synthetic) return at("[name=post-synthetic]", "Answer whether these Shorts show realistic altered or synthetic media.");
  for (const [index, { text = "", error: wrong, metadata, hashtagError }] of captions.entries()) {
    if (hashtagError) continue;
    const find = `[data-caption='${index + 1}']`, one = captions.length === 1;
    if (!metadata) return at(find, (text.trim() && wrong) || `Write a caption${one ? "" : ` for clip ${index + 1}`}, or tick "Post ${one ? "" : `clip ${index + 1} `}without a caption".`);
    if (destination !== "instagram" && !hasWritten(metadata) && !fitsDescription(metadata.reel_caption)) return at(find, "Shorten the caption to fit a YouTube description.");
  }
  const { hashtagError } = captions.find(caption => caption.hashtagError) ?? {};
  if (hashtagError) return at("[name=hashtags]", hashtagError);
  return rights ? null : at("[name=post-rights]", "Confirm that you have the rights to publish clips from this video.");
}

const names = { instagram: "Instagram", youtube: "YouTube" };
const settled = ["published", "failed", "cancelled", "needs_review"];
// A refused Short goes out at its next attempt, when that is later than its planned time.
const dueAt = ({ state, scheduled_at, next_attempt }) => state === "retrying" && Date.parse(next_attempt) > Date.parse(scheduled_at) ? next_attempt : scheduled_at;

/** The next post on each account of a link, as text: one time while they share it, otherwise each with its own. */
export function nextPosts(reels, show) {
  const next = {};
  for (const reel of reels) {
    const due = dueAt(reel);
    if (!settled.includes(reel.state) && !(Date.parse(next[reel.platform]) <= Date.parse(due))) next[reel.platform] = due;
  }
  const places = Object.keys(names).filter(place => next[place]);
  if (!places.length) return null;
  return new Set(places.map(place => Date.parse(next[place]))).size === 1 ? `Next post at ${show(next[places[0]])}`
    : places.map(place => `Next on ${names[place]} at ${show(next[place])}`).join(" · ");
}

/** What to say above the queue while YouTube refuses uploads, or null. */
export function youtubeLimit(entries, show) {
  const posts = entries.flatMap(entry => entry.account_connected ? entry.reels : []);
  const tries = posts.filter(post => post.platform === "youtube" && post.state === "retrying" && post.reason === "quota_exhausted" && post.next_attempt)
    .map(post => post.next_attempt).sort((a, b) => Date.parse(a) - Date.parse(b));
  if (!tries.length) return null;
  const reels = posts.filter(post => post.platform === "instagram").map(post => post.state);
  // A Reel that needs an answer holds up the others.
  const goesOn = !reels.includes("needs_review") && reels.some(state => !settled.includes(state) && state !== "paused");
  return `YouTube’s limit is reached, next try at ${show(tries[0])}.${goesOn ? " Instagram continues." : ""}`;
}

const siteNames = { youtube: "YouTube", twitch: "Twitch", kick: "Kick" };

/** What a queue entry was made from. Entries for a whole YouTube video only carry its ID. */
export function entrySource({ video_id, source }) {
  const asked = source ?? { site: "youtube", url: `https://www.youtube.com/watch?v=${video_id}` };
  const url = linkedVideo(asked.url)?.url ?? null;
  return { name: siteNames[asked.site] ?? "Video", url, label: asked.site === "youtube" ? url?.split("?v=")[1] ?? video_id : url?.replace(/^https:\/\/(?:www\.)?/u, "") ?? video_id,
    part: asked.end_seconds == null ? null : partText({ start_seconds: asked.start_seconds ?? 0, end_seconds: asked.end_seconds }) };
}

export function shortLink(value) {
  return /^https:\/\/www\.youtube\.com\/shorts\/[\w-]{1,128}$/u.test(value ?? "") ? value : null;
}

export function reelPermalink(value) {
  try {
    const link = new URL(value);
    return link.origin === "https://www.instagram.com" && /^\/reels?\/[\w-]+\/?$/u.test(link.pathname)
      ? link.origin + link.pathname : null;
  } catch { return null; }
}
