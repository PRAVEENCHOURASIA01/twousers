import type { Browser } from "playwright-core";
import { checkConfig } from "../config.js";
import { ProgressLine } from "../report/terminal.js";
import { run } from "../run.js";
import { saveSession, type Session } from "../session.js";
import { openFolder, saveRun } from "../store.js";
import { finish, openFile, packRun, say, startBrowser, type Context } from "./shared.js";

interface PracticeModule {
  USERS: Record<"ananya" | "bilal", { email: string; password: string; secret: string }>;
  startLeakyNotes(options: { fixed: boolean }): Promise<{ url: string; close(): Promise<void> }>;
}

/** Starts the practice app, runs everything against it and opens the report. Needs no setup. */
export async function demo(context: Context): Promise<number> {
  const { flags, screen, project } = context;
  const { startLeakyNotes, USERS } = (await import(new URL("../../practice/leaky-notes/server.mjs", import.meta.url).href)) as PracticeModule;
  const visible = canShowWindows() && !flags.headless;
  say(context);
  say(context, flags.fixed ? "Leaky Notes, with every mistake corrected." : "Leaky Notes is a small practice app with 8 planted mistakes. It runs only on this computer.");
  say(context, `Ananya is user A and Bilal is user B.${visible ? " Watch the two windows: left is A, right is B." : ""}`);
  say(context);

  const app = await startLeakyNotes({ fixed: flags.fixed });
  const browsers: Browser[] = [];
  const open = async (position?: string): Promise<Browser> => {
    const browser = await startBrowser(context, { headless: position === undefined, args: position ? [`--window-position=${position}`, "--window-size=760,820"] : [] });
    browsers.push(browser);
    return browser;
  };
  const progress = new ProgressLine(screen);
  try {
    const hidden = await open();
    const [forA, forB] = visible ? await Promise.all([open("0,40"), open("780,40")]) : [hidden, hidden];
    const signIn = async ({ email, password }: PracticeModule["USERS"]["ananya"]): Promise<Session> => {
      const browser = await hidden.newContext();
      const page = await browser.newPage();
      await page.goto(`${app.url}/login`);
      await page.fill('[name="email"]', email);
      await page.fill('[name="password"]', password);
      await page.click("button");
      await page.waitForURL(`${app.url}/`);
      const session = await saveSession(browser);
      await browser.close();
      return session;
    };
    const [a, b] = await Promise.all([signIn(USERS.ananya), signIn(USERS.bilal)]);
    const outcome = await run({
      config: checkConfig({
        app: app.url,
        users: { a: { email: USERS.ananya.email, secret: USERS.ananya.secret }, b: { email: USERS.bilal.email, secret: USERS.bilal.secret } },
        // The practice app runs on this computer, so there is no need to go easy on it.
        limits: { requestsPerSecond: 60 },
      }),
      sessions: { a, b },
      browsers: { a: forA!, b: forB!, n: hidden },
      ...(visible ? { contextOptions: { viewport: { width: 760, height: 700 } } } : {}),
      testWrites: true,
      onProgress: (state) => progress.update(state),
    });
    progress.clear();
    const packed = packRun(outcome, true);
    const { html } = await saveRun(await openFolder(project, "demo"), packed);
    const code = finish(context, packed.report, outcome, html);
    if (!flags.fixed) say(context, "To test your own app: npx twousers init\n");
    if (flags.open && screen.isTTY && !process.env["CI"]) openFile(html);
    return code;
  } finally {
    progress.clear();
    await Promise.allSettled(browsers.map((browser) => browser.close()));
    await app.close();
  }
}

/** Build servers and remote shells have no screen to show a browser on. */
export function canShowWindows(): boolean {
  if (process.env["CI"]) return false;
  return process.platform !== "linux" || !!process.env["DISPLAY"] || !!process.env["WAYLAND_DISPLAY"];
}
