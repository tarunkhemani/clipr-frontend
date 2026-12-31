export const clipStyles = {
  best: ["Best overall", "A clear exchange, useful insight or story that stands on its own."],
  funny: ["Funny & sarcastic", "A comeback or dry joke with enough setup for the punchline to land."],
  motivational: ["Motivational", "A real setback, what the speaker did and what they learned."],
  interesting: ["Interesting & surprising", "An unexpected answer or demonstration with its explanation intact."],
  debate: ["Debates & disagreements", "A clear challenge and the reply, with both positions in context."],
  story: ["Storytelling", "A personal story with a turning point and a payoff."],
  custom: ["Custom", "Describe what to look for, such as practical advice for first-time creators."],
};

export const spokenLanguages = {
  "": "Find out automatically",
  en: "English only",
  "hi-en": "Hindi, or Hindi with English",
};

// "#t=7200-14400" after the canonical link: a job on only that part of the video, in seconds. The same rule as in the backend.
function chosenPart(draft, hash) {
  const start = draft.part_start_seconds ?? null, end = draft.part_end_seconds ?? null;
  if (start !== null || end !== null) return `#t=${start ?? 0}-${end}`;
  const linked = /^#t=(\d{1,8})-(\d{1,8})$/u.exec(hash);
  return linked ? `#t=${Number(linked[1])}-${Number(linked[2])}` : "";
}

export function matchesClipSource(draft, source) {
  if (!source) return false;
  if (draft.source_asset_id) return draft.file_mode === "automatic" && draft.source_asset_id === source.source_asset_id;
  if (!source.url) return false;

  const input = draft.url.trim();
  if (!/^https?:\/\/[^/:?#@]+(?:[/?#]|$)/iu.test(input) || /[\x00-\x1f\\]/u.test(input) || !URL.canParse(input)) return false;
  const url = new URL(input);
  let id;
  if (url.hostname === "youtu.be") id = url.pathname.slice(1);
  else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
    const ids = url.searchParams.getAll("v");
    id = url.pathname === "/watch" && ids.length === 1 ? ids[0] : /^\/(?:shorts|embed|live)\/([^/]+)$/u.exec(url.pathname)?.[1];
  }
  return /^[A-Za-z0-9_-]{11}$/u.test(id ?? "") &&
    source.url === `https://www.youtube.com/watch?v=${id}${chosenPart(draft, url.hash)}`;
}
