import type { Browser } from "playwright-core";
import type { PracticeApp } from "../../practice/leaky-notes/server.mjs";
import { checkConfig } from "../../src/config.js";
import { exitCode, sortResults } from "../../src/findings.js";
import { run, type RunOptions, type RunOutcome } from "../../src/run.js";
import { signIn } from "./explore.js";
import { ananya, bilal } from "./people.js";

export interface PracticeRun {
  secrets?: boolean;
  signInAs?: { a?: typeof ananya; b?: typeof ananya };
  options?: Partial<RunOptions>;
  config?: object;
}

/** Signs both people in to a running practice app and runs TwoUsers against it. */
export async function runPractice(browser: Browser, app: PracticeApp, { secrets = true, signInAs, options, config }: PracticeRun = {}): Promise<RunOutcome> {
  const a = await signIn(browser, app.url, signInAs?.a ?? ananya);
  const b = await signIn(browser, app.url, signInAs?.b ?? bilal);
  app.log.length = 0;
  return run({
    config: checkConfig({
      app: app.url,
      users: { a: { email: ananya.email, ...(secrets ? { secret: ananya.secret } : {}) }, b: { email: bilal.email, ...(secrets ? { secret: bilal.secret } : {}) } },
      limits: { requestsPerSecond: 300 },
      ...config,
    }),
    sessions: { a, b },
    browsers: { a: browser, b: browser, n: browser },
    testWrites: true,
    ...options,
  });
}

/** The shapes of the findings, and the outcome of every other shape. */
export function summary(outcome: RunOutcome): { leaks: string[]; pleaseCheck: string[]; rest: Record<string, string>; exit: number } {
  const sorted = sortResults(outcome);
  return {
    leaks: sorted.leaks.map(({ shape }) => shape).sort(),
    pleaseCheck: sorted.pleaseCheck.map(({ shape }) => shape).sort(),
    rest: Object.fromEntries(sorted.rest.map(({ shape, examples }) => [shape, examples[0]!.outcome.kind])),
    exit: exitCode(sorted),
  };
}
