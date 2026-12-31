const problems = {
  expired: "This clip has expired. Make it again from the saved video.",
  no_sound: "Instagram Reels need sound, and this clip has none.",
  too_short: "Instagram Reels must last at least 3 seconds.",
  too_long: "Instagram Reels can last up to 15 minutes.",
};

/** Why this clip cannot be posted now, or null. */
export function postProblem({ state, problem }) {
  if (["queued", "running"].includes(state)) return "The new version of this clip is still being made. Post it when it is ready.";
  if (state !== "ready") return "Your latest edit has no MP4 yet. Prepare the edited MP4 above, watch it and then post it.";
  return problem ? problems[problem] : null;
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
