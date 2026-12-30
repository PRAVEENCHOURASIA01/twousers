import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { escapeRegex } from "../judge/proof.js";
import { safeDecode } from "../shape.js";

export interface FoundCode {
  /** Relative to the project, always with forward slashes. */
  file: string;
  /** The line where the route starts. */
  line: number;
  why: string;
  /** Position of the matching code in the file, or null when the whole file is about this route. */
  at: number | null;
}

export interface CodeFile {
  file: string;
  text: string;
}

const SKIP_FOLDERS = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "public", "static", "__tests__", "test", "tests", "e2e"]);
const CODE = /\.(m|c)?(t|j)sx?$/;
const MAX_FILES = 8000;
const MAX_SIZE = 400_000;

/** Reads the project's own code. Dependencies, build output, tests and hidden folders are left out. */
export async function readProject(project: string): Promise<CodeFile[]> {
  const files: CodeFile[] = [];
  const visit = async (folder: string): Promise<void> => {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((x, y) => (x.name < y.name ? -1 : 1))) {
      if (files.length >= MAX_FILES) return;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_FOLDERS.has(entry.name) && !entry.name.startsWith(".")) await visit(path);
      } else if (entry.isFile() && (CODE.test(entry.name) || entry.name.endsWith(".sql")) && !/\.(test|spec|d)\.\w+$/.test(entry.name) && (await stat(path)).size <= MAX_SIZE) {
        files.push({ file: relative(project, path).split(sep).join("/"), text: await readFile(path, "utf8") });
      }
    }
  };
  await visit(project);
  return files;
}

export interface Target {
  method: string;
  /** One real address of the finding, such as http://localhost:3000/api/notes/101. */
  url: string;
  /** The top-level GraphQL field, if it is a GraphQL request. */
  graphqlField?: string;
}

/** Finds the code behind a route without any AI. The most likely place comes first. */
export function findCode(files: CodeFile[], target: Target): FoundCode[] {
  const path = safeDecode(new URL(target.url).pathname).replace(/\/$/, "") || "/";
  const table = /\/rest\/v1\/(\w+)/.exec(path)?.[1];
  if (table) return inMigrations(files, new RegExp(`\\b(?:table(?:\\s+if\\s+(?:not\\s+)?exists)?|on)\\s+(?:"?public"?\\.)?"?${escapeRegex(table)}"?(?![\\w])`, "i"), `mentions the table "${table}"`);
  if (/\/storage\/v1\//.test(path)) return inMigrations(files, /\bstorage\.(objects|buckets)\b/i, "sets the storage policies");
  if (target.graphqlField) {
    const found = inResolvers(files, target.graphqlField);
    if (found.length > 0) return found;
  }
  return [...inNextFolders(files, path, target.method), ...inRouteCalls(files, path, target.method)].slice(0, 3);
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

function inMigrations(files: CodeFile[], pattern: RegExp, why: string): FoundCode[] {
  return files
    .filter(({ file }) => file.endsWith(".sql"))
    .flatMap(({ file, text }) => {
      const match = pattern.exec(text);
      return match ? [{ file, line: lineAt(text, match.index), why, at: null }] : [];
    })
    .sort((x, y) => (x.file < y.file ? 1 : -1)) // migrations are named by date, so the newest comes first
    .slice(0, 3);
}

function inResolvers(files: CodeFile[], field: string): FoundCode[] {
  const name = escapeRegex(field);
  const pattern = new RegExp(`(["'\`])${name}\\1\\s*[,:]|(?<![\\w.])${name}\\s*(?::\\s*(?:async\\s*)?(?:\\(|function|\\w+\\s*=>|\\{)|\\([^)]*\\)\\s*\\{)`, "g");
  return files.filter(({ file, text }) => CODE.test(file) && /graphql|resolver|typeDefs|\bQuery\b/i.test(text)).flatMap(({ file, text }) => {
    const match = [...text.matchAll(pattern)].at(0);
    return match ? [{ file, line: lineAt(text, match.index), why: `resolves the GraphQL field "${field}"`, at: startOfStatement(text, match.index) }] : [];
  }).slice(0, 3);
}

/** Matches an address to the folders of a Next.js app, both `app/` and `pages/`. */
function inNextFolders(files: CodeFile[], path: string, method: string): FoundCode[] {
  const wanted = path.split("/").filter(Boolean);
  const matches: { found: FoundCode; score: number }[] = [];
  for (const { file, text } of files) {
    const parts = file.split("/");
    const name = parts.pop()!;
    const appAt = parts.lastIndexOf("app");
    const pagesAt = parts.lastIndexOf("pages");
    let folders: string[] | null = null;
    if (appAt >= 0 && /^(route|page)\.\w+$/.test(name)) {
      // (groups) and @slots are not part of the address, and _private folders have none.
      const inside = parts.slice(appAt + 1);
      if (!inside.some((part) => part.startsWith("_"))) folders = inside.filter((part) => !/^(\([^.]*\)|@.+)$/.test(part)).map((part) => part.replace(/^(\(\.+\))+/, ""));
    } else if (pagesAt >= 0 && CODE.test(name) && !/^_(app|document|error|middleware)\./.test(name)) {
      const last = name.replace(/\.\w+$/, "");
      folders = [...parts.slice(pagesAt + 1), ...(last === "index" ? [] : [last])];
    }
    const score = folders && matchFolders(folders, wanted);
    if (score === null) continue;
    const at = name.startsWith("route.") ? new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let)\\s+${method}\\b`).exec(text)?.index : defaultExport(text);
    if (at === undefined) continue;
    matches.push({ found: { file, line: lineAt(text, at), why: `is where Next.js serves ${path}`, at }, score });
  }
  return matches.sort((x, y) => y.score - x.score).map(({ found }) => found);
}

/** Where the page or handler itself starts, also when it is only named in `export default Page` at the end. */
function defaultExport(text: string): number {
  const match = /export\s+default\s+(?:(?:async\s+)?function\b|(\w+)\s*;?\s*$)?/m.exec(text);
  const named = match?.[1] && new RegExp(`(?:async\\s+)?(?:function|const|class)\\s+${match[1]}\\b`).exec(text);
  return named ? named.index : (match?.index ?? 0);
}

/** Higher for more exact matches, or null when the folders don't fit the address. */
function matchFolders(folders: string[], wanted: string[]): number | null {
  let score = 0;
  for (let i = 0; i < folders.length; i++) {
    const folder = folders[i]!;
    if (/^\[\[\.\.\..+\]\]$/.test(folder)) return score;
    if (/^\[\.\.\..+\]$/.test(folder)) return wanted.length > i ? score : null;
    if (i >= wanted.length) return null;
    if (/^\[.+\]$/.test(folder)) score += 1;
    else if (folder === wanted[i]) score += 3;
    else return null;
  }
  return folders.length === wanted.length ? score : null;
}

/** Finds `app.get("/notes/:id", ...)` and routers that are mounted with `app.use("/notes", router)`. */
function inRouteCalls(files: CodeFile[], path: string, method: string): FoundCode[] {
  const code = files.filter(({ file }) => CODE.test(file));
  const mounts = new Set([""]);
  for (const { text } of code) for (const [, , prefix] of text.matchAll(/\.(?:use|route|register|basePath)\(\s*(["'`])(\/[^"'`]*)\1/g)) mounts.add(prefix!.replace(/\/$/, ""));

  const matches: { found: FoundCode; score: number }[] = [];
  const calls = /\b[\w$]+(?:\.[\w$]+)*\.(get|post|put|patch|delete|all)\(\s*(["'`])(\/[^"'`]*)\2/gi;
  for (const { file, text } of code) {
    for (const match of text.matchAll(calls)) {
      const [, verb, , pattern] = match;
      if (verb!.toLowerCase() !== "all" && verb!.toUpperCase() !== method) continue;
      const literals = pattern!.split("/").filter((part) => part && !part.startsWith(":")).length;
      const mount = [...mounts].find((prefix) => toRegex(prefix + pattern!).test(path));
      if (mount === undefined) continue;
      matches.push({ found: { file, line: lineAt(text, match.index), why: `handles ${verb!.toUpperCase()} ${mount}${pattern}`, at: match.index }, score: literals * 2 + (mount === "" ? 1 : mount.split("/").length) });
    }
  }
  return matches.sort((x, y) => y.score - x.score).map(({ found }) => found);
}

function toRegex(pattern: string): RegExp {
  const parts = pattern.replace(/\/$/, "").split("/").map((part) => {
    if (part === "*" || /^\*\w*$/.test(part)) return ".*";
    if (part.startsWith(":")) return part.endsWith("?") ? "[^/]*" : "[^/]+";
    return escapeRegex(part);
  });
  return new RegExp(`^${parts.join("/") || "/"}$`);
}

/** Goes back to where the statement around a position begins. */
function startOfStatement(text: string, index: number): number {
  const lineStart = text.lastIndexOf("\n", index) + 1;
  return lineStart + (/^\s*/.exec(text.slice(lineStart))?.[0].length ?? 0);
}

/** The end of the call, function or object that starts at a position. Ignores brackets in texts and comments. */
export function endOfBlock(text: string, start: number): number {
  const skip = /\/\/[^\n]*|\/\*[^]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[()[\]{}]|\n/g;
  skip.lastIndex = start;
  let depth = 0;
  let opened = false;
  for (let match = skip.exec(text); match; match = skip.exec(text)) {
    const token = match[0];
    if (/^[([{]$/.test(token)) {
      depth++;
      opened = true;
    } else if (/^[)\]}]$/.test(token)) depth--;
    if (depth < 0) return match.index;
    // `function f(a) {` closes its first bracket before the body begins, so look at what follows.
    if (opened && depth === 0 && /^[)\]}]$/.test(token) && !/^\s*(\{|=>|:\s*[\w<>[\]., |]+\s*(\{|=>)|\.)/.test(text.slice(skip.lastIndex, skip.lastIndex + 200))) {
      const semicolon = /^\s*;/.exec(text.slice(skip.lastIndex));
      return skip.lastIndex + (semicolon?.[0].length ?? 0);
    }
  }
  return text.length;
}

const WHOLE_FILE_LINES = 170;

export interface Excerpt {
  file: string;
  text: string;
  /** False when parts of the file were left out. */
  whole: boolean;
}

/**
 * The part of a file that matters for one route. A short file is taken whole. From a long one only the imports, the
 * route itself and one neighbour that checks the signed-in user, so a fix can follow how this app does it.
 */
export function excerptOf({ file, text }: CodeFile, at: number | null): Excerpt {
  if (text.split("\n").length <= WHOLE_FILE_LINES || at === null) return cut(file, text);
  const imports = (text.match(/^(import\b[^;]*?from\s*["'][^"']+["'];?|const\s+[\w{},\s]+=\s*require\([^)]*\);?)$/gm) ?? []).join("\n");
  const block = text.slice(startOfStatement(text, at), endOfBlock(text, at));
  const neighbour = [...text.matchAll(/^[ \t]*(?:export\s+(?:async\s+)?function\s+\w+|[\w$.]+\.(?:get|post|put|patch|delete)\()/gm)]
    .map((match) => text.slice(startOfStatement(text, match.index + match[0].length - 1), endOfBlock(text, match.index)))
    .find((candidate) => candidate !== block && candidate.length < 2500 && /\b(user|session|auth)\b/i.test(candidate));
  return { file, text: [imports, block, neighbour].filter(Boolean).join("\n\n// ... other code left out ...\n\n"), whole: false };
}

function cut(file: string, text: string): Excerpt {
  const lines = text.split("\n");
  if (lines.length <= WHOLE_FILE_LINES * 2) return { file, text, whole: true };
  return { file, text: `${lines.slice(0, WHOLE_FILE_LINES * 2).join("\n")}\n// ... the rest of this file was left out ...`, whole: false };
}

/** Functions from the project's own files that the route uses, such as `getSession()`. Shows how this app knows who is asking. */
export function helpersOf(files: CodeFile[], route: CodeFile, limit = 3): Excerpt[] {
  const byName = new Map(files.map((entry) => [entry.file, entry]));
  const helpers: Excerpt[] = [];
  for (const [, names, from] of route.text.matchAll(/import\s+([^;]*?)\s+from\s*["']([^"']+)["']/g)) {
    if (helpers.length >= limit) break;
    const target = resolveImport(byName, route.file, from!);
    if (!target) continue;
    const used = names!.replace(/[{}*]/g, " ").split(/[\s,]+/).filter((name) => /^\w+$/.test(name) && !["as", "type"].includes(name));
    const parts = used.flatMap((name) => {
      const match = new RegExp(`^export\\s+(?:default\\s+)?(?:async\\s+)?(?:function|const|let|class)\\s+${name}\\b`, "m").exec(target.text);
      if (!match) return [];
      const block = target.text.slice(match.index, endOfBlock(target.text, match.index));
      return block.length < 3000 ? [block] : [];
    });
    if (parts.length > 0) helpers.push({ file: target.file, text: parts.join("\n\n"), whole: false });
  }
  return helpers;
}

function resolveImport(files: Map<string, CodeFile>, from: string, name: string): CodeFile | null {
  const bases = name.startsWith(".") ? [join(dirname(from), name)] : /^[@~]\//.test(name) ? [name.slice(2), join("src", name.slice(2)), join(from.split("/app/")[0] ?? "", name.slice(2))] : [];
  for (const base of bases) {
    const clean = relative(resolve("."), resolve(base)).split(sep).join("/");
    const stem = clean.replace(/\.(m|c)?jsx?$/, "");
    for (const candidate of [clean, ...["ts", "tsx", "js", "jsx", "mjs", "mts"].flatMap((end) => [`${stem}.${end}`, `${stem}/index.${end}`])]) {
      const found = files.get(candidate);
      if (found) return found;
    }
  }
  return null;
}
