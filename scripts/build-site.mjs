// Fills the site with real output: npm run site
// It runs `twousers demo`, keeps the report exactly as it was written, and puts one finding of it on the first screen.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { serveSite } from "./serve-site.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site");
const { escapeHtml, renderColumns, typeset } = await import(pathToFileURL(join(root, "dist/report/html.js")).href);
const { COLUMNS_STYLE, TOKENS } = await import(pathToFileURL(join(root, "dist/report/style.js")).href);

const folder = mkdtempSync(join(tmpdir(), "twousers-site-"));
try {
  const demo = spawnSync(process.execPath, [join(root, "dist/cli.js"), "demo", "--headless", "--no-open"], { cwd: folder, encoding: "utf8" });
  if (demo.status !== 1) throw new Error(`The demo didn't end as expected.\n${demo.stderr}`);
  const written = join(folder, ".twousers/demo");
  const report = JSON.parse(readFileSync(join(written, "report.json"), "utf8"));
  if (report.findings.length !== 8) throw new Error(`The demo found ${report.findings.length} leaks instead of 8.`);
  copyFileSync(join(written, "report.html"), join(site, "sample-report.html"));
  chmodSync(join(site, "sample-report.html"), 0o644); // reports are private by default, this one is meant to be public

  const note = report.findings.find(({ id }) => id === "notes");
  const example = `<div class="example">
<p><strong>${escapeHtml(typeset(note.title))}</strong> &nbsp;<code>${escapeHtml(note.route)}</code></p>
${renderColumns(note)}
<p class="key">A real finding from the practice app. Blue is always A&#8217;s data, so blue in B&#8217;s column is the leak.</p>
</div>`;
  const list = `<ol class="found">
${report.findings.map(({ id, title }) => `<li><a href="/sample-report#${escapeHtml(id)}">${escapeHtml(typeset(title))}</a></li>`).join("\n")}
</ol>`;
  let page = readFileSync(join(site, "index.html"), "utf8");
  for (const [name, html] of Object.entries({ finding: example, list })) {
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

  // The picture that chat apps show for a link to the site.
  const { url, close } = await serveSite();
  const preview = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await preview.goto(url, { waitUntil: "networkidle" });
  await preview.evaluate(() => {
    const [title, columns, command] = ["h1", ".columns", ".command"].map((selector) => document.querySelector(selector));
    command.querySelector("button").remove();
    const main = document.querySelector("main");
    main.replaceChildren(title, columns, command);
    document.querySelector(".bar").remove();
    document.querySelector("footer").remove();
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
