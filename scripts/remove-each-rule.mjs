// Removes one rule at a time from a temporary copy and runs the unit tests.
// If every test still passes without a rule, that rule isn't really tested, and this script fails.
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REMOVALS } from "./rules-to-remove.mjs";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Runs the unit tests in a temporary copy, with one rule removed. With no removal it checks the untouched copy. */
async function failingTests(removal) {
  const copy = await mkdtemp(join(tmpdir(), "twousers-rule-"));
  try {
    for (const item of ["src", "test", "practice", "package.json", "tsconfig.json", "vitest.config.ts"]) {
      await cp(join(root, item), join(copy, item), { recursive: true });
    }
    await symlink(join(root, "node_modules"), join(copy, "node_modules"), "junction");
    if (removal) {
      const path = join(copy, removal.file);
      const source = await readFile(path, "utf8");
      if (source.split(removal.find).length !== 2) return { error: `the text to remove must appear exactly once in ${removal.file}` };
      await writeFile(path, source.replace(removal.find, () => removal.replace));
    }
    const output = join(copy, "result.json");
    const args = [join(root, "node_modules/vitest/vitest.mjs"), "run", "--project", "unit", "--reporter", "json", "--outputFile", output, "--maxWorkers", "2", "--exclude", "test/unit/docs.test.ts"]; // that one is about the documentation
    const exit = await run(process.execPath, args, { cwd: copy, maxBuffer: 64e6 }).catch((error) => error);
    const report = JSON.parse(await readFile(output, "utf8").catch(() => "null"));
    if (!report?.numTotalTests) return { error: `the tests didn't run: ${String(exit.stderr ?? exit.message).slice(0, 300)}` };
    return { count: report.numFailedTests + report.testResults.filter((file) => file.status === "failed" && file.assertionResults.length === 0).length };
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

const untouched = await failingTests();
if (untouched.error || untouched.count) {
  console.error(`The unit tests must pass before rules are removed. ${untouched.error ?? `${untouched.count} failed.`}`);
  process.exit(1);
}

const queue = [...REMOVALS.entries()];
const results = [];
await Promise.all(
  Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 2)) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await failingTests(next[1]);
  }),
);

let missed = 0;
for (const [index, { name }] of REMOVALS.entries()) {
  const { count, error } = results[index];
  const ok = !error && count > 0;
  if (!ok) missed++;
  console.log(`${ok ? "caught" : "MISSED"}  ${name}${error ? `  (${error})` : `  (${count} failing)`}`);
}
console.log(`\n${REMOVALS.length - missed} of ${REMOVALS.length} removed rules were caught by a test.`);
process.exit(missed ? 1 : 0);
