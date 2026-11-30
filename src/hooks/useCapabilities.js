import { useRead } from "./useRead.js";
import { loadCapabilities } from "../api/capabilities.js";

export function useCapabilities() {
  return useRead(loadCapabilities, "Checking video availability timed out. Retry to reconnect.");
}
