// Checks a value against the API's schema. It knows the rules our models use, and the tests compare it with Ajv.
// Ajv itself is far larger than everything it checks here, so it is not sent to the browser.
const NOTES = new Set(["title", "description", "default", "discriminator", "$schema", "$id"]);
const RULES = new Set(["$defs", "$ref", "type", "const", "enum", "anyOf", "oneOf", "properties", "required", "additionalProperties", "patternProperties",
  "maxProperties", "items", "minItems", "maxItems", "minLength", "maxLength", "pattern", "format", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]);

/** The schema without its notes. Stops at a rule this file does not know, so that none is skipped in silence. */
export function rulesOnly(schema) {
  if (typeof schema !== "object" || schema === null) return schema;
  const every = map => Object.fromEntries(Object.entries(map).map(([key, value]) => [key, rulesOnly(value)]));
  return Object.fromEntries(Object.entries(schema).filter(([key]) => !NOTES.has(key)).map(([key, value]) => {
    if (!RULES.has(key) || (key === "format" && value !== "date-time") || ((key === "const" || key === "enum") && [value].flat().some(item => typeof item === "object" && item !== null))) {
      throw new Error(`contracts/check.js does not know this rule: ${key} ${JSON.stringify(value)}`);
    }
    return [key, ["$defs", "properties", "patternProperties"].includes(key) ? every(value) :
      ["anyOf", "oneOf"].includes(key) ? value.map(rulesOnly) : ["items", "additionalProperties"].includes(key) ? rulesOnly(value) : value];
  }));
}

const patterns = new Map();
function matches(pattern, text) {
  if (!patterns.has(pattern)) patterns.set(pattern, new RegExp(pattern, "u"));
  return patterns.get(pattern).test(text);
}

const DATE_TIME = /^(\d{4})-(\d\d)-(\d\d)[t\s](\d\d):(\d\d):(\d\d(?:\.\d+)?)(?:z|([+-])(\d\d)(?::?(\d\d))?)$/i;
function isDateTime(text) {
  const parts = DATE_TIME.exec(text);
  if (!parts) return false;
  const [year, month, day, hour, minute, second] = parts.slice(1, 7).map(Number), sign = parts[7] === "-" ? -1 : 1;
  const zoneHour = Number(parts[8] || 0), zoneMinute = Number(parts[9] || 0);
  if (month < 1 || month > 12 || day < 1 || zoneHour > 23 || zoneMinute > 59) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (day > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) return false;
  if (hour <= 23 && minute <= 59 && second < 60) return true;
  const utcMinute = minute - zoneMinute * sign, utcHour = hour - zoneHour * sign - (utcMinute < 0 ? 1 : 0); // A leap second.
  return [23, -1].includes(utcHour) && [59, -1].includes(utcMinute) && second < 61;
}

const types = {
  string: value => typeof value === "string", boolean: value => typeof value === "boolean", null: value => value === null, array: Array.isArray,
  number: value => typeof value === "number" && Number.isFinite(value), integer: value => typeof value === "number" && Number.isInteger(value),
  object: value => typeof value === "object" && value !== null && !Array.isArray(value),
};

export function fits(rules, value, root) {
  if (typeof rules === "boolean") return rules;
  if (rules.$ref && !fits(root.$defs[rules.$ref.slice("#/$defs/".length)], value, root)) return false;
  if (rules.type && ![rules.type].flat().some(type => types[type](value))) return false;
  if ("const" in rules && value !== rules.const) return false;
  if (rules.enum && !rules.enum.includes(value)) return false;
  if (rules.anyOf && !rules.anyOf.some(choice => fits(choice, value, root))) return false;
  if (rules.oneOf && rules.oneOf.filter(choice => fits(choice, value, root)).length !== 1) return false;
  if (typeof value === "string") {
    if (rules.minLength !== undefined || rules.maxLength !== undefined) {
      let length = 0;
      for (const _ of value) length++; // Letters, not the two halves of an emoji.
      if (length < (rules.minLength ?? 0) || length > (rules.maxLength ?? Infinity)) return false;
    }
    return (!rules.pattern || matches(rules.pattern, value)) && (!rules.format || isDateTime(value));
  }
  if (typeof value === "number") return !(value < rules.minimum || value > rules.maximum || value <= rules.exclusiveMinimum || value >= rules.exclusiveMaximum ||
    (rules.multipleOf && !Number.isInteger(value / rules.multipleOf)));
  if (Array.isArray(value)) return !(value.length < rules.minItems || value.length > rules.maxItems) && (rules.items === undefined || value.every(item => fits(rules.items, item, root)));
  if (!types.object(value)) return true;
  const keys = Object.keys(value), known = rules.properties ?? {}, shapes = Object.entries(rules.patternProperties ?? {});
  if (keys.length > rules.maxProperties || rules.required?.some(key => value[key] === undefined)) return false;
  return keys.every(key => {
    // As in Ajv: a key whose value is undefined is not sent, so it only has to be allowed.
    const own = Object.hasOwn(known, key), shaped = shapes.filter(([pattern]) => matches(pattern, key));
    if (own && value[key] !== undefined && !fits(known[key], value[key], root)) return false;
    if (!shaped.every(([, shape]) => fits(shape, value[key], root))) return false;
    return own || shaped.length > 0 || rules.additionalProperties === undefined || fits(rules.additionalProperties, value[key], root);
  });
}

export function contractChecker(schema) {
  return (name, value) => {
    if (!Object.hasOwn(schema.$defs, name)) throw new Error(`Unknown contract ${name}.`);
    return fits(schema.$defs[name], value, schema);
  };
}
