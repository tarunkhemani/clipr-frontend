import { PROJECT_API_BASE } from "../../api/config.js";

const ist = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
export const formatSlot = date => ist.format(new Date(date));
export const fromIndia = value => value ? new Date(value + "+05:30").toISOString() : null;
export const toIndia = date => new Date(Date.parse(date) + 330 * 60000).toISOString().slice(0, 16);

export function previewSlots(start, interval, count) {
  const minutes = Number(interval);
  if (start && !Number.isFinite(Date.parse(start + "+05:30"))) return [];
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return [];
  return Array.from({ length: count || 5 }, (_, i) => {
    const offset = minutes * i;
    if (start) return formatSlot(Date.parse(fromIndia(start)) + offset * 60000);
    if (!i) return "When ready";
    return offset % 60 ? `+${offset} min` : `+${offset / 60} h`;
  });
}

export async function publishingApi(path, body, signal = AbortSignal.timeout(30000)) {
  const response = await fetch(PROJECT_API_BASE + "/publishing/" + path, {
    cache: "no-store", signal, ...(body ? { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error?.message || "Could not check publishing. Refresh and try again."), { status: response.status });
  return data;
}

export function readMetadata(fields, youtube, instagram) {
  if (!["yes", "no"].includes(fields.get("synthetic")) || (youtube && !["yes", "no"].includes(fields.get("kids")))) {
    throw new Error("Answer the audience and media questions.");
  }
  const text = {
    title: youtube ? fields.get("title")?.trim() : "Reel",
    description: youtube ? fields.get("description") : "",
    reel_caption: instagram ? fields.get("reel_caption") : "",
    language: fields.get("language"),
  };
  if (!text.title || new TextEncoder().encode(text.description).length > 5000 ||
      /[<>]/u.test(text.title + text.description + text.reel_caption)) {
    throw new Error("Check the title and description. Use up to 5,000 description bytes and remove angle brackets.");
  }
  if ((text.reel_caption.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu) || []).length > 5) {
    throw new Error("Use up to five hashtags in the Reel caption.");
  }
  return { text, visibility: youtube ? fields.get("visibility") : "public",
    made_for_kids: youtube && fields.get("kids") === "yes", contains_synthetic_media: fields.get("synthetic") === "yes" };
}

export function batchRequest(fields) {
  const destinations = ["youtube", "instagram"].filter(platform => fields.has(platform))
    .map(platform => ({ platform, account_id: fields.get(platform) }));
  if (!destinations.length) throw new Error("Choose a connected account.");
  if (!fields.has("rights") || !fields.has("confirmed")) throw new Error("Confirm your rights and the schedule.");
  const instagram = fields.has("instagram");
  return { enabled: true, destinations, simulation: {
    confirmed: true, rights_confirmed: true, review_first: fields.has("review"), reels_public: instagram,
    start_at: fromIndia(fields.get("start")), interval_minutes: Number(fields.get("interval")),
    metadata: readMetadata(fields, fields.has("youtube"), instagram),
  } };
}
