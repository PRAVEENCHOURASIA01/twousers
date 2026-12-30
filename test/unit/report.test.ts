import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import type { Proof } from "../../src/judge/proof.js";
import { buildReport, type Finding, type Report } from "../../src/report/build.js";
import type { RunOutcome } from "../../src/run.js";
import { renderReport } from "../../src/report/html.js";
import { marksOf, snippet, SNIPPET_LENGTH } from "../../src/report/snippet.js";
import { createScreen, paint, printReport, type Screen } from "../../src/report/terminal.js";
import { thing, wordsFor } from "../../src/report/words.js";
import type { Result } from "../../src/findings.js";
import { Redactor } from "../../src/redact.js";
import { shapeOfAnswer } from "../../src/fix/answer-shape.js";
import { read } from "../../src/judge/read.js";
import { A, B, exchange, file, html, json, req } from "../helpers/fixtures.js";

const finding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "notes", kind: "read", noSignIn: false, title: "Anyone signed in can read other people's notes", route: "GET /api/notes/:id", examples: ["/api/notes/101"], why: "Why `x`.", fix: "Fix.", terms: "IDOR", doubt: null,
  a: { heading: "What A sees", segments: [{ text: "note: " }, { text: A.secret!, owner: "a" }] },
  b: { heading: "What B got", segments: [{ text: "note: " }, { text: A.secret!, owner: "a" }] },
  ...overrides,
});
const report = (overrides: Partial<Report> = {}): Report => ({
  tool: "twousers", version: "0.0.0", practice: false, app: "http://localhost:3000", started: "2026-01-01T00:00:00.000Z", seconds: 12, users: { a: A.email, b: B.email }, answer: "User B could reach user A's data in 1 place.",
  warnings: [], pages: { a: 1, b: 1, visitor: 1 }, requestsTested: 3, findings: [finding()], pleaseCheck: [], notTested: [{ title: "Forms", detail: "None.", items: [] }], everythingElse: [{ route: "GET /", result: "Public", count: 1 }], ...overrides,
});

type Node = DefaultTreeAdapterTypes.Node;
function elements(source: string): DefaultTreeAdapterTypes.Element[] {
  const found: DefaultTreeAdapterTypes.Element[] = [];
  const walk = (node: Node): void => {
    if ("tagName" in node) found.push(node);
    if ("childNodes" in node) node.childNodes.forEach(walk);
  };
  walk(parse(source));
  return found;
}

describe("the HTML report", () => {
  const nasty = `<script>alert(1)</script></script><img onerror=alert(2) src=x>"'\`&<!--</style></pre><svg onload=alert(3)>`;

  it("treats every part of an app's answer as text", () => {
    const segments = [{ text: nasty }, { text: nasty, owner: "a" as const }];
    const page = renderReport(
      report({
        app: "http://localhost:3000", users: { a: nasty, b: nasty }, warnings: [nasty], everythingElse: [{ route: nasty, result: nasty, count: 2 }], notTested: [{ title: nasty, detail: nasty, items: [nasty, nasty + 2] }],
        findings: [finding({ id: nasty, title: nasty, route: `GET ${nasty}`, examples: [nasty, "b"], why: nasty, fix: nasty, terms: nasty, a: { heading: nasty, segments }, b: { heading: nasty, segments } })],
        pleaseCheck: [finding({ title: nasty })],
      }),
    );
    const all = elements(page);
    expect(all.filter(({ tagName }) => ["script", "img", "svg", "iframe", "object", "form"].includes(tagName))).toEqual([]);
    expect(all.flatMap(({ attrs }) => attrs).filter(({ name }) => name.startsWith("on") || name === "style")).toEqual([]);
    expect(page).toContain("&#60;script&#62;alert(1)");
  });
  it("loads nothing from the internet, and its policy forbids it", () => {
    const page = renderReport(report());
    const all = elements(page);
    const policy = all.find(({ attrs }) => attrs.some(({ value }) => value === "Content-Security-Policy"))!.attrs.find(({ name }) => name === "content")!.value;
    expect(policy).toMatch(/^default-src 'none'; style-src 'sha256-[\w+/=]+'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'$/);
    const addresses = all.flatMap(({ attrs }) => attrs).filter(({ name }) => ["src", "href", "action"].includes(name)).map(({ value }) => value);
    expect(addresses.every((address) => address.startsWith("#") || address === "data:,")).toBe(true);
    expect(page.match(/url\((?!data:)/g)).toBeNull();
    expect(page).not.toMatch(/@import/);
  });
  it("never claims that an app is secure or safe", () => {
    for (const result of [report(), report({ findings: [], answer: "I found no place where user B could reach user A's data." })]) {
      const page = renderReport(result).split("<body>")[1];
      expect(page).not.toMatch(/\b(secure|safe|safely|security)\b/i);
    }
  });
  it("shows what wasn't tested, also when nothing was found", () => {
    const page = renderReport(report({ findings: [], answer: "I found no place where user B could reach user A's data." }));
    expect(page).toContain("What I didn&#8217;t test");
    expect(page).toContain("It doesn&#8217;t mean there are none");
  });
  it("uses real apostrophes in sentences, but never changes data", () => {
    const page = renderReport(report({ warnings: [`It was "Don't panic".`], findings: [finding({ b: { heading: "What B got", segments: [{ text: "don't `touch`" }] } })] }));
    expect(page).toContain("other people\u2019s notes");
    expect(page).toContain("Don&#39;t panic");
    expect(page).toContain("don&#39;t &#96;touch&#96;");
  });
  it("marks A's data with a letter as well as a colour", () => {
    expect(renderReport(report())).toMatch(/<mark class="a"><span class="together"><span class="tag">A/);
  });
});

describe("notes at the top of the report", () => {
  const notes = (change: object): string[] => {
    const exploration = { recorder: { exchanges: [], stopped: [], sockets: new Set() }, pages: ["/", "/a"], limits: [], forms: [], uploads: 0, skipped: [], views: 0 };
    return buildReport({ app: "http://x", people: { a: A, b: B }, explorations: { a: exploration, b: exploration, n: exploration }, reads: [], writes: [], leftOut: 0, changesLeftAlone: [], testedWrites: true, sawSecret: { a: true, b: true }, unapprovedHosts: [], thirdParties: [], secrets: new Set(), started: new Date(0), seconds: 1, ...change } as unknown as RunOutcome).warnings;
  };
  it("are empty for a normal run", () => expect(notes({})).toEqual([]));
  it("say that the test is weak when A's secret never appeared, was never given, or only one page was found", () => {
    expect(notes({ sawSecret: { a: false, b: true } })).toEqual(["I never saw A's secret text, so this test is weak. Save it in a private note or profile field and run again."]);
    expect(notes({ people: { a: { email: A.email, ids: [] }, b: B } })[0]).toMatch(/^No secret text was given for user A, so this test is weak\./);
    const lonely = { recorder: { exchanges: [], stopped: [], sockets: new Set() }, pages: ["/"], limits: [], forms: [], uploads: 0, skipped: [], views: 0 };
    expect(notes({ explorations: { a: lonely, b: lonely, n: lonely } })[0]).toContain("only found one page");
  });
  it("say it first and clearly when a record couldn't be put back", () => {
    const write = { key: "k", shape: "PATCH /notes/:id", request: req("/notes/7", { method: "PATCH", body: {} }), page: "/", outcome: { kind: "write-leak" }, field: "title", original: "Don't panic", marker: "twousers 1", restored: false, statusForB: 200 };
    expect(notes({ writes: [write], sawSecret: { a: false, b: true } })[0]).toBe('I changed "title" at /notes/7 and could not put it back. It was "Don\'t panic". Please correct it by hand.');
  });
  it("mention a public page that shows A's secret text", () => {
    const answer = json({});
    expect(notes({ reads: [{ key: "k", shape: "GET /p", request: req("/p"), page: "/", asA: answer, asB: answer, outcome: { kind: "public", showsSecret: true } }] })[0]).toContain("/p by following links, and it shows user A's secret text");
  });
});

describe("doubts about a finding", () => {
  const shape = "GET /posts/:id";
  const post = (author: number, text = "Ferns need water") => json({ id: 1, authorId: author, text });
  /** Just enough of a run to build a report: one leak, and what B and the visitor saw while exploring. */
  const doubt = (seen: { b?: ReturnType<typeof post>[]; n?: ReturnType<typeof post>[] }, proof: Proof[] = [{ kind: "id", value: "1", field: "authorId" }]) => {
    const exploration = (answers: ReturnType<typeof post>[] = []) => ({ recorder: { exchanges: answers.map((answer, i) => exchange(req(`/posts/${50 + i}`), answer)), stopped: [], sockets: new Set() }, pages: [], limits: [], forms: [], uploads: 0, skipped: [], views: 0 });
    const outcome = {
      app: "http://127.0.0.1:4000", people: { a: A, b: B }, explorations: { a: exploration(), b: exploration(seen.b), n: exploration(seen.n) }, writes: [], leftOut: 0, changesLeftAlone: [], testedWrites: false, sawSecret: { a: true, b: true },
      unapprovedHosts: [], thirdParties: [], secrets: new Set(), started: new Date(0), seconds: 1,
      reads: [{ key: "k", shape, request: req("/posts/7"), page: "/", asA: post(1), asB: post(1), outcome: { kind: "leak", proof, noSignIn: false, sharedCache: false } }],
    } as unknown as RunOutcome;
    return buildReport(outcome).findings[0]!.doubt;
  };
  it("mentions that visitors, or B, open such pages in normal use", () => {
    expect(doubt({ n: [post(3)] })).toContain("signed-out visitor");
    expect(doubt({ b: [post(3)] })).toContain("User B also opens other people's records");
  });
  it("stays silent when B only ever saw B's own records, or when A's secret text is the proof", () => {
    expect(doubt({ b: [post(2)] })).toBeNull();
    expect(doubt({})).toBeNull();
    expect(doubt({ n: [post(3)] }, [{ kind: "secret", value: A.secret! }])).toBeNull();
  });
  it("is shown in the report", () => {
    expect(renderReport(report({ findings: [finding({ doubt: "Maybe public." })] }))).toContain("Before you change anything:</strong> Maybe public.");
  });
});

describe("snippets", () => {
  const marks = { a: marksOf(A, [{ kind: "id", value: "1", field: "userId" }]), b: marksOf(B) };
  const textOf = (segments: { text: string }[]) => segments.map(({ text }) => text).join("");
  it("show at most 500 characters around the proof", () => {
    const long = `${"x ".repeat(4000)}${A.secret}${" y".repeat(4000)}`;
    const segments = snippet(long, marks);
    expect(textOf(segments).length).toBeLessThanOrEqual(SNIPPET_LENGTH + 4);
    expect(segments.find(({ owner }) => owner === "a")?.text).toBe(A.secret);
  });
  it("mark whose data each part is", () => {
    const segments = snippet(JSON.stringify({ userId: 1, by: A.email, to: B.email, total: 11 }), marks);
    expect(segments.filter(({ owner }) => owner).map(({ text, owner }) => `${owner} ${text}`)).toEqual(['a "userId":1', `a ${A.email}`, `b ${B.email}`]);
  });
  it("show the readable part of a binary file", () => {
    const noise = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37 + 131) % 256));
    const shown = read(file(Buffer.concat([noise, Buffer.from(`Back door: ${A.secret}.`), noise]))).display;
    expect(shown).toContain(A.secret);
    expect(shown.length).toBeLessThan(120);
  });
});

describe("plain words", () => {
  it.each([
    ["GET /api/notes/:id", "notes", null],
    ["GET /notes/:id/print", "notes", "print"],
    ["GET /api/orders?userId=:id", "orders", null],
    ["GET /api/me", "account details", null],
    ["POST /graphql history", "history", null],
    ["GET /rest/v1/diary_entry?select=*", "diary entries", null],
    ["GET /storage/v1/object/private/:id/:name", "files", null],
    ["GET /:id", "data", null],
  ])("%s is about %s", (shape, noun, part) => expect(thing(shape)).toEqual({ noun, part }));

  const result = (shape: string, outcome: Result["outcome"], extra: object = {}): Result => ({ key: "k", shape, request: req("/"), page: "/", asA: json({}), asB: json({}), outcome, ...extra }) as Result;
  const leak: Result["outcome"] = { kind: "leak", proof: [], noSignIn: false, sharedCache: false };
  it("say what happened before any technical term", () => {
    expect(wordsFor(result("GET /api/notes/:id", leak)).title).toBe("Anyone signed in can read other people's notes");
    expect(wordsFor(result("GET /api/invoices/:id", { ...leak, noSignIn: true })).title).toBe("Anyone can read other people's invoices, even without signing in");
    expect(wordsFor(result("GET /notes/:id/print", leak, { asB: html("x") })).title).toBe("Anyone signed in can open the print page of other people's notes");
    expect(wordsFor(result("GET /api/me", { ...leak, sharedCache: true })).title).toBe("One person's account details are shown to the next person");
    expect(wordsFor(result("PATCH /api/notes/:id/title", { kind: "write-leak" }, { field: "title" })).title).toBe("Anyone signed in can change the title of other people's notes");
  });
  it("explain Supabase findings with Row Level Security", () => {
    const words = wordsFor(result("GET /rest/v1/notes?select=*", leak));
    expect(words.why).toContain("Row Level Security");
    expect(words.fix).toContain("`notes`");
    expect(words.fix).toContain("auth.uid()");
  });
});

describe("hiding secrets", () => {
  const token = "s3cr3t-cookie-value+/=";
  const redactor = new Redactor([token, "short", A.email], [A.email]);
  it("removes known values in every form", () => {
    for (const text of [token, encodeURIComponent(token), Buffer.from(token).toString("base64")]) expect(redactor.text(`a ${text} b`)).toBe("a [hidden] b");
    expect(redactor.deep({ list: [{ [token]: token }] })).toEqual({ list: [{ "[hidden]": "[hidden]" }] });
  });
  it("removes anything that looks like a key or token", () => {
    for (const secret of ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl", "sk_live_abcdefgh12345678", "AKIAIOSFODNN7EXAMPLE", "ghp_abcdefghijklmnopqrst1234", "sk-ant-api03-abcdefghijkl", "Bearer abcdefghijkl"]) {
      expect(redactor.text(`x ${secret} y`)).toMatch(/^x (Bearer )?\[hidden\] y$/);
    }
  });
  it("keeps the emails the person gave, and short values", () => {
    expect(redactor.text(`${A.email} short`)).toBe(`${A.email} short`);
  });
  it("hides signatures in addresses", () => {
    expect(redactor.address("http://x/photo?signature=0123456789abcdef0123&size=2")).toBe("/photo?signature=[hidden]&size=2");
  });
});

it("the shape of an answer holds no values", () => {
  const shape = shapeOfAnswer(read(json({ id: 101, text: A.secret, tags: ["a", "b"], owner: { email: A.email, admin: true }, [A.email]: 1, gone: null, empty: [] })));
  expect(shape).toBe('{\n  "id": number,\n  "text": text,\n  "tags": [\n    text\n  ],\n  "owner": {\n    "email": text,\n    "admin": yes or no\n  },\n  "(some key)": number,\n  "gone": nothing,\n  "empty": []\n}');
});

describe("the terminal", () => {
  const print = (colour: boolean, value = report()): string => {
    let out = "";
    const screen: Screen = { isTTY: false, colour, columns: 80, write: (text) => (out += text) };
    printReport(value, screen, "/tmp/report.html");
    return out;
  };
  it("follows NO_COLOR, FORCE_COLOR and whether anybody is watching", () => {
    const colour = (isTTY: boolean, env: Record<string, string>) => {
      const before = { ...process.env };
      Object.assign(process.env, { NO_COLOR: "", FORCE_COLOR: "", TERM: "xterm", ...env });
      try {
        return createScreen({ isTTY, columns: 80, write: () => true } as unknown as NodeJS.WriteStream).colour;
      } finally {
        for (const name of ["NO_COLOR", "FORCE_COLOR", "TERM"]) before[name] === undefined ? delete process.env[name] : (process.env[name] = before[name]);
      }
    };
    expect([colour(true, {}), colour(true, { NO_COLOR: "1" }), colour(false, {}), colour(false, { FORCE_COLOR: "1" }), colour(true, { TERM: "dumb" }), colour(true, { NO_COLOR: "1", FORCE_COLOR: "1" })]).toEqual([true, false, false, true, false, false]);
  });
  it("without colour, still says whose data it is", () => {
    const out = print(false);
    expect(out).not.toContain("\u001B");
    expect(out).toContain(`[A: ${A.secret}]`);
    expect(out).toContain("/tmp/report.html");
  });
  it("with colour, uses blue for A and orange for B", () => {
    const { owned } = paint({ isTTY: true, colour: true, columns: 80, write: () => {} });
    expect(owned("a", "x")).toMatch(/\[38;(2;29;86;201|5;26)/);
    expect(owned("b", "x")).toMatch(/\[38;(2;168;72;10|5;130)/);
  });
  it("removes control characters an app could use to change the screen", () => {
    const bad = `${A.secret} \u001B[2J\u001B]0;title\u0007 end`;
    expect(print(false, report({ findings: [finding({ b: { heading: "What B got", segments: [{ text: bad, owner: "a" }] } })] }))).not.toMatch(/[\u001B\u0007]/);
  });
});
