import { formatTime } from "../../playbackTiming.js";
import { boundedRead } from "../../readClient.js";

// Whole seconds from "1:30:00", "90:00" or "0:45". Empty is undefined, anything else is null.
export function parseTime(text) {
  const value = text.trim();
  if (!value) return undefined;
  if (value === "0") return 0;
  const parts = /^(?:(\d{1,3}):([0-5]\d)|(\d{1,4})):([0-5]\d)$/u.exec(value);
  return parts ? Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? parts[3]) * 60 + Number(parts[4]) : null;
}

export function clockText(seconds) {
  const whole = Math.max(0, Math.floor(seconds)), two = value => String(value).padStart(2, "0");
  return `${Math.floor(whole / 3600)}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`;
}

export const limitText = seconds => seconds % 3600 ? clockText(seconds) : seconds === 3600 ? "1 hour" : `${seconds / 3600} hours`;
export const partText = part => `${clockText(part.start_seconds)} to ${clockText(part.end_seconds)}`;

// Clips of a part count from its start. People look a moment up in the whole video.
export function sourceTimes(source, part) {
  if (!part) return `Source ${formatTime(source.start_us)} – ${formatTime(source.end_us)}`;
  const origin = part.start_us ?? part.start_seconds * 1_000_000;
  return `In the whole video ${part.start_us === undefined ? "about " : ""}${formatTime(origin + source.start_us)} – ${formatTime(origin + source.end_us)}`;
}

/** The site and the one address of a linked video, or null. The same rule as in the backend. */
export function linkedVideo(value) {
  const input = value.trim();
  if (!/^https?:\/\/[^/:?#@]+(?:[/?#]|$)/iu.test(input) || /[\x00-\x1f\\]/u.test(input) || !URL.canParse(input)) return null;
  const url = new URL(input);
  if (["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(url.hostname)) {
    const stream = /^\/videos\/([1-9]\d{0,19})\/?$/u.exec(url.pathname)?.[1];
    return stream ? { site: "twitch", name: "Twitch", url: `https://www.twitch.tv/videos/${stream}` } : null;
  }
  if (["kick.com", "www.kick.com"].includes(url.hostname)) {
    const [, channel, recording] = /^\/([\w-]{1,100})\/videos\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/iu.exec(url.pathname) ?? [];
    return recording ? { site: "kick", name: "Kick", url: `https://kick.com/${channel}/videos/${recording}`.toLowerCase() } : null;
  }
  let id;
  if (url.hostname === "youtu.be") id = url.pathname.slice(1);
  else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
    const ids = url.searchParams.getAll("v");
    id = url.pathname === "/watch" && ids.length === 1 ? ids[0] : /^\/(?:shorts|embed|live)\/([^/]+)$/u.exec(url.pathname)?.[1];
  }
  return /^[A-Za-z0-9_-]{11}$/u.test(id ?? "") ? { site: "youtube", name: "YouTube", url: `https://www.youtube.com/watch?v=${id}` } : null;
}

const STREAM_SITES = [["twitch.tv", "Twitch", "https://www.twitch.tv/videos/123456789"], ["kick.com", "Kick", "https://kick.com/channel/videos/ID"]];
const streamSites = off => STREAM_SITES.filter(([, name]) => !off.includes(name.toLowerCase())).map(([, name]) => name);

/** What the link field takes, without the sites that the server has switched off. */
export function linkWords(off = []) {
  const streams = streamSites(off), last = ["YouTube", ...streams].at(-1);
  return { sites: streams.length ? `${["YouTube", ...streams].slice(0, -1).join(", ")} or ${last}` : last,
    example: streams.length ? `A YouTube video, or a recorded ${streams.join(" or ")} stream` : "https://youtube.com/watch?v=..." };
}

/** What to paste instead of a Twitch or Kick channel, live stream or clip, or of any link to a site that is off. The server explains every other wrong link. */
export function linkProblem(value, off = []) {
  const input = value.trim(), host = URL.canParse(input) ? new URL(input).hostname : "";
  const [, name, example] = STREAM_SITES.find(([site]) => host === site || host.endsWith(`.${site}`)) ?? [];
  if (name && off.includes(name.toLowerCase())) return `Links to ${name} are switched off on this Clipr. Use a ${linkWords(off).sites} link, or upload the video file.`;
  return name && !linkedVideo(input)
    ? `Use the link of a recorded ${name} stream, such as ${example}. Links to channels, live streams and ${name} clips do not work.` : null;
}

/** Why this link cannot wait in the posting queue, or null. Nobody watches that job start, so here every wrong link is explained. */
export function queueLinkProblem(value, off = []) {
  const { sites } = linkWords(off), streams = streamSites(off).join(" or ");
  if (!value.trim()) return `Paste a ${sites} link here.`;
  const known = linkProblem(value, off);
  if (known) return known;
  const video = linkedVideo(value), ids = video?.site === "youtube" ? new URL(value.trim()).searchParams.getAll("v") : [];
  return video && ids.every(id => video.url.endsWith(`?v=${id}`)) ? null
    : `Use the link of one YouTube video${streams ? `, or of a recorded ${streams} stream` : ""}.`;
}

// "#t=7200-14400" after a link: only that part of the video, in seconds. The same rule as in the backend.
const LINKED = /#t=(\d{1,8})-(\d{1,8})\s*$/u;
export function linkedPart(url) {
  const found = LINKED.exec(url);
  return found ? { start: Number(found[1]), end: Number(found[2]) } : null;
}

/** The chosen times of a draft. Its own two fields win over a part in its link. */
export function draftPart(draft) {
  const start = draft.part_start_seconds ?? undefined, end = draft.part_end_seconds ?? undefined;
  return start === undefined && end === undefined ? linkedPart(draft.url ?? "") : { start, end };
}

/** The link of a draft together with its part, as the server compares it. A whole video keeps its link as it was written. */
export function sourceLink(draft) {
  const url = draft.url.trim(), part = draftPart(draft);
  return part ? `${linkedVideo(url)?.url ?? url.replace(LINKED, "")}#t=${part.start ?? 0}-${part.end}` : url;
}

/** What to change in a draft for these times, or for the whole video without them. */
export const partEdit = (draft, chosen) => ({ part_start_seconds: chosen?.start, part_end_seconds: chosen?.end,
  ...(linkedPart(draft.url ?? "") ? { url: draft.url.replace(LINKED, "") } : {}) });

export function partProblem({ start, end, badStart, badEnd }, { seconds, longest } = {}) {
  const at = (find, text) => ({ text, find });
  const format = "such as 1:30:00 or 90:00.";
  if (badStart) return at("#part-start", `Write the start as hours, minutes and seconds, ${format}`);
  if (badEnd) return at("#part-end", `Write the end as hours, minutes and seconds, ${format}`);
  if (end === undefined) return at("#part-end", "Choose where the part ends.");
  const from = start ?? 0;
  if (end <= from) return at("#part-end", "The end must come after the start.");
  // The page can show a video one second longer than it is, so the server allows that too.
  if (seconds && (from >= seconds || end > seconds + 1)) {
    return at(from >= seconds ? "#part-start" : "#part-end", `This video is only ${clockText(seconds)} long.`);
  }
  if (longest && end - from > longest) return at("#part-end", `Choose a part of up to ${limitText(longest)}. This one is ${clockText(end - from)} long.`);
  return null;
}

/** Remembers how long videos are. Not knowing is never an error: the job then finds out, as it always did. */
export function createVideoLengths(load, { timeoutMs = 15000 } = {}) {
  const known = new Map(), asked = new Map();
  return {
    known: id => known.get(id),
    // A job said so, without naming the length.
    tooLong(id) { if (id && !known.get(id)?.seconds) known.set(id, { tooLong: true }); },
    ask(id, url) {
      if (known.get(id)?.seconds) return Promise.resolve(known.get(id));
      if (!asked.has(id)) {
        asked.set(id, boundedRead(signal => load(url, signal), new AbortController(), timeoutMs, "Checking the length timed out.")
          .then(({ duration_seconds: seconds, live }) => ({ seconds, live }), () => ({ failed: true }))
          .then(found => {
            const value = { ...(known.get(id)?.tooLong ? { tooLong: true } : {}), ...found };
            known.set(id, value);
            return value;
          }).finally(() => asked.delete(id)));
      }
      return asked.get(id);
    },
  };
}

export const needsPart = (length, longest) => Boolean(length && longest && (length.seconds ? length.seconds > longest : length.tooLong));
