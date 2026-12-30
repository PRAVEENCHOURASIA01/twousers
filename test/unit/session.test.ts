import type { Browser, BrowserContext } from "playwright-core";
import { describe, expect, it } from "vitest";
import { openSignedIn, type Session } from "../../src/session.js";

const state = (...records: unknown[]) => ({ cookies: [], origins: [{ origin: "http://x", localStorage: [], indexedDB: [{ name: "auth", version: 1, stores: [{ name: "tokens", records }] }] }] });
const session = (storageState: object) => ({ storageState, sessionStorage: {} }) as unknown as Session;

/** A browser that loses the stored session for the first few windows, as Playwright does on a busy computer. */
function busyBrowser(lost: number) {
  const opened: { closed: boolean }[] = [];
  const browser = {
    newContext: async () => {
      const context = { closed: false, storageState: async () => (opened.length <= lost ? state() : state({ value: "token" })), close: async () => void (context.closed = true) };
      opened.push(context);
      return context as unknown as BrowserContext;
    },
  } as Pick<Browser, "newContext">;
  return { browser, opened };
}

describe("opening a window with a saved session", () => {
  it("opens another window when the session got lost, and closes the empty ones", async () => {
    const { browser, opened } = busyBrowser(2);
    const context = await openSignedIn(browser, {}, session(state({ value: "token" })));
    expect(opened.map(({ closed }) => closed)).toEqual([true, true, false]);
    expect(context).toBe(opened[2]);
  });
  it("doesn't look twice when nothing is kept in IndexedDB", async () => {
    const { browser, opened } = busyBrowser(9);
    await openSignedIn(browser, {}, session({ cookies: [], origins: [] }));
    expect(opened).toHaveLength(1);
  });
  it("says so when it never works, instead of testing signed out", async () => {
    const { browser, opened } = busyBrowser(99);
    await expect(openSignedIn(browser, {}, session(state({ value: "token" })))).rejects.toMatchObject({ name: "SetupError" });
    expect(opened.every(({ closed }) => closed)).toBe(true);
  });
});
