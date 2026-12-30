import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "../../src/browser.js";
import { checkConfig } from "../../src/config.js";
import { run } from "../../src/run.js";
import { signIn } from "../helpers/explore.js";
import { startSupabaseStandIn } from "../helpers/supabase.js";
import { summary } from "../helpers/run.js";

let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser({})));
afterAll(() => browser?.close());

// The real supabase-js client against a stand-in server. Real Supabase is not covered by this test.
describe.concurrent("an app built on Supabase", () => {
  it.each([{ rls: false }, { rls: true }])("Row Level Security on: $rls", async ({ rls }) => {
    const app = await startSupabaseStandIn({ rls });
    try {
      const { a, b } = app.people;
      const sessions = { a: await signIn(browser, app.url, a), b: await signIn(browser, app.url, b) };
      app.log.length = 0;
      const outcome = await run({
        config: checkConfig({ app: app.url, apiHosts: [app.apiUrl], users: { a: { email: a.email, secret: a.secret }, b: { email: b.email, secret: b.secret } }, limits: { requestsPerSecond: 200 } }),
        sessions,
        browsers: { a: browser, b: browser, n: browser },
        testWrites: false,
      });
      const result = summary(outcome);
      const holes = ["GET /rest/v1/notes?select=*&user_id=eq.:id", "GET /storage/v1/object/private/:id/:name", "POST /graphql/v1 notesCollection"];
      expect(result.leaks).toEqual(rls ? [] : holes);
      expect(result.pleaseCheck).toEqual([]);
      expect(result.rest).toMatchObject({ "GET /storage/v1/object/sign/private/:id/:name?token=:signature": "signed-link", "GET /auth/v1/user": "nothing-leaked", ...(rls ? { [holes[0]!]: "nothing-leaked", [holes[1]!]: "protected" } : {}) });
      expect(outcome.people.a.ids).toEqual([a.id]);
      expect(app.log.filter((line) => /logout|grant_type=password/.test(line))).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
