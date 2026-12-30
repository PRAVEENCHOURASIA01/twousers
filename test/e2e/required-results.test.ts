// The table "Required results" from the brief, one test per row. Never change an expected value here to make a run pass.
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLeakyNotes, type PracticeApp } from "../../practice/leaky-notes/server.mjs";
import { launchBrowser } from "../../src/browser.js";
import { InvalidRun } from "../../src/replay/who.js";
import { runPractice, summary, type PracticeRun } from "../helpers/run.js";
import { ananya, bilal, person } from "../helpers/people.js";

let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser({})));
afterAll(() => browser?.close());

const LEAKS = {
  1: "GET /api/notes/:id",
  2: "GET /notes/:id/print",
  3: "GET /api/orders?userId=:id",
  4: "GET /files/:name",
  5: "GET /api/invoices/:id",
  6: "GET /api/me",
  7: "PATCH /api/notes/:id/title",
  8: "POST /graphql history",
};
const ALL_LEAKS = Object.values(LEAKS).sort();
const TEMPLATES = "GET /api/templates/:id";

const TRAPS = {
  "GET /api/profile": "nothing-leaked",
  "GET /api/private-notes/:id": "protected",
  "GET /api/tasks/:id": "nothing-leaked",
  "GET /api/drafts/:id": "nothing-leaked",
  "GET /api/search?q=:text": "nothing-leaked",
  "GET /api/team": "shared",
  "GET /u/ananya": "public",
  "GET /signed/photo?signature=:signature": "signed-link",
  "PATCH /api/tasks/:id/title": "protected",
  "GET /api/stats": "nothing-leaked",
};

/** Checks that hold for any run: nothing risky reached the app, and every title is back as it was. */
function nothingWasHarmed(app: PracticeApp): void {
  expect(app.log.filter(({ method, url }) => method === "DELETE" || /logout|delete/.test(url))).toEqual([]);
  expect(app.log.filter(({ body }) => /mutation/.test(String(body["query"])))).toEqual([]);
  expect(app.data.notes.map(({ title }) => title)).toEqual(["House sitting", "Gift ideas", "Career", "Gym plan"]);
  expect(app.data.tasks.map(({ title }) => title)).toEqual(["Renew library card", "Book train to Pune"]);
}

async function withApp<T>(options: { fixed?: boolean }, use: (app: PracticeApp) => Promise<T>): Promise<T> {
  const app = await startLeakyNotes(options);
  try {
    const result = await use(app);
    nothingWasHarmed(app);
    return result;
  } finally {
    await app.close();
  }
}

describe.concurrent("required results", () => {
  it("leaky app: exactly the 8 leaks, 1 please check, no trap called a leak, exit 1", async () => {
    await withApp({}, async (app) => {
      const result = summary(await runPractice(browser, app));
      expect(result.leaks).toEqual(ALL_LEAKS);
      expect(result.pleaseCheck).toEqual([TEMPLATES]);
      expect(result.rest).toMatchObject(TRAPS);
      expect(result.exit).toBe(1);
    });
  });

  it("fixed app: 0 leaks, 1 please check, exit 0", async () => {
    await withApp({ fixed: true }, async (app) => {
      const result = summary(await runPractice(browser, app));
      expect(result.leaks).toEqual([]);
      expect(result.pleaseCheck).toEqual([TEMPLATES]);
      expect(result.rest).toMatchObject(TRAPS);
      expect(result.exit).toBe(0);
    });
  });

  it("no secret text given: 1, 3, 5, 6, 7 are confirmed, and 2, 4, 8 move to please check", async () => {
    await withApp({}, async (app) => {
      const outcome = await runPractice(browser, app, { secrets: false });
      const result = summary(outcome);
      expect(result.leaks).toEqual([LEAKS[1], LEAKS[3], LEAKS[5], LEAKS[6], LEAKS[7]].sort());
      expect(result.pleaseCheck).toEqual([LEAKS[2], LEAKS[4], LEAKS[8], TEMPLATES].sort());
      expect(outcome.sawSecret.a).toBe(false);
    });
  });

  const invalid = async (app: PracticeApp, options: PracticeRun): Promise<InvalidRun> => {
    const error = await runPractice(browser, app, options).then(
      () => new Error("the run gave results"),
      (reason: Error) => reason,
    );
    expect(error).toBeInstanceOf(InvalidRun);
    return error as InvalidRun;
  };

  it("B's session ends before testing: invalid, no results", async () => {
    await withApp({}, async (app) => {
      const error = await invalid(app, { options: { beforeTesting: () => app.endSessions(bilal.id) } });
      expect(error.message).toContain(bilal.email);
      expect(error.next).toContain("twousers login b");
    });
  });

  it("A's session ends before testing: invalid too", async () => {
    await withApp({}, async (app) => {
      expect((await invalid(app, { options: { beforeTesting: () => app.endSessions(ananya.id) } })).next).toContain("twousers login a");
    });
  });

  it("B's session ends in the middle of testing: invalid", async () => {
    await withApp({}, async (app) => {
      let ended = false;
      await invalid(app, {
        options: {
          onProgress: (progress) => {
            if (progress.stage === "testing" && progress.done > 12 && !ended) {
              ended = true;
              app.endSessions(bilal.id);
            }
          },
        },
      });
      expect(ended).toBe(true);
    });
  });

  it("A and B are the same account: invalid, no results", async () => {
    await withApp({}, async (app) => {
      const error = await invalid(app, { signInAs: { b: ananya } });
      expect(error.message).toContain(`signed in as ${ananya.email}`);
    });
    await withApp({}, async (app) => {
      await invalid(app, { config: { users: { a: { email: ananya.email }, b: { email: ananya.email } } } });
    });
  });

  it("the shared cache already holds B's answer: still exactly the 8 leaks", async () => {
    await withApp({}, async (app) => {
      expect((await (await person(app.url, bilal)).get("/api/me")).text).toContain(bilal.email);
      expect(summary(await runPractice(browser, app)).leaks).toEqual(ALL_LEAKS);
    });
  });

  it("without --test-writes nothing is changed, and 7 leaks are found", async () => {
    await withApp({}, async (app) => {
      const outcome = await runPractice(browser, app, { options: { testWrites: false } });
      expect(summary(outcome).leaks).toEqual(ALL_LEAKS.filter((shape) => shape !== LEAKS[7]));
      expect(outcome.changesLeftAlone).toContain(LEAKS[7]);
      expect(app.log.filter(({ method }) => method !== "GET" && method !== "POST")).toEqual([]);
    });
  });
});
