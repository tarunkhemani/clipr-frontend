import { requestJson } from "./http.js";

export async function loadVoices(signal, fetchImpl = fetch) {
  const voices = await requestJson("/voices", { signal }, fetchImpl);
  if (!Array.isArray(voices) || voices.length === 0 || voices.some(voice =>
    !voice || typeof voice.key !== "string" || !voice.key.trim() || typeof voice.label !== "string" || !voice.label.trim()) ||
    new Set(voices.map(voice => voice.key)).size !== voices.length) {
    throw new Error("The voice list is unavailable. Please try again.");
  }
  return voices;
}
