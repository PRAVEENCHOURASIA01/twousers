import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startLeakyNotes, USERS } from "../../practice/leaky-notes/server.mjs";
import { login } from "../../src/commands/login.js";
import type { Context } from "../../src/commands/shared.js";
import type { Report } from "../../src/report/build.js";
import { cli, withFolder } from "../helpers/cli.js";

// The way people use it: init, login a, login b, run. A test plays the person at the browser window.
const { ananya, bilal } = USERS;
let opened: Browser[] = [];

beforeEach(() => {
  opened = [];
  const launch = chromium.launch.bind(chromium);
  // The same browser the command opens, only without a visible window, and within reach of the test.
  vi.spyOn(chromium, "launch").mockImplementation(async (options) => {
    expect(options?.headless).toBe(false); // people must see it
    const browser = await launch({ ...options, headless: true });
    opened.push(browser);
    return browser;
  });
  vi.stubEnv("CI", "");
  vi.stubEnv("DISPLAY", ":0");
});
afterEach(() => (vi.restoreAllMocks(), vi.unstubAllEnvs()));

/** Runs `login` while `person` acts in the window. `pressEnter` ends it like the Enter key in the terminal. */
async function loginAs(project: string, who: "a" | "b", person: (page: Page, pressEnter: () => void) => Promise<void>): Promise<{ code: number; said: string }> {
  let pressEnter = (): void => {};
  const enter = new Promise<string>((resolve) => (pressEnter = () => resolve("")));
  let said = "";
  const context = { project, flags: {}, output: () => {}, ask: () => enter, screen: { isTTY: false, colour: false, columns: 80, write: (text: string) => void (said += text) } } as unknown as Context;
  const done = login(context, who);
  await vi.waitUntil(() => said.includes("Sign in as"), { timeout: 20_000 });
  await person(opened.at(-1)!.contexts()[0]!.pages()[0]!, pressEnter);
  return { code: await done, said };
}

const signIn = async (page: Page, user: typeof ananya): Promise<void> => {
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.fill('[name="email"]', user.email);
  await page.fill('[name="password"]', user.password);
  await page.click("button");
  await page.getByText(`Hello, ${user.name.split(" ")[0]}`).waitFor();
};

it("init, login a, login b and run find the leaks, and a session that ended is noticed", async () => {
  await withFolder(async (folder) => {
    const app = await startLeakyNotes();
    try {
      await cli(folder, ["init", "--app", app.url, "--a-email", ananya.email, "--a-secret", ananya.secret, "--b-email", bilal.email, "--b-secret", bilal.secret]);
      const path = join(folder, "twousers.config.json");
      await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), limits: { requestsPerSecond: 200 } }));

      const first = await loginAs(folder, "a", async (page, pressEnter) => {
        await signIn(page, ananya);
        pressEnter();
      });
      expect(first).toMatchObject({ code: 0, said: expect.stringContaining(`Sign in as ${ananya.email}`) });
      expect(first.said).toContain("Next: npx twousers login b");
      const second = await loginAs(folder, "b", async (page) => {
        await signIn(page, bilal);
        await page.waitForTimeout(800); // the session is saved again and again while the window is open
        await page.close(); // this person closes the window instead of pressing Enter
      });
      expect(second.said).toContain("Next: npx twousers run");

      for (const who of ["a", "b"]) {
        const file = join(folder, ".twousers", `session-${who}.json`);
        if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
        const saved = await readFile(file, "utf8");
        expect(saved).toContain("sid");
        for (const { password } of [ananya, bilal]) expect(saved).not.toContain(password);
      }

      const run = await cli(folder, ["run", "--json"]);
      expect(run.code).toBe(1);
      expect((JSON.parse(run.out) as Report).findings).toHaveLength(7); // the eighth needs --test-writes

      app.endSessions(bilal.id);
      const later = await cli(folder, ["run"]);
      expect([later.code, later.err]).toEqual([2, expect.stringContaining("npx twousers login b")]);
    } finally {
      await app.close();
    }
  });
});

it("a window that is closed without signing in saves nothing", async () => {
  await withFolder(async (folder) => {
    const app = await startLeakyNotes();
    try {
      await cli(folder, ["init", "--app", app.url, "--a-email", ananya.email, "--b-email", bilal.email]);
      await expect(loginAs(folder, "a", async (page) => page.close())).rejects.toMatchObject({ name: "SetupError", message: expect.stringContaining("weren't signed in") });
      await expect(stat(join(folder, ".twousers", "session-a.json"))).rejects.toThrow();
    } finally {
      await app.close();
    }
  });
});
