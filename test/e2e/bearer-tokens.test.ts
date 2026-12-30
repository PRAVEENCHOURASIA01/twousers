import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PEOPLE, startLeakyTokens, type TokenApp } from "../../practice/leaky-tokens/server.mjs";
import { launchBrowser } from "../../src/browser.js";
import { checkConfig } from "../../src/config.js";
import { InvalidRun } from "../../src/replay/who.js";
import { run, type RunOptions } from "../../src/run.js";
import { signIn } from "../helpers/explore.js";
import { summary } from "../helpers/run.js";

let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser({})));
afterAll(() => browser?.close());

const { ananya, bilal } = PEOPLE;
const LEAKS = ["GET /v1/exports/:id", "GET /v1/projects/:id"];
const TRAPS = { "GET /v1/inbox": "nothing-leaked", "GET /v1/me": "nothing-leaked", "GET /v1/reports/:id": "protected" };

async function test(app: TokenApp, { config = {}, second = bilal, ...options }: Partial<Omit<RunOptions, "config">> & { config?: object; second?: typeof bilal } = {}) {
  const sessions = { a: await signIn(browser, app.url, ananya), b: await signIn(browser, app.url, second) };
  app.log.length = 0;
  return run({
    config: checkConfig({
      app: app.url,
      apiHosts: [app.apiUrl],
      users: { a: { email: ananya.email, secret: ananya.secret }, b: { email: bilal.email, secret: bilal.secret } },
      limits: { requestsPerSecond: 200 },
      ...config,
    }),
    sessions,
    browsers: { a: browser, b: browser, n: browser },
    testWrites: false,
    ...options,
  });
}

async function withApp(options: Parameters<typeof startLeakyTokens>[0], use: (app: TokenApp) => Promise<void>): Promise<void> {
  const app = await startLeakyTokens(options);
  try {
    await use(app);
  } finally {
    await app.close();
  }
}

describe.concurrent("bearer tokens on a separate API port, kept in IndexedDB", () => {
  it("finds the 2 leaks and no trap, while tokens run out every 4 seconds", async () => {
    await withApp({ tokenSeconds: 4 }, async (app) => {
      const outcome = await test(app);
      const result = summary(outcome);
      expect(result.leaks).toEqual(LEAKS);
      expect(result.pleaseCheck).toEqual([]);
      expect(result.rest).toMatchObject(TRAPS);
      expect(outcome.people.a.ids).toEqual([ananya.id]); // from the token and the profile answer
      const refreshes = app.log.filter(({ url }) => url === "/auth/refresh").length;
      expect(refreshes).toBeGreaterThan(0);
      expect(app.log.filter(({ url }) => url === "/auth/logout")).toEqual([]);
    });
  });

  it("slow testing, so tokens run out in the middle: same result", async () => {
    await withApp({ tokenSeconds: 3 }, async (app) => {
      const outcome = await test(app, { config: { limits: { requestsPerSecond: 12 } } });
      expect(summary(outcome).leaks).toEqual(LEAKS);
      expect(summary(outcome).rest).toMatchObject(TRAPS);
    });
  });

  it("the fixed app has no leaks", async () => {
    await withApp({ fixed: true }, async (app) => {
      const result = summary(await test(app));
      expect(result.leaks).toEqual([]);
      expect(result.pleaseCheck).toEqual([]);
      expect(result.exit).toBe(0);
    });
  });

  it.each([1, 8, 32])("testing %i requests at the same time gives the same result", async (parallel) => {
    await withApp({}, async (app) => {
      const result = summary(await test(app, { parallel }));
      expect(result.leaks).toEqual(LEAKS);
      expect(result.rest).toMatchObject(TRAPS);
    });
  });

  it("the API host isn't approved: invalid, and the message names the host", async () => {
    await withApp({}, async (app) => {
      const error = await test(app, { config: { apiHosts: [] } }).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InvalidRun);
      expect((error as InvalidRun).next).toContain(new URL(app.apiUrl).host);
    });
  });

  it("B can't refresh any more, or both are the same account: invalid", async () => {
    await withApp({ tokenSeconds: 2 }, async (app) => {
      const ended = test(app, { beforeTesting: async () => { app.endSessions(bilal.id); await new Promise((resolve) => setTimeout(resolve, 2500)); } });
      await expect(ended).rejects.toBeInstanceOf(InvalidRun);
    });
    await withApp({}, async (app) => {
      await expect(test(app, { second: ananya })).rejects.toBeInstanceOf(InvalidRun);
    });
  });
});
