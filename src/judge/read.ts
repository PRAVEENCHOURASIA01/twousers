import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { HttpResponse } from "../types.js";

type Node = DefaultTreeAdapterTypes.Node;

/** A value together with the name it was stored under, such as `userId: 1`. */
export interface Field {
  name: string;
  /** The name of the object that holds it, so `owner: { id: 1 }` can be recognised. */
  parent: string;
  value: string;
}

export interface Reading {
  kind: "empty" | "json" | "html" | "text" | "file";
  /** Everything a person or a script could read in the answer, with whitespace tidied. */
  text: string;
  fields: Field[];
  /** The separate values worth comparing between two answers. */
  values: Set<string>;
  bytes: Buffer;
  /** The answer as a person would read it, used to show the proof in a report. */
  display: string;
  /** For JSON answers: the parsed value. */
  json?: unknown;
}

const cache = new WeakMap<HttpResponse, Reading>();

/** Reads JSON by its values, HTML by its visible text and embedded data, and other files by their bytes. */
export function read(response: HttpResponse): Reading {
  let reading = cache.get(response);
  if (!reading) cache.set(response, (reading = readNow(response)));
  return reading;
}

function readNow({ headers, body }: HttpResponse): Reading {
  const type = (headers["content-type"] ?? "").toLowerCase();
  if (body.length === 0) return { kind: "empty", text: "", fields: [], values: new Set(), bytes: body, display: "" };

  if (!isText(type, body)) {
    const fingerprint = createHash("sha256").update(body).digest("hex");
    return { kind: "file", text: "", fields: [], values: new Set([`file ${fingerprint}`]), bytes: body, display: readableBytes(body) };
  }
  const text = body.toString("utf8");
  if (type.includes("json") || /^\s*[[{]/.test(text)) {
    const json = parseJson(text);
    if (json !== undefined) return readJson(json, body);
  }
  if (type.includes("html") || type.includes("svg") || type.includes("xml") || /^\s*<(!doctype html|html)/i.test(text)) {
    return readHtml(text, body);
  }
  const embedded = readEmbedded(text);
  const lines = /plain|csv|markdown/.test(type) || embedded.length === 0 ? text.split(/\r?\n/) : [];
  return {
    kind: "text",
    text: `${tidy(text)}\n${tidy(unescape(text))}`,
    fields: embedded,
    values: distinctive([...embedded.map((field) => field.value), ...lines]),
    bytes: body,
    display: text,
  };
}

function isText(type: string, body: Buffer): boolean {
  if (/^(image\/(?!svg)|audio|video|font)|octet-stream|pdf|zip|protobuf|msword|officedocument/.test(type)) return false;
  if (/^text\/|json|xml|javascript|svg|graphql|x-www-form-urlencoded|x-component/.test(type)) return true;
  const start = body.subarray(0, 4096);
  return !start.includes(0) && !start.toString("utf8").slice(0, -4).includes("\uFFFD");
}

function parseJson(text: string): unknown {
  // Some APIs put a short prefix before the JSON so it can't be loaded as a script.
  const body = text.replace(/^\s*(\)\]\}',?|while\s*\(1\);|for\s*\(;;\);)\s*/, "");
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function readJson(json: unknown, bytes: Buffer): Reading {
  const fields: Field[] = [];
  const texts: string[] = [];
  const walk = (value: unknown, name: string, parent: string): void => {
    if (Array.isArray(value)) for (const item of value) walk(item, name, parent);
    else if (value !== null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        texts.push(key);
        walk(item, key, name);
      }
    } else if (typeof value === "string" || typeof value === "number") {
      fields.push({ name, parent, value: String(value) });
      texts.push(String(value));
    }
  };
  walk(json, "", "");
  return { kind: "json", text: tidy(texts.join("\n")), fields, values: distinctive(fields.map((field) => field.value)), bytes, json, display: JSON.stringify(json, null, 2) };
}

const HIDDEN = new Set(["style", "template", "noscript"]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "cite", "code", "em", "i", "kbd", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "u", "wbr"]);
const READABLE_ATTRIBUTES = /^(data-.+|value|alt|title|aria-label|placeholder)$/;

function readHtml(html: string, bytes: Buffer): Reading {
  const fields: Field[] = [];
  const chunks: string[] = [];
  let joined = ""; // text with inline tags removed, so "blue <b>pot</b>" still reads "blue pot"
  const embedded: string[] = [];

  const visit = (node: Node): void => {
    if (node.nodeName === "#text" && "value" in node) {
      chunks.push(node.value);
      joined += node.value;
      return;
    }
    if ("tagName" in node) {
      if (HIDDEN.has(node.tagName)) return;
      for (const { name, value } of node.attrs) {
        if (READABLE_ATTRIBUTES.test(name)) {
          fields.push({ name: name.replace(/^data-/, ""), parent: "", value });
          chunks.push(value);
        } else if (name === "href" && value.startsWith("mailto:")) chunks.push(value.slice(7));
      }
      if (node.tagName === "script") {
        const source = node.childNodes.map((child) => ("value" in child ? child.value : "")).join("");
        embedded.push(source);
        const json = parseJson(source);
        fields.push(...(json === undefined ? readEmbedded(source) : readJson(json, bytes).fields));
        return;
      }
      if (!INLINE.has(node.tagName)) joined += " ";
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child);
    if ("tagName" in node && !INLINE.has(node.tagName)) joined += " ";
  };
  visit(parse(html));

  const display = [...new Set([...chunks.map(tidy).filter(Boolean), ...fields.map(({ name, value }) => `${name}: ${value}`)])].join("\n");
  const text = [chunks.join(" "), joined, ...embedded, ...embedded.map(unescape), ...fields.map((field) => field.value)].map(tidy).join("\n");
  return { kind: "html", text, fields, values: distinctive([...chunks, ...fields.map((field) => field.value)]), bytes, display };
}

/** Finds `"name": value` pairs inside scripts and streamed page data, also when the quotes are escaped. */
function readEmbedded(source: string): Field[] {
  const fields: Field[] = [];
  const pairs = /"([A-Za-z_$][\w$-]*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?)(?![\w.]))/g;
  for (const [, name, text, number] of unescape(source).matchAll(pairs)) {
    fields.push({ name: name!, parent: "", value: text ?? number! });
  }
  return fields;
}

function unescape(text: string): string {
  return text
    .replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/\\+(["'/])/g, "$1")
    .replace(/\\+n/g, "\n");
}

/** Shows the readable parts of a binary file, with the rest as dots. */
function readableBytes(bytes: Buffer): string {
  return bytes
    .toString("utf8")
    .replace(/\0/g, "")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}\p{Sc}\n]|\uFFFD/gu, "\u0001")
    .split(/\u0001+/)
    .map((part) => (/\p{L}{2,}[\s,.:;]+\p{L}{2,}/u.test(part) ? part : "")) // random bytes rarely form two words
    .join("\u00B7\u00B7\u00B7")
    .replace(/(\u00B7\u00B7\u00B7)+/g, "\u00B7\u00B7\u00B7");
}

export function tidy(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Keeps values that could tell two answers apart. Very short ones, such as `ok` or `7`, prove nothing. */
function distinctive(values: string[]): Set<string> {
  return new Set(values.map(tidy).filter((value) => value.length >= 3));
}
