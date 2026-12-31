import { browserStorage, readStored, writeStored } from "../../submissionIdentity.js";

const key = "clipr:last-gameplay", games = ["gta", "subway"];

// New projects start with the choice of the last submitted one, or "Clip only" the first time.
export function lastGameplay(storage = browserStorage()) {
  const saved = readStored(storage, key);
  const gameplay = games.includes(saved?.gameplay) ? saved.gameplay : undefined;
  return { include_gameplay: Boolean(saved?.include_gameplay && gameplay), gameplay };
}

export function rememberGameplay(draft, storage = browserStorage()) {
  writeStored(storage, key, { include_gameplay: Boolean(draft.include_gameplay),
    gameplay: draft.gameplay ?? lastGameplay(storage).gameplay });
}

// A draft that never answered the question takes the starting choice. Any saved answer stays as it is.
export function draftGameplay(draft, last) {
  if (draft.include_gameplay !== undefined || draft.gameplay) {
    return { include_gameplay: draft.include_gameplay ?? true, gameplay: draft.gameplay };
  }
  return { include_gameplay: last.include_gameplay, gameplay: last.include_gameplay ? last.gameplay : undefined };
}
