import { browserStorage, readStored, writeStored } from "../../submissionIdentity.js";

// Unsaved changes in Review cut stay in this browser until they are saved or discarded.
const PREFIX = "clipr:review-edits:";
const KEPT = 40;
const NEAR_US = 50_000;
const keyOf = (jobId, outputId) => `${PREFIX}${jobId}:${outputId || "source"}`;
const same = (a, b) => String(a) === String(b) || (String(a).trim() !== "" && Number(a) === Number(b));
const differs = (value, saved) => value != null && value !== saved;

export const savedSource = review => review?.sequence?.reviewed_cut?.source || review?.decision?.source || review?.proposed;

export function savedBounds(review) {
  const saved = savedSource(review);
  return { start: String((saved?.start_us ?? 0) / 1_000_000),
    end: String((saved?.end_us ?? Math.min(30_000_000, review.source_asset.metadata.duration_us)) / 1_000_000) };
}

export const noEdits = review => ({ bounds: savedBounds(review), text: {}, style: {}, look: null, framing: null,
  includeGameplay: null, gameplay: null, includeCaptions: null, clipRate: null, gameplayRate: null });

const savedChoices = review => ({ look: review.captions?.style.look ?? "classic", includeGameplay: review.include_gameplay,
  gameplay: review.gameplay, includeCaptions: review.include_captions, clipRate: review.clip_rate ?? "1/1",
  gameplayRate: review.gameplay_rate ?? "1/1" });

/** What the page holds that the saved clip does not have, or null. Each caption text remembers which caption it was typed for. */
export function collectEdits(review, edits) {
  const found = {}, bounds = savedBounds(review), saved = savedChoices(review), origin = savedSource(review)?.start_us ?? 0;
  if (!same(edits.bounds.start, bounds.start) || !same(edits.bounds.end, bounds.end)) found.bounds = edits.bounds;
  const text = (review.captions?.groups ?? []).filter(group => Object.hasOwn(edits.text, group.id) && edits.text[group.id] !== group.text)
    .map(group => ({ id: group.id, text: edits.text[group.id], was: group.text, at_us: origin + group.timeline.start_us }));
  if (text.length) found.text = text;
  const style = Object.fromEntries(Object.entries(edits.style).filter(([key, value]) => !same(value, review.captions?.style[key])));
  if (Object.keys(style).length) Object.assign(found, { style, styleFor: saved.look });
  for (const [key, value] of Object.entries(saved)) if (differs(edits[key], value)) found[key] = edits[key];
  // A choice for something that is switched off changes nothing.
  if (!(edits.includeGameplay ?? saved.includeGameplay)) { delete found.gameplay; delete found.gameplayRate; }
  if (!(edits.includeCaptions ?? saved.includeCaptions)) delete found.look;
  if (edits.framing) found.framing = edits.framing;
  return Object.keys(found).length ? found : null;
}

/** Put kept changes back on a freshly read clip. A text returns only to its own caption; any other text is handed back as `unplaced`. */
export function restoreEdits(review, kept) {
  const edits = noEdits(review), unplaced = [...(kept.unplaced ?? [])];
  const groups = review.captions?.groups ?? [], origin = savedSource(review)?.start_us ?? 0, saved = savedChoices(review);
  for (const entry of kept.text ?? []) {
    const group = groups.find(item => item.id === entry.id) ??
      groups.find(item => Math.abs(origin + item.timeline.start_us - entry.at_us) <= NEAR_US && [entry.was, entry.text].includes(item.text));
    if (group?.text === entry.text) continue; // Saved after all, for example when only the answer was lost.
    if (group?.text === entry.was) edits.text[group.id] = entry.text;
    else unplaced.push({ text: entry.text, at_us: entry.at_us, now: group?.text ?? null });
  }
  if (kept.bounds) edits.bounds = { start: String(kept.bounds.start), end: String(kept.bounds.end) };
  if (kept.style && kept.styleFor === saved.look) edits.style = { ...kept.style };
  for (const key of Object.keys(saved)) if (differs(kept[key], saved[key])) edits[key] = kept[key];
  if (kept.framing) edits.framing = kept.framing;
  return { edits, unplaced };
}

export function readKept(jobId, outputId, storage = browserStorage()) {
  const value = readStored(storage, keyOf(jobId, outputId));
  const edits = value?.edits;
  const valid = edits && typeof edits === "object" && !Array.isArray(edits) &&
    [edits.text ?? [], edits.unplaced ?? []].every(list => Array.isArray(list) && list.every(entry => typeof entry?.text === "string"));
  return valid && Number.isFinite(value.at) ? value : null;
}

export function writeKept(jobId, outputId, edits, storage = browserStorage(), now = Date.now()) {
  writeStored(storage, keyOf(jobId, outputId), edits ? { at: now, edits } : null);
  if (!edits || !storage) return;
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(key => key?.startsWith(PREFIX));
    if (keys.length <= KEPT) return;
    const byAge = keys.map(key => [readStored(storage, key)?.at ?? 0, key]).sort((a, b) => a[0] - b[0]);
    for (const [, key] of byAge.slice(0, keys.length - KEPT)) storage.removeItem(key);
  } catch { /* Old entries can stay when the browser does not list its storage. */ }
}
