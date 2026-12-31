import { PROJECT_API_BASE } from "../../api/config.js";
import { checked } from "../../projectClient.js";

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

export function queueDestinations(destination, instagram, youtube, short) {
  const target = account => ({ platform: account.platform, account_id: account.account_id });
  return {
    ...(destination !== "youtube" && { account: target(instagram) }),
    ...(destination !== "instagram" && { youtube: { account: target(youtube), visibility: short.visibility,
      made_for_kids: short.kids === "yes", contains_synthetic_media: short.synthetic === "yes" } }),
  };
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
