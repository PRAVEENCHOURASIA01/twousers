// Tests exactly what people will download: packs the project, checks the file list, installs the result in an empty
// folder and runs `npx twousers demo` there. Works on Linux, macOS and Windows.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "twousers-package-"));
const windows = process.platform === "win32";
const env = { ...process.env, CI: "1", NO_COLOR: "1" };
/** npm and npx are .cmd files on Windows, which only start through a shell. */
const run = (command, args, cwd) => spawnSync(command, args, { cwd, env, encoding: "utf8", shell: windows, maxBuffer: 64e6 });
const must = (ok, message, details = "") => {
  if (ok) return console.log(`ok    ${message}`);
  console.error(`FAIL  ${message}\n${details}`);
  process.exitCode = 1;
};

try {
  const packed = run("npm", ["pack", "--json", "--pack-destination", work], root);
  if (packed.status !== 0) throw new Error(`npm pack failed.\n${packed.stderr}`);
  const listed = JSON.parse(packed.stdout.slice(packed.stdout.search(/^[[{]/m)));
  const [info] = Array.isArray(listed) ? listed : Object.values(listed);
  const names = info.files.map(({ path }) => path);
  const allowed = /^(dist\/|practice\/|package\.json$|README\.md$|LICENSE$)/;
  must(names.every((name) => allowed.test(name)), "only the built tool, the practice apps, README and LICENSE are packed", names.filter((name) => !allowed.test(name)).join("\n"));
  must(!names.some((name) => /\.env|\.twousers|session-|last-run|\.map$|\.test\.|TWOUSERS_MASTER_PROMPT/i.test(name)), "no secrets, sessions, tests or private notes are packed");
  for (const name of ["README.md", "LICENSE", "dist/cli.js", "dist/report/fonts/jetbrains-mono.woff2", "dist/fix/anthropic-sdk/LICENSES.txt", "practice/leaky-notes/server.mjs"]) must(names.includes(name), `${name} is packed`);
  must(info.size < 1_500_000, `the download is ${Math.round(info.size / 1024)} KB`);

  const empty = join(work, "an empty folder"); // with spaces, as many real folders have
  mkdirSync(empty);
  writeFileSync(join(empty, "package.json"), '{ "private": true }\n');
  const installed = run("npm", ["install", "--no-audit", "--no-fund", windows ? `"${join(work, info.filename)}"` : join(work, info.filename)], empty);
  must(installed.status === 0, "it installs in an empty folder", installed.stderr);
  const packages = Object.keys(JSON.parse(readFileSync(join(empty, "node_modules/.package-lock.json"), "utf8")).packages).length;
  must(packages <= 4, `it brings ${packages} packages in all`);

  const version = run("npx", ["twousers", "--version"], empty);
  must(version.stdout.trim() === info.version, "npx twousers --version", version.stdout + version.stderr);

  const demo = run("npx", ["twousers", "demo"], empty);
  must(demo.status === 1 && demo.stderr.includes("User B could reach user A's data in 8 places."), "npx twousers demo finds the 8 planted leaks and exits with 1", `exit ${demo.status}\n${demo.stdout}\n${demo.stderr}`);
  const report = join(empty, ".twousers/demo/report.html");
  must(existsSync(report) && readFileSync(report, "utf8").includes("spare key"), "the report is there, with A's secret in it");

  const fixed = run("npx", ["twousers", "demo", "--fixed"], empty);
  must(fixed.status === 0 && fixed.stderr.includes("I found no place where user B could reach user A's data."), "npx twousers demo --fixed finds no leaks and exits with 0", `exit ${fixed.status}\n${fixed.stdout}\n${fixed.stderr}`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
