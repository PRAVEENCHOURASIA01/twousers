import type { Browser } from "playwright-core";
import { loadConfig, type Config } from "../config.js";
import { explore, type Exploration } from "../explore/explorer.js";
import { uninterrupted } from "../interrupt.js";
import { seriousness } from "../judge/group.js";
import type { Verdict } from "../judge/judge.js";
import type { WriteVerdict } from "../judge/writes.js";
import { Limiter } from "../limiter.js";
import { parseAppAddress, SetupError } from "../ownership.js";
import { testOne, type ReadContext } from "../replay/reads.js";
import { testWrite } from "../replay/writes.js";
import { connect, type Connected } from "../run.js";
import { paint } from "../report/terminal.js";
import { fingerprint, loadRun, type LastRun, type SavedTest } from "../store.js";
import type { HttpRequest } from "../types.js";
import { askAboutChanges, checkControl, getSessions } from "./run.js";
import { say, startBrowser, type Context } from "./shared.js";

/** Tests one finding again after a fix, without exploring the whole app. */
export async function verify(context: Context, id: string | undefined): Promise<number> {
  const { project, flags } = context;
  const last = await loadRun(project);
  const known = [...last.report.findings, ...last.report.pleaseCheck];
  const finding = known.find((item) => item.id === id);
  if (!finding || !id) {
    const list = known.map((item) => `  ${item.id.padEnd(24)} ${item.title}`).join("\n");
    throw new SetupError(id ? `The last run has no finding called "${id}".` : "Say which finding to test again.", known.length ? `These are the findings of the last run:\n\n${list}` : "The last run had no findings.");
  }
  const config = await loadConfig(project);
  await checkControl(config);
  const tests = last.tests[id]!;
  if (tests.some(({ change }) => change)) await askAboutChanges(context, config);

  const browser = await startBrowser(context, { headless: !flags.headed });
  try {
    const verdicts = await testAgain(context, config, browser, last, tests);
    const worst = verdicts.sort((x, y) => seriousness(x) - seriousness(y))[0]!;
    const { bold } = paint(context.screen);
    say(context, `\n${bold(finding.title)}\n${finding.route}\n`);
    if (flags.json) context.output(`${JSON.stringify({ id, route: finding.route, results: verdicts.map(({ kind }) => kind) })}\n`);
    const untested = verdicts.find((verdict) => verdict.kind === "could-not-test");
    if (seriousness(worst) < 3) {
      say(context, `${bold("Still there.")} User B can still reach user A's data here.\n`);
      return 1;
    }
    // When A can't use the feature any more, nothing can be said about B.
    if (untested) {
      say(context, `${bold("I couldn't tell.")} ${untested.reason} If user A can no longer use this, the fix goes too far.\n`);
      return 2;
    }
    if (worst.kind === "please-check") {
      say(context, `${bold("Please check.")} There is no proof of a leak, but user B still gets values that only user A had seen.\n`);
      return flags.strict ? 1 : 0;
    }
    say(context, `${bold("Fixed here.")} User B no longer gets user A's data from this route, and user A still can use it.\nRun \`npx twousers run\` to test the whole app again.\n`);
    return 0;
  } finally {
    await browser.close().catch(() => {});
  }
}

async function testAgain(context: Context, config: Config, browser: Browser, last: LastRun, tests: SavedTest[]): Promise<(Verdict | WriteVerdict)[]> {
  const app = parseAppAddress(config.app);
  const sessions = await getSessions(context, config, browser);
  const limiter = new Limiter(config.limits.requestsPerSecond);
  // A few pages are enough: the ones that show who is signed in, and for A the ones the finding came from.
  const visit = (who: "a" | "b" | "n"): Promise<Exploration> =>
    explore(browser, {
      who, app, limiter,
      session: who === "n" ? null : sessions[who],
      startPages: who === "n" ? [] : [...new Set([...last.whoPages[who], ...(who === "a" ? tests.map(({ page }) => page) : [])])],
      readOnlyPosts: config.readOnlyPosts, skipWords: config.skipWords,
      maxPages: 6, onlyStartPages: true, deadline: Date.now() + 60_000,
    });
  const [a, b, n] = await Promise.all([visit("a"), visit("b"), visit("n")]);
  const explorations = { a, b, n };
  try {
    const connected = await connect({ config, sessions, explorations, limiter });
    const { asA, asB } = connected;
    // Values are only known by their fingerprint, which is enough to tell whether B had seen them before.
    const seen = new Set(last.seen);
    const seenByOthers = { has: (value: string) => seen.has(fingerprint(value)) } as ReadonlySet<string>;
    const verdicts: (Verdict | WriteVerdict)[] = [];
    for (const saved of tests) {
      const request = withSignIn(saved, connected);
      if (saved.change) {
        const test = { key: saved.key, shape: saved.shape, page: saved.page, request };
        verdicts.push((await uninterrupted(() => testWrite(test, { a: asA, b: asB, recordedByA: a.recorder.exchanges }))).outcome);
        continue;
      }
      const reads: ReadContext = {
        a: asA, b: asB, visitor: connected.visitor, who: connected.who, parallel: 1, refresh: connected.refresh, seenByOthers,
        reachedByB: new Set(saved.reachedByB ? [saved.key] : []), reachedByVisitor: new Set(saved.reachedByVisitor ? [saved.key] : []),
      };
      verdicts.push((await testOne({ key: saved.key, shape: saved.shape, page: saved.page, request }, reads)).outcome);
    }
    await connected.confirm();
    return verdicts;
  } finally {
    await Promise.allSettled([a, b, n].map(({ page }) => page.context().close()));
  }
}

/** Puts A's current sign-in headers back, because they aren't saved with the finding. */
function withSignIn({ request }: SavedTest, { asA }: Connected): HttpRequest {
  const { host } = new URL(request.url);
  const headers = { ...request.headers };
  for (const name of request.authHeaders) {
    const value = asA.valuesOf(host, name).at(-1);
    if (value !== undefined) headers[name] = value;
  }
  return { method: request.method, url: request.url, headers, body: request.body === null ? null : Buffer.from(request.body, "base64") };
}
