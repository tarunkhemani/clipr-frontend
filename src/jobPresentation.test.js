import test from "node:test";
import assert from "node:assert/strict";
import { clipShortfall } from "./jobPresentation.js";

test("the results page explains a shortfall once and leaves the number of clips to its heading", () => {
  assert.equal(clipShortfall({ message: "5 clips ready." }), "");
  assert.equal(clipShortfall({ message: "1 clips ready. 2 clips failed. Clipr could not complete transcript review." }),
    "2 clips failed. Clipr could not complete transcript review.");
  assert.equal(clipShortfall({ message: "Choose an interval." }), "Choose an interval.");
  assert.equal(clipShortfall({}), "");
});
