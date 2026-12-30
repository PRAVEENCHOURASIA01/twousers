import type { Exchange, HttpRequest, HttpResponse, Person } from "../types.js";
import { requestKey } from "../shape.js";
import { isSuccess } from "./judge.js";
import { findProof } from "./proof.js";
import { read } from "./read.js";

/**
 * Section 5a: prove who is who. An answer proves that a session belongs to a person when it holds
 * that person's email or id, does not hold the other person's, and isn't repeating the request.
 */
export function showsOnly(person: Person, other: Person, request: HttpRequest, response: HttpResponse): boolean {
  if (!names(person, request, response)) return false;
  // Look for the other person as if the request were empty, so naming them always counts against it.
  const emptyRequest = { ...request, body: null, headers: {}, url: new URL("/", request.url).href };
  return findProof({ ...other, secret: "" }, emptyRequest, read(response)).length === 0;
}

/** True when the answer holds this person's email or id and the request did not. */
export function names(person: Person, request: HttpRequest, response: HttpResponse): boolean {
  return isSuccess(response) && findProof({ ...person, secret: "" }, request, read(response)).length > 0;
}

/** Recorded answers that could prove who a person is, the most promising first. */
export function identityCandidates(person: Person, other: Person, recorded: Exchange[]): Exchange[] {
  const seen = new Set<string>();
  const score = ({ request, response }: Exchange): number => {
    const reading = read(response);
    const profileLike = /\b(me|profile|session|whoami|account|user|users|viewer)\b/i.test(new URL(request.url).pathname) ? 0 : 2;
    return profileLike + (reading.kind === "json" ? 0 : 1) + (request.method === "GET" ? 0 : 1) + response.body.length / 1e6;
  };
  return recorded
    .filter(({ request, response }) => {
      const key = requestKey(request);
      if (seen.has(key) || !showsOnly(person, other, request, response)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => score(x) - score(y) || (requestKey(x.request) < requestKey(y.request) ? -1 : 1));
}

export interface IdentityAnswers {
  /** The same request, repeated now as the person it should prove. */
  self: HttpResponse;
  /** Repeated with no sign-in at all. */
  signedOut: HttpResponse;
  /** Repeated as the other person. */
  other: HttpResponse;
  /** Whether the other person's browser sent this exact request while exploring. */
  otherReachedIt: boolean;
}

/**
 * Decides whether a repeated answer really proves that `person` is signed in.
 *
 * - A signed-out visitor must not get it. Otherwise a leak that shows B's email to everyone would
 *   "prove" B is signed in after B's session has ended.
 * - It must depend on who asks. Either the other person gets something else, or the other person's
 *   browser never sent this request. Otherwise two browsers signed in as the same person would pass.
 */
export function provesIdentity(person: Person, other: Person, request: HttpRequest, answers: IdentityAnswers): boolean {
  if (!showsOnly(person, other, request, answers.self)) return false;
  if (names(person, request, answers.signedOut)) return false;
  return !names(person, request, answers.other) || !answers.otherReachedIt;
}

/** Finds a person's user id next to their email in an answer, such as `{ id: 1, email: "ananya@..." }`. */
export function findIds(person: Person, recorded: Exchange[]): string[] {
  const found = new Set<string>();
  const wanted = person.email.toLowerCase();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value === null || typeof value !== "object") return;
    const entries = Object.entries(value);
    const holdsEmail = entries.some(([key, item]) => /e-?mail/i.test(key) && typeof item === "string" && item.toLowerCase() === wanted);
    if (holdsEmail) {
      for (const [key, item] of entries) {
        const isId = /^(id|_id|uid|sub|user_?id|localId)$/i.test(key);
        if (isId && (typeof item === "string" || typeof item === "number") && String(item) !== "") found.add(String(item));
      }
    }
    entries.forEach(([, item]) => visit(item));
  };
  for (const { response } of recorded) {
    if (isSuccess(response)) visit(read(response).json);
  }
  return [...found].sort();
}

/** Reads the user id from a JSON Web Token without checking it. Only used to know which id to look for. */
export function idFromToken(token: string): { id: string; email: string | null } | null {
  const part = /^[\w-]+\.([\w-]+)\.[\w-]*$/.exec(token.replace(/^Bearer\s+/i, "").trim())?.[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    const id = claims.sub ?? claims.user_id ?? claims.uid;
    return typeof id === "string" || typeof id === "number" ? { id: String(id), email: typeof claims.email === "string" ? claims.email : null } : null;
  } catch {
    return null;
  }
}
