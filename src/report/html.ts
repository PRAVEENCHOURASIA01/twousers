import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Finding, Report } from "./build.js";
import type { Segment } from "./snippet.js";
import { REPORT_STYLE } from "./style.js";

/** App responses are untrusted. Everything goes through here before it becomes HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/[&<>"'`]/g, (character) => `&#${character.charCodeAt(0)};`)
    // Invisible direction marks could make text read differently from what it is.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "\uFFFD");
}

const e = escapeHtml;
/** Real apostrophes for sentences. Data and code are never changed. */
export const typeset = (text: string): string => text.replace(/(?<=\p{L})'(?=\p{L})/gu, "\u2019");
/** Our own sentences use `backticks` for code. Every part is escaped. */
const prose = (text: string): string => text.split("`").map((part, index) => (index % 2 === 1 ? `<code>${e(part)}</code>` : e(typeset(part)))).join("");

const font = (name: string): string => readFileSync(new URL(`./fonts/${name}.woff2`, import.meta.url)).toString("base64");

let faces: string | undefined;
export function fontFaces(): string {
  return (faces ??= [
    ["Schibsted Grotesk", "schibsted-grotesk", "400 900"],
    ["JetBrains Mono", "jetbrains-mono", "100 800"],
  ]
    .map(([family, file, weights]) => `@font-face{font-family:"${family}";font-weight:${weights};font-display:swap;src:url(data:font/woff2;base64,${font(file!)}) format("woff2")}`)
    .join(""));
}

/** Marks a piece of data with its owner: a colour and a small letter, so colour is never the only signal. */
export function renderSegments(segments: Segment[]): string {
  return segments
    .map(({ text, owner }) => {
      if (!owner) return e(text);
      const tag = `<span class="tag">${owner.toUpperCase()}<span class="unseen">&#8217;s data: </span></span>`;
      // Keeps the letter on the same line as the first word.
      const [, first = "", rest = ""] = /^(\S{0,24})([^]*)$/.exec(text) ?? [];
      return `<mark class="${owner}"><span class="together">${tag}${e(first)}</span>${e(rest)}</mark>`;
    })
    .join("");
}

export function renderColumns(finding: Pick<Finding, "a" | "b">): string {
  return `<div class="columns">
<figure class="side-a"><figcaption><span class="who a">A</span> ${e(finding.a.heading)}</figcaption><pre>${renderSegments(finding.a.segments)}</pre></figure>
<figure class="side-b"><figcaption><span class="who b">B</span> ${e(finding.b.heading)}</figcaption><pre>${renderSegments(finding.b.segments)}</pre></figure>
</div>`;
}

function renderFinding(finding: Finding, number: number | null, practice: boolean): string {
  const [method, ...rest] = finding.route.split(" ");
  const examples = finding.examples.length > 1 ? `<p class="examples">${finding.examples.length} examples: ${finding.examples.map((address) => `<code>${e(address)}</code>`).join(", ")}</p>` : "";
  const [label, command] = practice ? ["See it corrected", "npx twousers demo --fixed"] : ["Test it again", `npx twousers verify ${finding.id}`];
  const again = practice && finding.kind === "please-check" ? "" : `<div><dt>${label}</dt><dd><code class="command">${e(command)}</code></dd></div>`;
  return `<article class="finding" id="${e(finding.id)}">
<header>${number === null ? "" : `<span class="number" aria-hidden="true">${number}</span>`}<h3>${prose(finding.title)}</h3>
<p class="route"><code><b>${e(method!)}</b> ${e(rest.join(" "))}</code>${finding.noSignIn ? ' <span class="label">No sign-in needed</span>' : ""}</p></header>
${renderColumns(finding)}
<dl class="advice"><div><dt>Why it matters</dt><dd>${prose(finding.why)}</dd></div>
<div><dt>${finding.kind === "please-check" ? "What to do" : "How to fix it"}</dt><dd>${prose(finding.fix)}</dd></div>
${again}</dl>
${finding.doubt ? `<p class="doubt"><strong>Before you change anything:</strong> ${prose(finding.doubt)}</p>` : ""}${examples}${finding.terms ? `<p class="terms">Search terms: ${e(finding.terms)}</p>` : ""}
</article>`;
}

function renderItems(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return `<br><code>${e(items[0]!)}</code>`;
  return `<details><summary>Show all ${items.length}</summary><ul>${items.map((item) => `<li><code>${e(item)}</code></li>`).join("")}</ul></details>`;
}

/** The answer, with the two people marked in their colours. */
function renderAnswer(answer: string): string {
  return e(typeset(answer))
    .replace(/User B|user B/, (text) => `<span class="name b">${text}</span>`)
    .replace(/user A(\u2019s)?/, (text) => `<span class="name a">${text}</span>`);
}

export function renderReport(report: Report): string {
  const style = `${fontFaces()}${REPORT_STYLE}`;
  const policy = ["default-src 'none'", `style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'`, "font-src data:", "img-src data:", "base-uri 'none'", "form-action 'none'"].join("; ");
  const total = report.pages.a + report.pages.b + report.pages.visitor;
  const when = new Date(report.started).toISOString().replace("T", " ").slice(0, 16);
  const time = report.seconds >= 90 ? `<b>${Math.round(report.seconds / 60)}</b> minutes` : `<b>${report.seconds}</b> seconds`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light">
<title>TwoUsers report: ${e(new URL(report.app).host)}</title>
<link rel="icon" href="data:,">
<style>${style}</style>
</head>
<body>
<a class="skip" href="#findings">Skip to the findings</a>
<main>
<header class="top">
<p class="brand"><strong>TwoUsers</strong> tested <code>${e(report.app)}</code> on <time datetime="${e(report.started)}">${when} UTC</time></p>
<h1>${renderAnswer(report.answer)}</h1>
<ul class="facts"><li><b>${total}</b> pages explored</li><li><b>${report.requestsTested}</b> requests tested</li><li>${time}</li></ul>
<ul class="people"><li><span class="who a">A</span> <span class="unseen">User A is </span>${e(report.users.a)}</li><li><span class="who b">B</span> <span class="unseen">User B is </span>${e(report.users.b)}</li><li class="key">Blue text is always A&#8217;s data. Blue in B&#8217;s column is a leak.</li></ul>
${report.practice ? '<p class="notice"><strong>This is the practice app that comes with TwoUsers.</strong> It is insecure on purpose, and all people and data in it are made up.</p>' : ""}
${report.warnings.map((warning) => `<p class="notice"><strong>Note.</strong> ${e(warning) /* can quote a record exactly, so it stays as it is */}</p>`).join("\n")}
</header>
<section id="findings" aria-labelledby="findings-title">
<h2 id="findings-title">${report.findings.length === 0 ? "No leaks found" : "What user B could reach"}</h2>
${report.findings.length === 0 ? "<p>This means I didn&#8217;t find one in what I tested. It doesn&#8217;t mean there are none. Read what I didn&#8217;t test below.</p>" : report.findings.map((finding, index) => renderFinding(finding, index + 1, report.practice)).join("\n")}
</section>
${report.pleaseCheck.length === 0 ? "" : `<section aria-labelledby="check-title"><h2 id="check-title">Please check</h2><p class="intro">I can&#8217;t tell whether these are meant to be shared. You can.</p>${report.pleaseCheck.map((finding) => renderFinding(finding, null, report.practice)).join("\n")}</section>`}
<section aria-labelledby="not-tested-title">
<h2 id="not-tested-title">What I didn&#8217;t test</h2>
<dl class="not-tested">${report.notTested.map(({ title, detail, items }) => `<div><dt>${prose(title)}</dt><dd>${prose(detail)}${renderItems(items)}</dd></div>`).join("\n")}</dl>
</section>
<section aria-labelledby="rest-title">
<h2 id="rest-title">Everything else</h2>
<details class="rest"><summary>Show ${report.everythingElse.length} more ${report.everythingElse.length === 1 ? "kind" : "kinds"} of request and what happened</summary>
<ul>${report.everythingElse.map(({ route, result, count }) => `<li><code>${e(route)}</code>${count > 1 ? ` <span class="count">${count} tested</span>` : ""}<br>${prose(result)}</li>`).join("\n")}</ul></details>
</section>
</main>
<footer><p>TwoUsers ${e(report.version)} ran on this computer and sent nothing anywhere else. Real responses decided every result.</p></footer>
</body>
</html>
`;
}
