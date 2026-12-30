import type { Reading } from "../judge/read.js";

/** Describes an answer with every value removed, so it can be shown to an AI. Only names and kinds are left. */
export function shapeOfAnswer(reading: Reading): string {
  if (reading.kind !== "json") return { empty: "an empty answer", html: "an HTML page", text: "plain text", file: "a file" }[reading.kind];
  return JSON.stringify(shape(reading.json, 0), null, 2).replace(/"<([a-z .]+)>"/g, "$1");
}

function shape(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return "<nothing>";
  if (depth > 6) return "<...>";
  if (Array.isArray(value)) return value.length === 0 ? [] : [shape(value[0], depth + 1)];
  if (typeof value === "object") {
    // Names that look like data (an id or an email used as a key) are replaced too.
    return Object.fromEntries(Object.entries(value).slice(0, 60).map(([key, item]) => [/^[A-Za-z_$][\w$-]{0,40}$/.test(key) && !/\d{3,}/.test(key) ? key : "(some key)", shape(item, depth + 1)]));
  }
  return typeof value === "string" ? "<text>" : typeof value === "number" ? "<number>" : "<yes or no>";
}
