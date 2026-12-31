import test from "node:test";
import assert from "node:assert/strict";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import schema from "./contracts/schema.js";
import { contractChecker, rulesOnly } from "./contracts/check.js";
import { DEFAULT_EXECUTION_SECONDS } from "./playbackClient.js";

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(schema);
const rules = rulesOnly(schema), check = contractChecker(rules);

// Repeatable chance, so a failure can be looked at again.
let seed = 13;
const chance = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = list => list[Math.floor(chance() * list.length)];

const texts = { "^[0-9a-f]{32}$": "a".repeat(32), "^[0-9a-f]{64}$": "b".repeat(64), "^#[0-9A-Fa-f]{6}$": "#C8F000" };
function make(rule, depth = 0) {
  if (typeof rule === "boolean") return pick([1, "x", null, {}]);
  if (rule.$ref) return make(schema.$defs[rule.$ref.slice(8)], depth + 1);
  if ("const" in rule) return rule.const;
  if (rule.enum) return pick(rule.enum);
  if (rule.anyOf || rule.oneOf) { const choices = rule.anyOf ?? rule.oneOf; return make(depth > 7 ? choices.find(item => item.type === "null") ?? choices[0] : pick(choices), depth + 1); }
  const low = rule.minimum ?? (rule.exclusiveMinimum ?? -1) + 1;
  switch (rule.type) {
    case "null": return null;
    case "boolean": return chance() < .5;
    case "integer": return Math.max(low, 0) + (rule.multipleOf ?? 1) * Math.floor(chance() * 2) * (low % (rule.multipleOf ?? 1) ? 0 : 1);
    case "number": return low === 0 ? pick([0, .5]) : low;
    case "string": return rule.format ? "2026-12-31T09:00:00.5+05:30" : rule.pattern ? texts[rule.pattern] ?? pick(["abc", "en", "1/1", "a-1"]) : "x".repeat(Math.max(1, rule.minLength ?? 0));
    case "array": return Array.from({ length: Math.max(rule.minItems ?? 0, depth > 7 ? 0 : Math.floor(chance() * 3)) }, () => make(rule.items ?? true, depth + 1));
    default: {
      const value = {};
      for (const [key, item] of Object.entries(rule.properties ?? {})) if (rule.required?.includes(key) || (depth < 7 && chance() < .6)) value[key] = make(item, depth + 1);
      for (const [pattern, item] of Object.entries(rule.patternProperties ?? {})) if (texts[pattern]) value[texts[pattern]] = make(item, depth + 1);
      return value;
    }
  }
}
const spoiled = [undefined, null, true, "", "x", "🎬", "x".repeat(20001), "2026-02-30T00:00:00Z", "2026-12-31 09:00:00", "2024-02-29T23:59:60Z", 0, -1, .5, 7, 2 ** 53, [], {}, [1], { a: 1 }];
function spoil(value) {
  const copy = structuredClone(value), places = [];
  (function walk(item) { if (item && typeof item === "object") for (const key of Object.keys(item)) { places.push([item, key]); walk(item[key]); } })(copy);
  if (!places.length || chance() < .05) return pick(spoiled);
  const [holder, key] = pick(places), how = chance();
  if (how < .25) Array.isArray(holder) ? holder.splice(key, 1) : delete holder[key];
  else if (how < .4) Array.isArray(holder) ? holder.push(structuredClone(holder[0])) : holder["extra" + key] = 1;
  else holder[key] = structuredClone(pick(spoiled));
  return copy;
}

test("our own checker decides exactly like Ajv, for every contract", () => {
  let good = 0, bad = 0;
  for (const name of Object.keys(schema.$defs)) {
    const judge = ajv.compile({ $ref: `clipr-v1#/$defs/${name}` });
    for (let round = 0; round < 40; round++) {
      let value = make(schema.$defs[name]);
      for (let step = 0; step < 4; step++) {
        const expected = judge(value);
        expected ? good++ : bad++;
        if (check(name, value) !== expected) assert.fail(`${name}: Ajv says ${expected} for ${JSON.stringify(value)?.slice(0, 1500)} ${ajv.errorsText(judge.errors)}`);
        value = spoil(value);
      }
    }
  }
  assert.ok(good > 3000 && bad > 3000, `too one-sided: ${good} valid, ${bad} invalid`);
});

test("dates are judged like Ajv does", () => {
  const judge = ajv.compile({ type: "string", format: "date-time" }), own = contractChecker({ $defs: { Date: { type: "string", format: "date-time" } } });
  for (const text of ["2026-12-31T09:00:00Z", "2026-12-31t09:00:00z", "2026-12-31 09:00:00+0530", "2026-12-31T09:00:00", "2026-12-31T24:00:00Z", "2026-13-01T00:00:00Z", "2026-02-29T00:00:00Z",
    "2000-02-29T00:00:00Z", "1900-02-29T00:00:00Z", "2016-12-31T23:59:60Z", "2016-12-31T22:59:60Z", "2017-01-01T05:29:60+05:30", "2016-12-31T15:59:60-08:00", "2026-12-31T09:00:00+24:00", "2026-12-31T09:00:00+05", "x"]) {
    assert.equal(own("Date", text), judge(text), text);
  }
});

test("numbers that JSON cannot carry are refused, although Ajv lets some pass", () => {
  for (const value of [NaN, Infinity, -Infinity]) for (const type of ["number", "integer"]) assert.equal(contractChecker({ $defs: { N: { type } } })("N", value), false);
});

test("an unknown contract or a new kind of rule is an error, not a pass", () => {
  assert.throws(() => check("Nothing", {}), /Unknown contract/);
  assert.throws(() => rulesOnly({ type: "array", uniqueItems: true }), /does not know this rule: uniqueItems/);
  assert.throws(() => rulesOnly({ properties: { site: { type: "string", format: "uri" } } }), /does not know this rule: format/);
  assert.deepEqual(rulesOnly({ title: "T", properties: { title: { type: "string", default: "" } } }), { properties: { title: { type: "string" } } });
});

test("the time limit used without an answer from the server is the API's own default", () => {
  assert.equal(DEFAULT_EXECUTION_SECONDS, schema.$defs.LocalLimits.properties.execution_timeout_seconds.default);
});
