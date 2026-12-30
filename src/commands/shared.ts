import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { platform } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { launchBrowser } from "../browser.js";
import { exitCode } from "../findings.js";
import { read } from "../judge/read.js";
import { SetupError } from "../ownership.js";
import { buildReport, type Report } from "../report/build.js";
import { createScreen, paint, printReport, type Screen } from "../report/terminal.js";
import type { RunOutcome } from "../run.js";
import { sortResults } from "../findings.js";
import { fingerprint, type LastRun, type SavedRequest, type SavedTest } from "../store.js";
import { isAuthHeader } from "../replay/identity.js";
import { shapeOfAnswer } from "../fix/answer-shape.js";
import { Redactor } from "../redact.js";

export interface Flags {
  json: boolean;
  strict: boolean;
  headed: boolean;
  headless: boolean;
  open: boolean;
  yes: boolean;
  testWrites: boolean;
  fixed: boolean;
  maxPages?: number;
  maxMinutes?: number;
}

/** What a command needs from the outside world, so tests can replace it. */
export interface Context {
  project: string;
  flags: Flags;
  /** People read this. Always on the error stream, so `--json` output stays clean. */
  screen: Screen;
  /** Machines read this. */
  output: (text: string) => void;
  /** Asks a question, or returns null when nobody is there to answer. */
  ask: (question: string) => Promise<string | null>;
}

export function createContext(project: string, flags: Flags): Context {
  return { project, flags, screen: createScreen(), output: (text) => void process.stdout.write(text), ask };
}

async function ask(question: string): Promise<string | null> {
  if (!process.stdin.isTTY) return null;
  const reader = createInterface({ input: process.stdin, output: process.stderr });
  reader.on("SIGINT", () => process.kill(process.pid, "SIGINT")); // handled in interrupt.ts, like everywhere else
  try {
    return (await reader.question(question)).trim();
  } finally {
    reader.close();
  }
}

export async function confirm({ ask, flags }: Context, question: string): Promise<boolean | null> {
  if (flags.yes) return true;
  const answer = await ask(`  ${question} (y/N) `);
  return answer === null ? null : /^y(es)?$/i.test(answer);
}

export const say = ({ screen }: Context, text = ""): void => screen.write(text === "" ? "\n" : `  ${text.replaceAll("\n", "\n  ")}\n`);

/** Starts a browser, and offers to download one if the computer has none. */
export function startBrowser(context: Context, options: { headless: boolean; args?: string[] }): ReturnType<typeof launchBrowser> {
  return launchBrowser(options, async () => {
    const yes = await confirm(context, "No browser is installed. Download Chromium from Playwright? It is 300 to 500 MB, depending on your system.");
    if (!yes) return false;
    const cli = join(createRequire(import.meta.url).resolve("playwright-core/package.json"), "..", "cli.js");
    return new Promise((resolve) => spawn(process.execPath, [cli, "install", "chromium"], { stdio: ["ignore", "inherit", "inherit"] }).on("exit", (code) => resolve(code === 0)).on("error", () => resolve(false)));
  });
}

/** Opens a file with whatever the person uses for web pages. */
export function openFile(path: string): void {
  const [command, args] = platform() === "darwin" ? ["open", [path]] : platform() === "win32" ? ["explorer.exe", [path]] : ["xdg-open", [path]];
  spawn(command as string, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

/** Prints the result for people and machines, and returns the exit code. */
export function finish(context: Context, report: Report, outcome: RunOutcome, htmlPath: string): number {
  printReport(report, context.screen, htmlPath);
  if (context.flags.json) context.output(`${JSON.stringify(report, null, 2)}\n`);
  return exitCode(sortResults(outcome), context.flags.strict);
}

/** Packs what `verify` and `fix` need later. No cookie, token or sign-in header is included. */
export function packRun(outcome: RunOutcome, practice = false): LastRun {
  const report = buildReport(outcome, { practice });
  const sorted = sortResults(outcome);
  const { a, b } = outcome.people;
  const redactor = new Redactor(outcome.secrets, [a, b].flatMap(({ email, secret, ids }) => [email, secret ?? "", ...ids]));
  const save = (request: SavedTest["request"] | RunOutcome["reads"][number]["request"]): SavedRequest => {
    const { method, url, headers, body } = request as RunOutcome["reads"][number]["request"];
    const auth = Object.entries(headers).filter(([name, value]) => isAuthHeader(name, value, outcome.secrets)).map(([name]) => name);
    return { method, url, headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !auth.includes(name))), authHeaders: auth, body: body?.toString("base64") ?? null };
  };
  const tests: LastRun["tests"] = {};
  const answerShapes: LastRun["answerShapes"] = {};
  const groups = [...sorted.leaks, ...sorted.pleaseCheck];
  [...report.findings, ...report.pleaseCheck].forEach(({ id }, index) => {
    const { examples } = groups[index]!;
    tests[id] = examples.map((example) => ({
      key: example.key, shape: example.shape, page: example.page ?? outcome.app, request: save(example.request), change: "field" in example,
      reachedByB: outcome.reachedByB.has(example.key), reachedByVisitor: outcome.reachedByVisitor.has(example.key),
    }));
    const first = examples[0]!;
    answerShapes[id] = "field" in first ? `{ "${first.field}": text }` : shapeOfAnswer(read(first.asB));
  });
  return redactor.deep({ report, tests, whoPages: outcome.whoPages, seen: [...outcome.seenByOthers].map(fingerprint), answerShapes });
}

/** Every problem says what happened and what to do next. */
export function explain(context: Context, error: unknown): void {
  const { bold } = paint(context.screen);
  const { message, next } = error as { message?: string; next?: string };
  context.screen.write(`\n  ${bold(message ?? String(error))}\n${next ? `\n  ${next.replaceAll("\n", "\n  ")}\n` : ""}\n`);
}

export { SetupError };
