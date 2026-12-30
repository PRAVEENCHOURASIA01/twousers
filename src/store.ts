import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SetupError } from "./ownership.js";
import type { Report } from "./report/build.js";
import { renderReport } from "./report/html.js";
import type { Session } from "./session.js";

export const FOLDER = ".twousers";

/** Creates `.twousers/` for the owner only, and makes sure git never picks it up. */
export async function openFolder(project: string, sub = ""): Promise<string> {
  const folder = join(project, FOLDER);
  await mkdir(folder, { recursive: true, mode: 0o700 }).catch((error: Error) => {
    throw new SetupError(`I couldn't create the folder .twousers here. ${error.message.split(",")[0]}.`, "Run the command in a folder where you may create files.");
  });
  await chmod(folder, 0o700).catch(() => {}); // not supported everywhere
  await writeFile(join(folder, ".gitignore"), "*\n");
  const inside = join(folder, sub);
  await mkdir(inside, { recursive: true, mode: 0o700 });
  return inside;
}

/** Adds `.twousers/` to the project's own .gitignore, once. */
export async function ignoreInGit(project: string): Promise<void> {
  const path = join(project, ".gitignore");
  const text = await readFile(path, "utf8").catch(() => "");
  if (/^\/?\.twousers\/?\s*$/m.test(text)) return;
  await appendFile(path, `${text === "" || text.endsWith("\n") ? "" : "\n"}${text === "" ? "" : "\n"}# TwoUsers keeps sign-in sessions here\n${FOLDER}/\n`);
}

/** Writes a file that only its owner can read. */
export async function writePrivate(path: string, text: string): Promise<void> {
  await writeFile(path, text, { mode: 0o600 });
  await chmod(path, 0o600).catch(() => {});
}

export async function saveSessionFile(project: string, who: "a" | "b", session: Session): Promise<void> {
  await writePrivate(join(await openFolder(project), `session-${who}.json`), JSON.stringify(session));
}

export async function loadSessionFile(project: string, who: "a" | "b"): Promise<Session> {
  try {
    return JSON.parse(await readFile(join(project, FOLDER, `session-${who}.json`), "utf8")) as Session;
  } catch {
    throw new SetupError(`User ${who.toUpperCase()} hasn't signed in yet.`, `Run \`npx twousers login ${who}\` first.`);
  }
}

/** A request as it is kept for `verify` and `fix`. Sign-in headers are left out, only their names are kept. */
export interface SavedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  authHeaders: string[];
  body: string | null;
}

export interface SavedTest {
  key: string;
  shape: string;
  page: string;
  request: SavedRequest;
  change: boolean;
  reachedByB: boolean;
  reachedByVisitor: boolean;
}

/** What `verify` and `fix` need from the last run. Kept in `.twousers/`, next to the report. */
export interface LastRun {
  report: Report;
  tests: Record<string, SavedTest[]>;
  /** The addresses where each person's identity was proven. */
  whoPages: { a: string[]; b: string[] };
  /** Fingerprints of the values B and the visitor saw. */
  seen: string[];
  /** For `fix`: the structure of each answer, with every value removed. */
  answerShapes: Record<string, string>;
}

export const fingerprint = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 16);

export async function saveRun(folder: string, run: LastRun): Promise<{ html: string; json: string }> {
  const [html, json] = [join(folder, "report.html"), join(folder, "report.json")];
  await writePrivate(html, renderReport(run.report));
  await writePrivate(json, `${JSON.stringify(run.report, null, 2)}\n`);
  await writePrivate(join(folder, "last-run.json"), JSON.stringify(run));
  return { html, json };
}

export async function loadRun(project: string): Promise<LastRun> {
  try {
    return JSON.parse(await readFile(join(project, FOLDER, "last-run.json"), "utf8")) as LastRun;
  } catch {
    throw new SetupError("There is no earlier run in this folder.", "Run `npx twousers run` first.");
  }
}

/** The newest report in this folder, from a real run or from the demo. */
export async function newestReport(project: string): Promise<string> {
  const reports = [join(project, FOLDER, "report.html"), join(project, FOLDER, "demo", "report.html")].filter(existsSync);
  const dated = await Promise.all(reports.map(async (path) => ({ path, time: (await stat(path)).mtimeMs })));
  const newest = dated.sort((x, y) => y.time - x.time)[0];
  if (!newest) throw new SetupError("There is no report in this folder yet.", "Run `npx twousers run`, or `npx twousers demo` to see an example.");
  return newest.path;
}
