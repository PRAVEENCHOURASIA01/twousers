import type { BrowserContext, Page } from "playwright-core";
import { loadConfig } from "../config.js";
import { parseAppAddress, requireControl, SetupError } from "../ownership.js";
import { send } from "../replay/client.js";
import { saveSession, type Session } from "../session.js";
import { ignoreInGit, saveSessionFile } from "../store.js";
import { canShowWindows } from "./demo.js";
import { say, startBrowser, type Context } from "./shared.js";

/** Opens a real browser. The person signs in by hand, and only the session is saved, never the password. */
export async function login(context: Context, who: string | undefined): Promise<number> {
  if (who !== "a" && who !== "b") throw new SetupError("Say which user is signing in.", "Run `npx twousers login a` or `npx twousers login b`.");
  const config = await loadConfig(context.project);
  await requireControl(config.app, config.proof, async (url) => (await send({ method: "GET", url, headers: {}, body: null })).response);
  if (!canShowWindows()) throw new SetupError("Signing in by hand needs a screen, and this computer doesn't have one.", "For build servers, add a twousers.auth.mjs file that signs in with test passwords. See https://github.com/PRAVEENCHOURASIA01/twousers#in-ci");
  const { email } = config.users[who];
  const browser = await startBrowser(context, { headless: false });
  try {
    const browserContext = await browser.newContext({ viewport: null });
    const page = await browserContext.newPage();
    await page.goto(parseAppAddress(config.app).href).catch(() => {
      throw new SetupError(`${config.app} didn't open.`, "Start your app first, then try again.");
    });
    say(context, `\nSign in as ${email} in the browser window.\nWhen you see your own data, come back here and press Enter, or just close the window.\n`);

    const session = await captureSession(browserContext, page, context.ask("").then((answer) => answer !== null));
    const empty = !session || (session.storageState.cookies.length === 0 && session.storageState.origins.length === 0 && Object.keys(session.sessionStorage).length === 0);
    if (empty) throw new SetupError("The browser had no session, so you weren't signed in yet.", `Run \`npx twousers login ${who}\` again and sign in before you close the window.`);
    await saveSessionFile(context.project, who, session!);
    await ignoreInGit(context.project);
    say(context, `Saved the session of user ${who.toUpperCase()} in .twousers/, readable only by you.`);
    say(context, who === "a" ? "Next: npx twousers login b\n" : "Next: npx twousers run\n");
    return 0;
  } finally {
    await browser.close().catch(() => {});
    process.stdin.unref?.();
  }
}

/**
 * Waits until the person presses Enter or closes the window, and returns the session as it was at that moment.
 * It is saved again and again in between, because nothing can be read once the window is closed.
 */
export async function captureSession(browserContext: BrowserContext, page: Page, answered: Promise<boolean>): Promise<Session | null> {
  let session: Session | null = null;
  let done = false;
  page.on("close", () => (done = true));
  browserContext.on("close", () => (done = true));
  void answered.then((yes) => (done ||= yes));
  while (!done) {
    session = await saveSession(browserContext).catch(() => session);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return saveSession(browserContext).catch(() => session);
}
