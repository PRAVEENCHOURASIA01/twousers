import type { Verdict } from "./judge.js";
import type { WriteVerdict } from "./writes.js";

export type Outcome = Verdict | WriteVerdict;

/** How serious a result is. Lower numbers come first in the report. */
export function seriousness(outcome: Outcome): number {
  if (outcome.kind === "leak") return outcome.noSignIn ? 0 : 2;
  if (outcome.kind === "write-leak") return 1;
  if (outcome.kind === "please-check") return 3;
  return 4;
}

export interface Group<T> {
  shape: string;
  /** The most serious result first. */
  examples: T[];
}

/**
 * Puts results of the same shape together, so `/api/notes/101` and `/api/notes/102` become one finding with two
 * examples. When one of them is a proven leak, a "please check" of the same shape is another example of that leak,
 * not a separate finding. The order of the input never changes the output.
 */
export function group<T extends { shape: string; key: string; outcome: Outcome }>(results: T[]): Group<T>[] {
  const groups = new Map<string, Group<T>>();
  const ordered = [...results].sort((x, y) => seriousness(x.outcome) - seriousness(y.outcome) || compare(x.shape, y.shape) || compare(x.key, y.key));
  for (const result of ordered) {
    const id = `${seriousness(result.outcome) <= 3 ? "finding" : result.outcome.kind} ${result.shape}`;
    const existing = groups.get(id);
    if (existing) existing.examples.push(result);
    else groups.set(id, { shape: result.shape, examples: [result] });
  }
  return [...groups.values()];
}

const compare = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
