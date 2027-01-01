import { queueMissing } from "./instagramQueue.js";

const expired = "This clip has expired. Make it again from the saved video.";
const problems = { instagram: { expired,
  no_sound: "Instagram Reels need sound, and this clip has none.",
  too_short: "Instagram Reels must last at least 3 seconds.",
  too_long: "Instagram Reels can last up to 15 minutes.",
}, youtube: { expired,
  no_sound: "Clipr can only post clips with sound, and this clip has none.",
  too_long: "YouTube Shorts must be shorter than 3 minutes.",
  not_vertical: "YouTube Shorts must be vertical or square.",
} };

/** Why this version of the clip cannot be posted anywhere now, or null. */
export function notReady({ state }) {
  if (["queued", "running"].includes(state)) return "The new version of this clip is still being made. Post it when it is ready.";
  if (state !== "ready") return "Your latest edit has no MP4 yet. Prepare the edited MP4 above, watch it and then post it.";
  return null;
}

/** What the server found out for one place. */
export const answersFor = (check, place) => place === "youtube" ? check.youtube : check;
export const placesOf = destination => destination === "both" ? ["instagram", "youtube"] : [destination];

/** Why one place does not take this clip, or null. */
export function placeProblem(check, place) {
  const { problem } = answersFor(check, place);
  return problem ? problems[place][problem] : null;
}

/** The clip's own title, as YouTube takes it. */
export function startTitle(title) {
  let text = (title || "").replace(/[<>\p{Cc}\p{Cs}]/gu, " ").replace(/\s+/gu, " ").trim();
  while (text.length > 100) text = [...text].slice(0, -1).join("");
  return text.trim();
}

/** What is wrong with a typed title, or null. YouTube counts like JavaScript: most emoji count as two. */
export function titleProblem(title) {
  const text = title.replace(/\s+/gu, " ").trim();
  return !text ? "Write a title for the Short." : text.length > 100 ? `Shorten the title to 100 characters. It has ${text.length}.`
    : /[<>\p{Cc}\p{Cs}]/u.test(text) ? "Remove angle brackets and unsupported characters from the title." : null;
}

/** The first answer that is missing before a clip can be posted, in the order of the form. */
export function postMissing({ check, loading, destination, title, again, rights, short, ...accounts }) {
  const at = (find, text) => ({ find, text });
  if (loading) return at("[name=post-destination]", "Your accounts and earlier posts are being checked. Try again in a moment.");
  const missing = queueMissing({ ...accounts, destination, short, rights: true });
  if (missing?.find === "[name=post-destination]") return missing;
  for (const place of placesOf(destination)) {
    const problem = placeProblem(check, place);
    if (problem) return at("[name=post-destination]", placesOf(destination).some(other => !placeProblem(check, other)) ? `${problem} Choose only the other place.` : problem);
  }
  for (const place of placesOf(destination)) {
    const { similar, similar_version } = answersFor(check, place);
    if (similar.length && again[place] !== similar_version) {
      return at(`[name=again-${place}]`, `Confirm that you want this moment on ${place === "youtube" ? "YouTube" : "Instagram"} a second time.`);
    }
  }
  const wrong = destination !== "instagram" && titleProblem(title);
  if (missing && !/caption|hashtags/u.test(missing.find)) return at(missing.find, missing.text.replace("these Shorts are", "this Short is").replace("these Shorts show", "this Short shows"));
  if (wrong) return at("[name=post-title]", wrong);
  return missing ?? (rights ? null : at("[name=post-rights]", "Confirm that you have the rights to publish this clip."));
}

/** One earlier post of the same moment, in a sentence. */
export function similarText({ sequence, clip_number, state, at }, format) {
  const where = `#${sequence}, clip ${clip_number}`;
  return state === "published" ? `Posted ${format(at)} IST (${where})`
    : state === "scheduled" ? `Waiting for ${format(at)} IST (${where})`
    : state === "unclear" ? `Possibly posted. Instagram gave no clear answer (${where})`
    : `Being prepared now (${where})`;
}

/** The questions behind a Reel that holds up the others. */
export const answers = {
  check: { label: "Ask Instagram again" },
  posted: { label: "It is on Instagram", confirm: "Clipr will count this Reel as posted and go on with the next one." },
  missing: { label: "It is not there, leave it out", confirm: "Clipr will not post this Reel and will go on with the next one." },
  repost: { label: "It is not there, post it again",
    confirm: "Look at your profile first, also under Reels. Clipr asks Instagram once more and then posts it again. If Instagram is wrong too, it appears twice." },
  cancel: { label: "Leave this Reel out", confirm: "This Reel will not be posted, and the next one can go out." },
};

/** The queue's sentences are written for Reels. A Short has the same questions with other names. */
export const forPlatform = (text, platform) => platform === "youtube"
  ? text.replaceAll("Instagram", "YouTube").replaceAll("Reel", "Short") : text;
