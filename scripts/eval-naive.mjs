// Compares TwoUsers with the simplest possible check, "did user B get a 200?", on the practice app: npm run eval:naive
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { launchBrowser } = await load("dist/browser.js");
const { checkConfig } = await load("dist/config.js");
const { sortResults } = await load("dist/findings.js");
const { run } = await load("dist/run.js");
const { saveSession } = await load("dist/session.js");
const { startLeakyNotes, USERS } = await load("practice/leaky-notes/server.mjs");

/** The routes with a planted mistake, from the table in the README. Not taken from what TwoUsers found. */
const PLANTED = [/^GET \/api\/notes\/:id$/, /^GET \/notes\/:id\/print$/, /^GET \/api\/orders\?/, /^GET \/files\//, /^GET \/api\/invoices\//, /^GET \/api\/me$/, /^PATCH \/api\/notes\//, /^POST \/graphql history$/];
const isPlanted = (shape) => PLANTED.some((pattern) => pattern.test(shape));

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
  const tested = [...outcome.reads.map(({ shape, asB }) => ({ shape, status: asB.status })), ...outcome.writes.map(({ shape, statusForB }) => ({ shape, status: statusForB }))];
  const flagged = tested.filter(({ status }) => status >= 200 && status < 300);
  const real = flagged.filter(({ shape }) => isPlanted(shape));
  const { leaks, pleaseCheck } = sortResults(outcome);
  const wrong = leaks.filter(({ shape }) => !isPlanted(shape));
  console.log(`Requests of user A repeated as user B: ${tested.length}`);
  console.log(`"Did B get a 200?" flags ${flagged.length}. ${real.length} are real, ${flagged.length - real.length} are false alarms.`);
  console.log(`TwoUsers reports ${leaks.length} leaks covering ${leaks.reduce((sum, { examples }) => sum + examples.length, 0)} requests. ${wrong.length} are false alarms. It asks a person to check ${pleaseCheck.length} more.`);
} finally {
  await app.close();
  await browser.close();
}
