import { draftPart, youtubeVideoId } from "./videoPart.js";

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

export function matchesClipSource(draft, source) {
  if (!source) return false;
  if (draft.source_asset_id) return draft.file_mode === "automatic" && draft.source_asset_id === source.source_asset_id;
  if (!source.url) return false;
  const id = youtubeVideoId(draft.url), part = draftPart(draft);
  return id !== null && source.url === `https://www.youtube.com/watch?v=${id}${part ? `#t=${part.start ?? 0}-${part.end}` : ""}`;
}
