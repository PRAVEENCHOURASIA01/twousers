import { group, type Group } from "./judge/group.js";
import type { ReadResult } from "./replay/reads.js";
import type { WriteResult } from "./replay/writes.js";
import type { RunOutcome } from "./run.js";

export type Result = ReadResult | WriteResult;

export interface Sorted {
  leaks: Group<Result>[];
  pleaseCheck: Group<Result>[];
  /** Everything that turned out fine or couldn't be tested. */
  rest: Group<Result>[];
}

/** Turns separate results into findings, the most serious first. */
export function sortResults(outcome: Pick<RunOutcome, "reads" | "writes">): Sorted {
  const groups = group<Result>([...outcome.reads, ...outcome.writes]);
  const is = (...kinds: string[]) => groups.filter(({ examples }) => kinds.includes(examples[0]!.outcome.kind));
  const [leaks, pleaseCheck] = [is("leak", "write-leak"), is("please-check")];
  return { leaks, pleaseCheck, rest: groups.filter((entry) => !leaks.includes(entry) && !pleaseCheck.includes(entry)) };
}

/** 0: no leaks found, 1: leaks found. With `strict`, "please check" counts too. */
export function exitCode({ leaks, pleaseCheck }: Pick<Sorted, "leaks" | "pleaseCheck">, strict = false): 0 | 1 {
  return leaks.length > 0 || (strict && pleaseCheck.length > 0) ? 1 : 0;
}
