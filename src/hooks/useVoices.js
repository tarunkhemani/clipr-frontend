import { useRead } from "./useRead.js";
import { loadVoices } from "../api/voices.js";

export function useVoices() {
  return useRead(loadVoices, "Loading voices timed out. Retry to reconnect.");
}
