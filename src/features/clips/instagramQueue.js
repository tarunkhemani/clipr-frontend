import { PROJECT_API_BASE } from "../../api/config.js";
import { checked } from "../../projectClient.js";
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

export function reelCaption(text, blank) {
  const reel_caption = text.replace(/\r\n?/gu, "\n");
  if (blank ? Boolean(reel_caption) : !reel_caption.trim()) {
    throw new Error("Enter a Reel caption or choose to post without one.");
  }
  if ([...reel_caption].length > 2200 || /[<>\p{Cs}]|(?:(?!\n)\p{Cc})/u.test(reel_caption)) {
    throw new Error("Use up to 2,200 characters. Remove angle brackets and unsupported characters.");
  }
  if ((reel_caption.match(/(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+/gu) || []).length > 5) {
    throw new Error("Use up to five hashtags in the Reel caption.");
  }
  return { reel_caption, without_caption: blank, visibility: "public" };
}

// YouTube counts bytes in a description.
export const fitsDescription = text => new TextEncoder().encode(text).length <= 5000;

// Clipr fills this caption in with the clip's title, once the clip exists.
const WRITTEN = { written_by: "clipr", visibility: "public" };
export const hasWritten = metadata => [metadata].flat().some(caption => "written_by" in caption);

/** One caption field of a queued link. What is typed wins over a caption by Clipr. */
export function chosenCaption({ text = "", blank = false } = {}, { byClipr = false, toYouTube = false }) {
  if (byClipr && !blank && !text.trim()) return { text, blank, metadata: WRITTEN };
  try {
    const metadata = reelCaption(blank ? "" : text, blank);
    return { text, blank, metadata, error: toYouTube && !fitsDescription(metadata.reel_caption) && "Shorten the caption to fit a YouTube description." };
  } catch (error) {
    return { text, blank, error: text && error.message };
  }
}

export const captionText = caption => "written_by" in caption ? "Clipr writes this caption from the clip’s title when the clip is finished."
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
  for (const [index, { text = "", error: wrong, metadata }] of captions.entries()) {
    const find = `[data-caption='${index + 1}']`, one = captions.length === 1;
    if (!metadata) return at(find, (text.trim() && wrong) || `Write a caption${one ? "" : ` for clip ${index + 1}`}, or tick "Post ${one ? "" : `clip ${index + 1} `}without a caption".`);
    if (destination !== "instagram" && !hasWritten(metadata) && !fitsDescription(metadata.reel_caption)) return at(find, "Shorten the caption to fit a YouTube description.");
  }
  return rights ? null : at("[name=post-rights]", "Confirm that you have the rights to publish clips from this video.");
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
