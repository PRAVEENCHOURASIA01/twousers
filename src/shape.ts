import type { HttpRequest } from "./types.js";
import { graphqlOperations } from "./graphql.js";
import { isSignatureName } from "./judge/signed.js";

/** Query names that only exist to avoid caches or to carry framework details. */
const NOISE_PARAMS = new Set(["_rsc", "_", "cb", "nocache", "cachebuster"]);
const TEXT_PARAMS = /^(q|query|search|term|filter|keyword|s)$/i;
const PAGE_EXTENSIONS = /\.(html?|php|aspx?|jsp|json|xml)$/i;

const ID_PATTERNS = [
  /^\d+$/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^(?=.*\d)[0-9a-f]{12,}$/i,
  /^[a-z]+[-_]\d+$/i,
  /^(?=.*\d)(?=.*[a-z])[a-z0-9_]{10,}$/i,
];

/** True for values that point at one record: numbers, UUIDs, hashes, `note-12` and similar. */
export function looksLikeId(text: string): boolean {
  return ID_PATTERNS.some((pattern) => pattern.test(text));
}

function shapeOfSegment(segment: string, index: number): string {
  const text = safeDecode(segment);
  if (looksLikeId(text)) return ":id";
  if (/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(text)) return ":email";
  if (/^\d{4}-\d{2}(-\d{2})?$/.test(text)) return ":date";
  if (index > 0 && /\.[a-z0-9]{1,8}$/i.test(text) && !PAGE_EXTENSIONS.test(text)) return ":name";
  return segment;
}

function shapeOfParam(name: string, value: string): string {
  // A shape ends up in reports, so it must never hold a token.
  if (isSignatureName(name)) return ":signature";
  if (looksLikeId(value)) return ":id";
  // PostgREST filters such as user_id=eq.7f3a...
  const filter = /^(\w+)\.(.+)$/.exec(value);
  if (filter && looksLikeId(filter[2]!)) return `${filter[1]}.:id`;
  if (TEXT_PARAMS.test(name) || value.length > 24 || /[@\s]/.test(value)) return ":text";
  return value;
}

/** Turns `/notes/101?tab=2` into `/notes/:id?tab=:id`, so addresses that differ only by record count as one. */
export function shapeOfUrl(address: string): string {
  const url = new URL(address);
  const path = url.pathname.split("/").map(shapeOfSegment).join("/");
  const params = [...url.searchParams]
    .filter(([name]) => !NOISE_PARAMS.has(name))
    .map(([name, value]) => `${name}=${shapeOfParam(name, value)}`)
    .sort();
  const hash = /^#!?\//.test(url.hash) ? "#" + url.hash.slice(1).split("/").map(shapeOfSegment).join("/") : "";
  return path + (params.length ? `?${params.join("&")}` : "") + hash;
}

/** `GET /api/notes/:id`, or `POST /graphql history` for a GraphQL read. */
export function shapeOfRequest(request: HttpRequest): string {
  const fields = (graphqlOperations(request) ?? []).flatMap((operation) => operation.fields);
  const suffix = fields.length ? ` ${[...new Set(fields)].sort().join(", ")}` : "";
  return `${request.method} ${shapeOfUrl(request.url)}${suffix}`;
}

/** The same request always gives the same key, whatever the order of its query values. */
export function requestKey(request: HttpRequest): string {
  const url = new URL(request.url);
  const params = [...url.searchParams].filter(([name]) => !NOISE_PARAMS.has(name)).map((pair) => JSON.stringify(pair)).sort();
  return [request.method, url.origin, url.pathname, params.join(), canonicalBody(request.body)].join(" ");
}

function canonicalBody(body: Buffer | null): string {
  if (!body?.length) return "";
  const text = body.toString("utf8");
  try {
    return JSON.stringify(sortKeys(JSON.parse(text)));
  } catch {
    return text;
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)).map(([key, item]) => [key, sortKeys(item)]));
}

export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}
