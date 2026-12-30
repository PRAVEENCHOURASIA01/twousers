import type { BrowserContext } from "playwright-core";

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
