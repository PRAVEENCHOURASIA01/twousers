// Fills the site with real output: npm run site
// It runs `twousers demo`, keeps the report exactly as it was written, and puts one finding of it on the first screen.
import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { askAsBoth, isPlanted, practiceRun } from "./practice-run.mjs";
import { serveSite } from "./serve-site.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site");
const { escapeHtml, renderSegments, typeset } = await import(pathToFileURL(join(root, "dist/report/html.js")).href);
const { COLUMNS_STYLE, TOKENS } = await import(pathToFileURL(join(root, "dist/report/style.js")).href);

const { sortResults } = await import(pathToFileURL(join(root, "dist/findings.js")).href);
const { marksOf, snippet } = await import(pathToFileURL(join(root, "dist/report/snippet.js")).href);

const folder = mkdtempSync(join(tmpdir(), "twousers-site-"));
try {
  const demo = new Promise((resolve, reject) => {
    execFile(process.execPath, [join(root, "dist/cli.js"), "demo", "--headless", "--no-open"], { cwd: folder }, (error, _, stderr) => (error?.code === 1 ? resolve() : reject(new Error(`The demo didn't end as expected.\n${stderr}`))));
  });
  const [findingHtml, chartHtml] = await Promise.all([finding(), chart(), demo]);
  const written = join(folder, ".twousers/demo");
  const report = JSON.parse(readFileSync(join(written, "report.json"), "utf8"));
  if (report.findings.length !== 8) throw new Error(`The demo found ${report.findings.length} leaks instead of 8.`);
  copyFileSync(join(written, "report.html"), join(site, "sample-report.html"));
  chmodSync(join(site, "sample-report.html"), 0o644); // reports are private by default, this one is meant to be public

  const list = `<ol class="found-list">
${report.findings.map(({ id, title }) => `<li><a href="/sample-report#${escapeHtml(id)}">${escapeHtml(typeset(title))}</a></li>`).join("\n")}
</ol>`;
  let page = readFileSync(join(site, "index.html"), "utf8");
  for (const [name, html] of Object.entries({ finding: findingHtml, chart: chartHtml, list })) {
    if (!page.includes(`<!-- ${name}:start -->`)) throw new Error(`The page has no place for "${name}".`);
    page = page.replace(new RegExp(`(<!-- ${name}:start -->)[^]*?(<!-- ${name}:end -->)`), (_, start, end) => `${start}\n${html}\n${end}`);
  }
  writeFileSync(join(site, "index.html"), page);

  const faces = [["Schibsted Grotesk", "schibsted-grotesk", "400 900"], ["JetBrains Mono", "jetbrains-mono", "100 800"]];
  for (const [, file] of faces) for (const name of [`${file}.woff2`, `${file}-LICENSE.txt`]) copyFileSync(join(root, "src/report/fonts", name), join(site, "fonts", name));
  const css = faces.map(([family, file, weight]) => `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url("/fonts/${file}.woff2") format("woff2")}`).join("\n");
  writeFileSync(join(site, "shared.css"), `/* Written by scripts/build-site.mjs from the styles of the report. Don't edit it here. */\n${css}\n${TOKENS}\n${COLUMNS_STYLE}`);

  // The finding as a picture for the README, taken from the real report, with some room around it.
  const browser = await chromium.launch();
  const readme = await browser.newPage({ viewport: { width: 1140, height: 900 }, deviceScaleFactor: 2 });
  await readme.goto(pathToFileURL(join(written, "report.html")).href);
  await readme.evaluate(() => {
    const finding = document.querySelector("#notes");
    finding.querySelector(".number").remove();
    finding.style.border = "0";
    finding.style.padding = "0";
    document.querySelector("main").replaceChildren(finding);
    document.querySelector("footer").remove();
  });
  const box = await readme.locator("#notes").boundingBox();
  await readme.evaluate(() => (document.querySelector("main").style.paddingTop = "32px"));
  await readme.screenshot({ path: join(root, "docs/finding.png"), clip: { x: 0, y: 0, width: 1140, height: Math.ceil(box.height) + 64 } });

  // The top of the report, for the site.
  const top = await browser.newPage({ viewport: { width: 1080, height: 1180 }, deviceScaleFactor: 1.5 });
  await top.goto(pathToFileURL(join(written, "report.html")).href);
  await top.screenshot({ path: join(site, "report.png") });

  // The picture that chat apps show for a link to the site.
  const { url, close } = await serveSite();
  const preview = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await preview.goto(url, { waitUntil: "networkidle" });
  await preview.evaluate(() => {
    const [title, columns, command] = ["h1", ".when-leaky .columns", ".command"].map((selector) => document.querySelector(selector));
    document.querySelector(".own").remove();
    columns.style.border = "1px solid var(--line)";
    command.querySelector("button").remove();
    const main = document.querySelector("main");
    main.replaceChildren(title, columns, command);
    document.querySelector(".bar").remove();
    Object.assign(main.style, { padding: "46px 60px", maxWidth: "none" });
    Object.assign(title.style, { fontSize: "70px", marginBottom: "30px" });
    for (const pre of columns.querySelectorAll("pre")) pre.style.fontSize = "19px";
    for (const caption of columns.querySelectorAll("figcaption")) caption.style.fontSize = "24px";
    Object.assign(command.style, { marginTop: "30px", width: "max-content" });
    command.querySelector("code").style.fontSize = "26px";
  });
  await preview.screenshot({ path: join(site, "og.png") });
  close();
  await browser.close();
  console.log(`Site updated from a real demo run of ${report.started}.`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

/** One route, asked by both people in the leaky and in the corrected app, with the line of code that makes the difference. */
async function finding() {
  const path = "/api/notes/101";
  const [leaky, fixed] = await Promise.all([askAsBoth(path, { fixed: false }), askAsBoth(path, { fixed: true })]);
  if (leaky.b.status !== 200 || fixed.a.status !== 200 || fixed.b.status !== 404) throw new Error("The practice app doesn't answer as the page says.");
  const people = [["a", { email: "ananya@test.local", ids: ["1"], secret: "the spare key is under the blue pot" }], ["b", { email: "bilal@test.local", ids: ["2"], secret: "my interview at Meridian is on Friday" }]];
  const marks = Object.fromEntries(people.map(([who, person]) => [who, marksOf(person, [{ kind: "id", value: person.ids[0], field: "userId" }])]));
  const column = (who, heading, { status, statusText, json }) => `<figure class="side-${who}"><figcaption><span class="who ${who}">${who.toUpperCase()}</span> ${heading} <span class="status">${status} ${escapeHtml(statusText)}</span></figcaption><pre>${renderSegments(snippet(JSON.stringify(json, null, 2), marks))}</pre></figure>`;
  const columns = ({ a, b }) => `<div class="columns">\n${column("a", "What A sees", a)}\n${column("b", "What B got", b)}\n</div>`;

  const lineIn = (name) => readFileSync(join(root, "practice/leaky-notes", name), "utf8").split('app.get("/api/notes/:id"')[1].split("\n").find((line) => line.includes("const note")).trim();
  const [wrong, right] = [lineIn("holes.mjs"), lineIn("holes-fixed.mjs")];
  const end = ");";
  const start = wrong.slice(0, -end.length);
  if (!right.startsWith(start) || !right.endsWith(end)) throw new Error("The two versions of the code differ in more than one place.");
  const added = right.slice(start.length, -end.length);
  return `<fieldset class="example">
<div class="head"><legend>Both ask for <code>${path}</code>, a note that belongs to A</legend>
<div class="switch"><label><input type="radio" name="app" id="leaky" checked><span>Leaky app</span></label><label><input type="radio" name="app" id="fixed"><span>Corrected app</span></label></div></div>
<div class="when-leaky">
${columns(leaky)}
<p class="line"><b>The code</b><code>${escapeHtml(start)}<span class="gap"><span class="unseen">the check is missing here</span></span>${escapeHtml(end)}</code></p>
<p class="key">Blue is always A&#8217;s data, so blue in B&#8217;s column is a leak. With one account the app looks fine. You need a second one to see it.</p>
</div>
<div class="when-fixed">
${columns(fixed)}
<p class="line"><b>The code</b><code>${escapeHtml(start)} <ins>${escapeHtml(added.trim())}</ins>${escapeHtml(end)}</code></p>
<p class="key">Now the app also checks whose note it is. B is refused, and A still sees the note. These are real answers too.</p>
</div>
</fieldset>`;
}

/** Every request of a real run as one square: what a simple check would report, and what is really a leak. */
async function chart() {
  const { outcome, requests } = await practiceRun();
  const { leaks, pleaseCheck } = sortResults(outcome);
  const [reported, unsure] = [leaks, pleaseCheck].map((groups) => new Set(groups.map(({ shape }) => shape)));
  const ok = requests.filter(({ status }) => status >= 200 && status < 300);
  const real = ok.filter(({ shape }) => isPlanted(shape));
  const harmless = ok.filter(({ shape }) => !isPlanted(shape));
  const refused = requests.filter((request) => !ok.includes(request));
  const asks = harmless.filter(({ shape }) => unsure.has(shape));
  // The page claims this, so it has to be true for the run it was built from.
  if (requests.some(({ shape }) => reported.has(shape) !== isPlanted(shape)) || asks.length !== 1) throw new Error("This run doesn't match what the page says.");
  const squares = (list, kind, text) => `<div class="squares" role="img" aria-label="${list.length} squares">${list.map((request) => `<i class="${asks.includes(request) ? "ask" : kind}" title="${escapeHtml(`${request.method} ${request.path}`)}">${asks.includes(request) ? "?" : text(request)}</i>`).join("")}</div>`;
  return `<section aria-labelledby="chart">
<h2 id="chart">A simple check raises ${ok.length} alarms. Only ${real.length} are real.</h2>
<p class="wide">The obvious test is &#8220;did B get a 200 OK?&#8221;. But a 200 can hold an error message, an empty list or B&#8217;s own data. So TwoUsers looks for something that belongs to A. These are all ${requests.length} requests it repeated as B in the practice app:</p>
<ul class="chart">
<li><div><b>${real.length} real leaks</b><p>B could read or change something of A&#8217;s. TwoUsers reports exactly these.</p></div>${squares(real, "found", () => "A")}</li>
<li><div><b>${harmless.length} false alarms</b><p>B got a 200, but nothing private of A&#8217;s. TwoUsers calls none of them a leak, and asks you to look at one.</p></div>${squares(harmless, "harmless", ({ status }) => status)}</li>
<li><div><b>${refused.length} refused</b><p>The app said no to B.</p></div>${squares(refused, "refused", ({ status }) => status)}</li>
</ul>
</section>`;
}
