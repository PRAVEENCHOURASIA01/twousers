import type { Browser, BrowserContext, BrowserContextOptions } from "playwright-core";
import { SetupError } from "./ownership.js";

export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

/** Everything a browser needs to be signed in again. Treated as a secret everywhere. */
export interface Session {
  storageState: StorageState;
  /** Some sign-in libraries keep their token here, and Playwright doesn't save it by itself. */
  sessionStorage: Record<string, Record<string, string>>;
}

/** Saves cookies, local storage, IndexedDB and session storage of a signed-in browser. */
export async function saveSession(context: BrowserContext): Promise<Session> {
  const sessionStorage: Session["sessionStorage"] = {};
  for (const page of context.pages()) {
    for (const frame of page.frames()) {
      const found = await frame.evaluate(() => [location.origin, { ...window.sessionStorage }] as const).catch(() => null);
      if (found && Object.keys(found[1]).length > 0) sessionStorage[found[0]] = found[1] as Record<string, string>;
    }
  }
  return { storageState: await context.storageState({ indexedDB: true }), sessionStorage };
}

/**
 * Opens a browser window with a saved session, and makes sure the session really arrived.
 *
 * Playwright 1.66 doesn't wait until IndexedDB has stored what it restores, so on a busy computer the window is
 * sometimes signed out. Sign-in libraries such as Firebase keep their session there. Then a fresh window is opened.
 */
export async function openSignedIn(browser: Pick<Browser, "newContext">, options: BrowserContextOptions, { storageState }: Session): Promise<BrowserContext> {
  const wanted = storedRecords(storageState);
  for (let attempt = 1; attempt <= 6; attempt++) {
    const context = await browser.newContext({ ...options, storageState });
    if (wanted === 0 || storedRecords(await context.storageState({ indexedDB: true })) >= wanted) return context;
    await context.close();
  }
  throw new SetupError("A saved session couldn't be put into the browser.", "Close other programs that keep this computer busy, then run again. If it stays like this, sign in again with `npx twousers login a` and `npx twousers login b`.");
}

function storedRecords({ origins }: StorageState): number {
  const databases = (origins as { indexedDB?: { stores: { records: unknown[] }[] }[] }[]).flatMap((origin) => origin.indexedDB ?? []);
  return databases.flatMap(({ stores }) => stores).reduce((sum, { records }) => sum + records.length, 0);
}
