// One complete TwoUsers run against the practice app, for scripts that need its real results.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { launchBrowser } = await load("dist/browser.js");
const { checkConfig } = await load("dist/config.js");
const { run } = await load("dist/run.js");
const { saveSession } = await load("dist/session.js");
const { startLeakyNotes, USERS } = await load("practice/leaky-notes/server.mjs");

/** The routes with a planted mistake, from the table in the brief. Not taken from what TwoUsers found. */
const PLANTED = [/^GET \/api\/notes\/:id$/, /^GET \/notes\/:id\/print$/, /^GET \/api\/orders\?/, /^GET \/files\//, /^GET \/api\/invoices\//, /^GET \/api\/me$/, /^PATCH \/api\/notes\//, /^POST \/graphql history$/];
export const isPlanted = (shape) => PLANTED.some((pattern) => pattern.test(shape));

export async function practiceRun() {
  const browser = await launchBrowser({});
  const app = await startLeakyNotes();
  try {
    const signIn = async ({ email, password }) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${app.url}/login`);
      await page.fill('[name="email"]', email);
      await page.fill('[name="password"]', password);
      await page.click("button");
      await page.waitForURL(`${app.url}/`);
      const session = await saveSession(context);
      await context.close();
      return session;
    };
    const { ananya, bilal } = USERS;
    const outcome = await run({
      config: checkConfig({ app: app.url, users: { a: { email: ananya.email, secret: ananya.secret }, b: { email: bilal.email, secret: bilal.secret } }, limits: { requestsPerSecond: 200 } }),
      sessions: { a: await signIn(ananya), b: await signIn(bilal) },
      browsers: { a: browser, b: browser, n: browser },
      testWrites: true,
    });
    /** Every request of A that was repeated as B, with the status B got. */
    const requests = [
      ...outcome.reads.map(({ shape, asB, request }) => ({ shape, status: asB.status, path: new URL(request.url).pathname, method: request.method })),
      ...outcome.writes.map(({ shape, statusForB, request }) => ({ shape, status: statusForB, path: new URL(request.url).pathname, method: request.method })),
    ];
    return { outcome, requests };
  } finally {
    await app.close();
    await browser.close();
  }
}

/** What both people get from one address when they simply ask for it, without TwoUsers. */
export async function askAsBoth(path, { fixed }) {
  const app = await startLeakyNotes({ fixed });
  try {
    const ask = async ({ email, password }) => {
      const signedIn = await fetch(`${app.url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email, password }) });
      const answer = await fetch(app.url + path, { headers: { cookie: signedIn.headers.get("set-cookie").split(";")[0] } });
      return { status: answer.status, statusText: answer.statusText, json: await answer.json() };
    };
    return { a: await ask(USERS.ananya), b: await ask(USERS.bilal) };
  } finally {
    await app.close();
  }
}
