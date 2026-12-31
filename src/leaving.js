// Asks before a click leaves a page with unsaved work. The browser asks the same when the tab is closed or reloaded.
let question = "";
export function askBeforeLeaving(text) {
  question = text;
  const warn = event => { event.preventDefault(); event.returnValue = ""; };
  globalThis.addEventListener?.("beforeunload", warn);
  return () => { globalThis.removeEventListener?.("beforeunload", warn); if (question === text) question = ""; };
}
export const mayLeave = () => !question || globalThis.confirm(question);
