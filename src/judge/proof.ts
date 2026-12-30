import type { HttpRequest, Person } from "../types.js";
import { safeDecode } from "../shape.js";
import { tidy, type Field, type Reading } from "./read.js";

export interface Proof {
  kind: "secret" | "email" | "id";
  value: string;
  /** For ids: the field it was found in, such as `userId`. */
  field?: string;
}

/** Fields that say who a record belongs to. Compared in lower case without _ or -. */
const OWNER_FIELDS = new Set([
  "userid", "ownerid", "authorid", "accountid", "createdby", "createdbyid", "creatorid", "customerid", "memberid",
  "profileid", "uid", "user", "owner", "author", "creator", "updatedby", "submittedby", "uploadedby", "recipientid", "senderid",
]);
const PEOPLE = new Set(["user", "owner", "author", "account", "creator", "customer", "member", "profile", "createdby"]);

/**
 * Looks for a person's secret text, email or id in an answer.
 * Anything that was already in the request is ignored, because repeating it back reveals nothing.
 */
export function findProof(person: Person, request: HttpRequest, reading: Reading): Proof[] {
  const sent = sentInRequest(request);
  const proof: Proof[] = [];
  if (person.secret && !sent.includesText(person.secret) && hasText(reading, person.secret)) {
    proof.push({ kind: "secret", value: person.secret });
  }
  if (person.email && !sent.includesText(person.email) && hasEmail(reading, person.email)) {
    proof.push({ kind: "email", value: person.email });
  }
  for (const id of person.ids) {
    if (sent.includesId(id)) continue;
    const field = reading.fields.find((candidate) => isOwnerField(candidate) && candidate.value.toLowerCase() === id.toLowerCase());
    if (field) proof.push({ kind: "id", value: id, field: field.parent && field.name === "id" ? `${field.parent}.id` : field.name });
  }
  return proof;
}

/** The ids found in fields that say who a record belongs to. */
export const ownersIn = (reading: Reading): string[] => reading.fields.filter((field) => isOwnerField(field) && /\d/.test(field.value)).map(({ value }) => value);

function isOwnerField({ name, parent }: Field): boolean {
  const simple = (text: string) => text.toLowerCase().replace(/[_-]/g, "");
  return OWNER_FIELDS.has(simple(name)) || (simple(name) === "id" && PEOPLE.has(simple(parent)));
}

export function hasText(reading: Reading, text: string): boolean {
  const wanted = tidy(text);
  if (reading.kind === "file") {
    return reading.bytes.includes(Buffer.from(wanted, "utf8")) || reading.bytes.includes(Buffer.from(wanted, "utf16le"));
  }
  return reading.text.toLowerCase().includes(wanted.toLowerCase());
}

export function hasEmail(reading: Reading, email: string): boolean {
  if (reading.kind === "file") return hasText(reading, email);
  // "an@x.in" must not match inside "jan@x.in" or "an@x.info".
  const pattern = new RegExp(`(?<![\\w.%+-])${escapeRegex(email)}(?![\\w-]|\\.\\w)`, "i");
  return pattern.test(reading.text);
}

export interface SentInRequest {
  includesText(text: string): boolean;
  includesId(id: string): boolean;
  /** Replaces the parts of a value that came from the request, so "Note 101" and "Note 201" compare as equal. */
  mask(value: string): string;
}

const sentCache = new WeakMap<HttpRequest, SentInRequest>();

export function sentInRequest(request: HttpRequest): SentInRequest {
  const cached = sentCache.get(request);
  if (cached) return cached;

  const url = new URL(request.url);
  const values = [...safeDecode(url.pathname).split("/"), ...[...url.searchParams].flat()];
  const parts = [safeDecode(url.pathname), safeDecode(url.hash)];
  const body = request.body?.toString("utf8") ?? "";
  if (body) {
    parts.push(body, safeDecode(body));
    try {
      collectLeaves(JSON.parse(body), values);
    } catch {
      // not JSON, the raw text above is enough
    }
  }
  for (const [name, value] of Object.entries(request.headers)) {
    if (name.startsWith("x-") && !/auth|token|csrf|xsrf|session|key|secret/.test(name)) values.push(value);
  }
  const text = tidy([...parts, ...values].join("\n")).toLowerCase();
  const words = new Set(text.split(/[^\p{L}\p{N}_-]+/u).filter(Boolean));
  const masks = [...new Set([...values.map(tidy).filter((value) => value.length >= 3), ...[...words].filter((word) => /\d/.test(word))])]
    .sort((x, y) => y.length - x.length)
    .map((value) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(value)}(?![\\p{L}\\p{N}])`, "giu"));

  const sent: SentInRequest = {
    includesText: (wanted) => text.includes(tidy(wanted).toLowerCase()),
    // A short id such as "1" must match a whole word. A long one can sit inside a filter such as eq.7f3a...
    includesId: (id) => words.has(id.toLowerCase()) || (id.length >= 8 && text.includes(id.toLowerCase())),
    mask: (value) => masks.reduce((masked, pattern) => masked.replace(pattern, "\u25A1"), value),
  };
  sentCache.set(request, sent);
  return sent;
}

function collectLeaves(value: unknown, into: string[]): void {
  if (Array.isArray(value)) for (const item of value) collectLeaves(item, into);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) collectLeaves(item, into);
  else if (value !== null && value !== undefined) into.push(String(value));
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
