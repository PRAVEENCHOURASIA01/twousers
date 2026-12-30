import type { Person } from "../types.js";
import type { Proof } from "../judge/proof.js";
import { escapeRegex } from "../judge/proof.js";

export interface Segment {
  text: string;
  /** Whose data this is. Blue for A, orange for B, always with a small letter next to it. */
  owner?: "a" | "b";
}

export const SNIPPET_LENGTH = 500;

interface Mark {
  start: number;
  end: number;
  owner: "a" | "b";
}

/** Cuts out the text around the proof, at most 500 characters, and marks whose data each part is. */
export function snippet(text: string, marksFor: { a: RegExp[]; b: RegExp[] }): Segment[] {
  const marks = [...find(text, marksFor.a, "a"), ...find(text, marksFor.b, "b")].sort((x, y) => x.start - y.start || y.end - x.end);
  const first = marks.find(({ owner }) => owner === "a") ?? marks[0];
  const { start, end } = windowAround(text, first);

  const segments: Segment[] = [];
  const add = (from: number, to: number, owner?: "a" | "b"): void => {
    if (to > from) segments.push({ text: text.slice(from, to), ...(owner ? { owner } : {}) });
  };
  let at = start;
  for (const mark of marks) {
    const [from, to] = [Math.max(mark.start, at), Math.min(mark.end, end)];
    if (to <= from) continue;
    add(at, from);
    add(from, to, mark.owner);
    at = to;
  }
  add(at, end);
  if (start > 0) segments.unshift({ text: "\u2026 " });
  if (end < text.length) segments.push({ text: " \u2026" });
  return segments;
}

function windowAround(text: string, mark: Mark | undefined): { start: number; end: number } {
  if (text.length <= SNIPPET_LENGTH) return { start: 0, end: text.length };
  if (!mark) return { start: 0, end: SNIPPET_LENGTH };
  const length = Math.min(mark.end - mark.start, SNIPPET_LENGTH);
  const spare = SNIPPET_LENGTH - length;
  let start = Math.max(0, mark.start - Math.floor(spare / 3));
  const lineStart = text.lastIndexOf("\n", mark.start) + 1;
  const niceStart = text.indexOf("\n", start) + 1; // begin on a full line when there is one before the proof
  if (start > 0 && niceStart > 0 && niceStart <= lineStart) start = niceStart;
  return { start, end: Math.min(text.length, start + SNIPPET_LENGTH) };
}

function find(text: string, patterns: RegExp[], owner: "a" | "b"): Mark[] {
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length, owner })));
}

/** What to highlight for a person: their secret text, email, id in an owner field, and any extra values. */
export function marksOf(person: Person, proof: Proof[] = [], values: string[] = []): RegExp[] {
  const words = (text: string) => escapeRegex(text.trim()).replace(/\s+/g, "\\s+");
  const texts = [person.secret, person.email, ...values].filter((text): text is string => !!text && text.length >= 3).map((text) => new RegExp(words(text), "gi"));
  const ids = proof.filter(({ kind }) => kind === "id").map(({ field, value }) => new RegExp(`"?\\b${escapeRegex(field!.split(".").at(-1)!)}"?\\s*[:=]\\s*"?${escapeRegex(value)}\\b"?`, "gi"));
  return [...texts, ...ids];
}
