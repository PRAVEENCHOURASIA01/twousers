// Measures how often an AI's suggestion really fixes a leak: npm run eval:fixes
//
// For each planted leak of the practice app it finds the code, asks the AI, applies the change to a temporary copy and
// runs TwoUsers again. A leak counts as fixed only if it is gone AND both owners can still use the feature.
// It needs your own key (ANTHROPIC_API_KEY or OPENAI_API_KEY), or TWOUSERS_AI_BASE_URL and TWOUSERS_AI_MODEL for a
// model on this computer. The code it sends is only the practice app.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { launchBrowser } = await load("dist/browser.js");
const { checkConfig } = await load("dist/config.js");
const { run } = await load("dist/run.js");
const { saveSession } = await load("dist/session.js");
const { packRun } = await load("dist/commands/shared.js");
const { targetOf } = await load("dist/commands/fix.js");
const { readProject } = await load("dist/fix/find-code.js");
const { gatherCode, buildRequest } = await load("dist/fix/request.js");
const { applyEdits, parseSuggestion } = await load("dist/fix/patch.js");
const { chooseProvider } = await load("dist/fix/providers.js");
const { Scrubber } = await load("dist/fix/scrub.js");
const { startLeakyNotes, USERS } = await load("practice/leaky-notes/server.mjs");
const { ananya, bilal } = USERS;

const provider = await chooseProvider({}, process.env);
if (!provider) {
  console.error("\nThis measurement needs an AI. Set your own key and run it again:\n\n  ANTHROPIC_API_KEY=... npm run eval:fixes\n");
  process.exit(3);
}

const browser = await launchBrowser({});
try {
  const before = await testApp(await startLeakyNotes());
  const planted = before.report.findings;
  if (planted.length !== 8) throw new Error(`The practice app should have 8 leaks, but the run found ${planted.length}.`);
  console.log(`Asking ${provider.model} at ${provider.host} about ${planted.length} leaks.\n`);
  const results = await inParallel(planted, 4, (finding) => tryFix(finding, before));
  for (const { route, fixed, why } of results) console.log(`${fixed ? "fixed     " : "NOT FIXED "} ${route.padEnd(32)} ${why}`);
  const models = [...new Set(results.map(({ model }) => model).filter(Boolean))].join(", ");
  console.log(`\n${results.filter(({ fixed }) => fixed).length} of ${results.length} fixed. Model: ${models || provider.model}. Date: ${new Date().toISOString().slice(0, 10)}.`);
} finally {
  await browser.close();
}

async function tryFix(finding, before) {
  const { route } = finding;
  const folder = await mkdtemp(join(tmpdir(), "twousers-eval-"));
  try {
    // The corrected version is left out, so the answer is never in the folder the code is read from.
    await cp(join(root, "practice/leaky-notes"), folder, { recursive: true, filter: (path) => !/holes-fixed|README/.test(path) });
    const files = await readProject(folder);
    const { found, excerpts } = gatherCode(files, targetOf(before.tests[finding.id][0]));
    if (found.length === 0) return { route, fixed: false, why: "the code wasn't found" };
    const scrubber = new Scrubber();
    const request = buildRequest(finding, before.answerShapes[finding.id], files, excerpts, scrubber);
    const { text, model } = await provider.ask(request);
    const suggestion = parseSuggestion(text);
    if (!suggestion) return { route, model, fixed: false, why: "the answer didn't have the agreed form" };
    const edits = suggestion.edits.map((edit) => ({ ...edit, before: scrubber.restore(edit.before), after: scrubber.restore(edit.after) }));
    const { files: changed, refused } = applyEdits(edits, request.files);
    if (changed.size === 0) return { route, model, fixed: false, why: refused[0] ?? "no change was suggested" };
    for (const [file, contents] of changed) await writeFile(join(folder, file), contents);

    const { startLeakyNotes: startChanged } = await import(pathToFileURL(join(folder, "server.mjs")).href);
    let app;
    try {
      app = await startChanged();
    } catch (error) {
      return { route, model, fixed: false, why: `the changed code doesn't start: ${error.message.split("\n")[0]}` };
    }
    const broken = await ownersCanUse(app.url, finding.id);
    const { report } = await testApp(app);
    const gone = ![...report.findings, ...report.pleaseCheck].some((item) => item.route === route);
    if (!gone) return { route, model, fixed: false, why: "the leak is still there" };
    if (broken) return { route, model, fixed: false, why: `the leak is gone, but ${broken}` };
    return { route, model, fixed: true, why: "the leak is gone and both owners can still use it" };
  } catch (error) {
    return { route, fixed: false, why: error.message.split("\n")[0] };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs TwoUsers against an app and closes it. */
async function testApp(app) {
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
    const users = { a: { email: ananya.email, secret: ananya.secret }, b: { email: bilal.email, secret: bilal.secret } };
    const outcome = await run({
      config: checkConfig({ app: app.url, users, limits: { requestsPerSecond: 200 } }),
      sessions: { a: await signIn(ananya), b: await signIn(bilal) },
      browsers: { a: browser, b: browser, n: browser },
      testWrites: true,
    });
    return packRun(outcome);
  } finally {
    await app.close();
  }
}

/** Uses the feature as each owner, without TwoUsers. Returns what broke, or null. Both people are tried, so a change that only works for user 1 doesn't count. */
async function ownersCanUse(url, id) {
  const signIn = async ({ email, password }) => {
    const answer = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email, password }) });
    const cookie = answer.headers.get("set-cookie").split(";")[0];
    return async (path, options = {}) => {
      const response = await fetch(url + path, { ...options, redirect: "manual", headers: { cookie, "content-type": "application/json" } });
      return { ok: response.ok, text: Buffer.from(await response.arrayBuffer()).toString("utf8") };
    };
  };
  const people = [
    { user: ananya, note: 101, invoice: 501, file: "house-plan-8842.bin" },
    { user: bilal, note: 201, invoice: 601, file: "offer-draft-5519.bin" },
  ];
  for (const { user, note, invoice, file } of people) {
    const ask = await signIn(user);
    const sees = (path, text) => async () => (await ask(path)).text.includes(text);
    const check = {
      notes: sees(`/api/notes/${note}`, user.secret),
      "notes-print": sees(`/notes/${note}/print`, user.secret),
      orders: sees(`/api/orders?userId=${user.id}`, user.email),
      files: sees(`/files/${file}`, user.secret),
      invoices: sees(`/api/invoices/${invoice}`, user.email),
      me: async () => (await sees("/api/me", user.email)()) && (await sees("/api/me", user.email)()),
      "change-notes-title": async () => (await ask(`/api/notes/${note}/title`, { method: "PATCH", body: JSON.stringify({ title: "Changed by its owner" }) })).ok && (await sees(`/api/notes/${note}/title`, "Changed by its owner")()),
      history: async () => (await ask("/graphql", { method: "POST", body: JSON.stringify({ query: "query($id: ID!) { history(id: $id) { version text } }", variables: { id: String(note) } }) })).text.includes(user.secret),
    }[id];
    if (!check) throw new Error(`There is no owner check for "${id}".`);
    if (!(await check())) return `${user.name} can no longer use it`;
  }
  return null;
}

async function inParallel(items, limit, work) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}
