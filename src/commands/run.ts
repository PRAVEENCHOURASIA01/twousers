import type { Browser, Page } from "playwright-core";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "../config.js";
import { isLocalAddress, parseAppAddress, requireControl, SetupError } from "../ownership.js";
import { ProgressLine } from "../report/terminal.js";
import { send } from "../replay/client.js";
import { notRunning, requireDisposable, run as runAll } from "../run.js";
import { saveSession, type Session } from "../session.js";
import { ignoreInGit, loadSessionFile, openFolder, saveRun } from "../store.js";
import { confirm, finish, packRun, say, startBrowser, type Context } from "./shared.js";

const AUTH_FILE = "twousers.auth.mjs";

/** Explores the app, tests it and writes the report. */
export async function run(context: Context): Promise<number> {
  const { project, flags, screen } = context;
  const loaded = await loadConfig(project);
  const config: Config = { ...loaded, limits: { ...loaded.limits, ...(flags.maxPages ? { pages: flags.maxPages } : {}), ...(flags.maxMinutes ? { minutes: flags.maxMinutes } : {}) } };
  await checkControl(config);
  if (flags.testWrites) await askAboutChanges(context, config);

  const browser = await startBrowser(context, { headless: !flags.headed });
  const progress = new ProgressLine(screen);
  try {
    const sessions = await getSessions(context, config, browser);
    const outcome = await runAll({ config, sessions, browsers: { a: browser, b: browser, n: browser }, testWrites: flags.testWrites, onProgress: (state) => progress.update(state) });
    progress.clear();
    const packed = packRun(outcome);
    const { html } = await saveRun(await openFolder(project), packed);
    await ignoreInGit(project);
    return finish(context, packed.report, outcome, html);
  } finally {
    progress.clear();
    await browser.close().catch(() => {});
  }
}

/** Makes sure the person controls the app, and that it is running at all. */
export async function checkControl(config: Config): Promise<void> {
  const get = async (url: string) => (await send({ method: "GET", url, headers: { accept: "text/html" }, body: null })).response;
  await requireControl(config.app, config.proof, get);
  const app = parseAppAddress(config.app);
  if ((await get(app.href)).status === 0) throw notRunning(app.origin);
}

/** Explains once that records will change. Without a person to ask, `--yes` must be given. */
export async function askAboutChanges(context: Context, config: Config): Promise<void> {
  requireDisposable(config);
  say(context, "\nTesting changes edits real records in your app. TwoUsers changes one text field of user A's records as user B,\nchecks whether it worked, and puts the original text back. Use test accounts only.\n");
  const yes = await confirm(context, "Go ahead?");
  if (yes === null) throw new SetupError("Nobody is here to agree to changing records.", "Add --yes if the data of this app may change.");
  if (!yes) throw new SetupError("Nothing was tested or changed.", "Run `npx twousers run` without --test-writes to only test reading.");
}

type SignIn = (page: Page, user: { who: "a" | "b"; email: string; app: string }) => Promise<void>;

/** Uses `twousers.auth.mjs` when there is one, and the saved sessions otherwise. */
export async function getSessions({ project }: Context, config: Config, browser: Browser): Promise<{ a: Session; b: Session }> {
  const file = join(project, AUTH_FILE);
  if (!existsSync(file)) return { a: await loadSessionFile(project, "a"), b: await loadSessionFile(project, "b") };

  const { signIn } = (await import(pathToFileURL(file).href)) as { signIn?: SignIn };
  if (typeof signIn !== "function") throw new SetupError(`${AUTH_FILE} doesn't export a function called signIn.`, "It must contain: export async function signIn(page, user) { ... }");
  const as = async (who: "a" | "b"): Promise<Session> => {
    const context = await browser.newContext({ baseURL: config.app, ignoreHTTPSErrors: isLocalAddress(config.app) });
    try {
      const page = await context.newPage();
      await signIn(page, { who, email: config.users[who].email, app: config.app });
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
      return await saveSession(context);
    } catch (error) {
      throw new SetupError(`${AUTH_FILE} couldn't sign in user ${who.toUpperCase()}. ${String((error as Error).message).split("\n")[0]}`, "Check the steps in that file and the test passwords in your environment variables.");
    } finally {
      await context.close();
    }
  };
  return { a: await as("a"), b: await as("b") };
}
