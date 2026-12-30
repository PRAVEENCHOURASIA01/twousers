// Builds examples/nextjs, starts it, runs the TwoUsers command line against it and checks every result.
// With --dev it uses the development server instead, which is what most people will test against.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const example = join(root, "examples/nextjs");
const next = join(example, "node_modules/next/dist/bin/next");
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CI: "1", PASSWORD_A: "practice-ananya", PASSWORD_B: "practice-bilal", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" };
const EXPECTED = { "GET /notes/:id": "leak", "GET /api/receipts/:id": "leak, no sign-in needed", "GET /export/:id": "leak" };
const FILES = { "GET /notes/:id": "app/notes/[id]/page.js:6", "GET /api/receipts/:id": "app/api/receipts/[id]/route.js:3", "GET /export/:id": "app/(files)/export/[userId]/route.js:4" };

const must = (ok, message, details = "") => {
  if (ok) return console.log(`ok    ${message}`);
  console.error(`FAIL  ${message}\n${details}`);
  process.exitCode = 1;
};

if (!existsSync(next)) spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: example, stdio: "inherit", shell: process.platform === "win32" });
const dev = process.argv.includes("--dev");
if (!dev) {
  const built = spawnSync(process.execPath, [next, "build"], { cwd: example, env, encoding: "utf8" });
  if (built.status !== 0) throw new Error(`The example didn't build.\n${built.stdout}\n${built.stderr}`);
}

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, () => {
    const { port: free } = server.address();
    server.close(() => resolve(free));
  });
});
const app = spawn(process.execPath, [next, dev ? "dev" : "start", "-p", String(port)], { cwd: example, env, stdio: "ignore" });
const folder = await mkdtemp(join(tmpdir(), "twousers-nextjs-"));
const twousers = (...args) => spawnSync(process.execPath, [join(root, "dist/cli.js"), ...args], { cwd: folder, env, encoding: "utf8" });
try {
  // A copy of the project, so the run leaves nothing behind in the repository.
  await cp(example, folder, { recursive: true, filter: (path) => !/node_modules|\.next|\.twousers/.test(path.slice(example.length)) });
  const config = JSON.parse(await readFile(join(folder, "twousers.config.json"), "utf8"));
  await writeFile(join(folder, "twousers.config.json"), JSON.stringify({ ...config, app: `http://localhost:${port}/`, limits: { requestsPerSecond: 100 } }));
  for (let tries = 0; tries < 100; tries++) {
    if (await fetch(`http://localhost:${port}/login`).then((answer) => answer.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const result = twousers("run", "--json");
  must(result.status === 1, "the run finds leaks and exits with 1", result.stderr);
  const report = JSON.parse(result.stdout || "{}");
  const found = Object.fromEntries((report.findings ?? []).map(({ route, noSignIn }) => [route, `leak${noSignIn ? ", no sign-in needed" : ""}`]));
  must(JSON.stringify(Object.entries(found).sort()) === JSON.stringify(Object.entries(EXPECTED).sort()), "exactly the 3 leaks", JSON.stringify(found, null, 2));
  must(report.pleaseCheck?.length === 0, "nothing else to check", JSON.stringify(report.pleaseCheck?.map(({ route }) => route)));
  const rest = Object.fromEntries((report.everythingElse ?? []).map(({ route, result: text }) => [route, text]));
  must(/none of user A's data/.test(rest["GET /api/profile"]), "GET /api/profile isn't called a leak", rest["GET /api/profile"]);
  must(/refused/.test(rest["GET /api/drafts/:id"]), "GET /api/drafts/:id isn't called a leak", rest["GET /api/drafts/:id"]);
  const stopped = report.notTested?.find(({ title }) => title === "Requests I stopped")?.items ?? [];
  must(stopped.some((item) => /server action/.test(item)), "the server action was stopped", stopped.join("\n"));
  const left = report.notTested?.find(({ title }) => title === "Links and buttons I left alone")?.items ?? [];
  must(left.includes("Log out"), "the log-out link was left alone", left.join("\n"));

  for (const { id, route } of report.findings ?? []) {
    const { stderr } = twousers("fix", id);
    must(stderr.includes(FILES[route]), `fix ${id} finds ${FILES[route]}`, stderr);
  }
} finally {
  app.kill();
  await rm(folder, { recursive: true, force: true });
}
