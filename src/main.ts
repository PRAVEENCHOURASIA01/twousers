import { parseArgs } from "node:util";
import { createContext, explain, type Flags } from "./commands/shared.js";
import { SetupError } from "./ownership.js";
import { InvalidRun } from "./replay/who.js";
import { VERSION } from "./version.js";

const HELP = `
  TwoUsers ${VERSION}. Can user B see or change user A's private data?

  npx twousers demo           Try it on a practice app. Needs no setup.

  On your own app, with two test accounts:
  npx twousers init           Answer a few questions
  npx twousers login a        Sign in as user A in a real browser
  npx twousers login b        Sign in as user B
  npx twousers run            Explore, test and write the report

  npx twousers verify <id>    Test one finding again after a fix
  npx twousers fix <id>       Find the code, and optionally ask an AI for a fix
  npx twousers report         Open the last report

  Options
  --test-writes        Also test whether B can change A's data
  --max-pages <n>      Pages to open for each user (80)
  --max-minutes <n>    Time for exploring (5)
  --headed             Show the browser
  --headless           Hide the browser in the demo
  --fixed              Run the demo on the corrected practice app
  --json               Print the result as JSON
  --strict             "Please check" counts as a leak
  --no-open            Don't open the report
  --yes                Agree to questions, for scripts

  Exit codes: 0 no leaks found, 1 leaks found, 2 the run was invalid, 3 setup problem.
  Only test apps you own or have written permission to test.
`;

export async function main(argv: string[], project: string): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      options: {
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
        json: { type: "boolean" },
        strict: { type: "boolean" },
        headed: { type: "boolean" },
        headless: { type: "boolean" },
        open: { type: "boolean" },
        yes: { type: "boolean", short: "y" },
        fixed: { type: "boolean" },
        "test-writes": { type: "boolean" },
        "max-pages": { type: "string" },
        "max-minutes": { type: "string" },
        app: { type: "string" },
        "a-email": { type: "string" },
        "a-secret": { type: "string" },
        "b-email": { type: "string" },
        "b-secret": { type: "string" },
      },
    });
  } catch (error) {
    process.stderr.write(`\n  ${(error as Error).message.split(".")[0]}.\n\n  Run \`npx twousers --help\` to see every option.\n\n`);
    return 3;
  }
  const { values, positionals } = parsed;
  const [command, target] = positionals;
  if (values.version) return process.stdout.write(`${VERSION}\n`), 0;
  if (values.help || !command) return process.stdout.write(`${HELP}\n`), 0;

  const flags: Flags = {
    json: values.json ?? false, strict: values.strict ?? false, headed: values.headed ?? false, headless: values.headless ?? false,
    open: values.open ?? true, yes: values.yes ?? false, testWrites: values["test-writes"] ?? false, fixed: values.fixed ?? false,
  };
  const context = createContext(project, flags);
  try {
    for (const [name, key] of [["max-pages", "maxPages"], ["max-minutes", "maxMinutes"]] as const) {
      if (values[name] === undefined) continue;
      const number = Number(values[name]);
      if (!(number > 0)) throw new SetupError(`--${name} must be a number above 0.`, `For example: npx twousers run --${name} 20`);
      flags[key] = number;
    }
    // Each command is loaded when it is needed, so `--help` stays quick.
    switch (command) {
      case "demo": return await (await import("./commands/demo.js")).demo(context);
      case "init": return await (await import("./commands/init.js")).init(context, {
        ...(values.app !== undefined ? { app: values.app } : {}),
        ...(values["a-email"] !== undefined ? { aEmail: values["a-email"] } : {}),
        ...(values["a-secret"] !== undefined ? { aSecret: values["a-secret"] } : {}),
        ...(values["b-email"] !== undefined ? { bEmail: values["b-email"] } : {}),
        ...(values["b-secret"] !== undefined ? { bSecret: values["b-secret"] } : {}),
      });
      case "login": return await (await import("./commands/login.js")).login(context, target);
      case "run": return await (await import("./commands/run.js")).run(context);
      case "verify": return await (await import("./commands/verify.js")).verify(context, target);
      case "fix": return await (await import("./commands/fix.js")).fix(context, target);
      case "report": return await (await import("./commands/report.js")).report(context);
      default: throw new SetupError(`There is no command called "${command}".`, "Run `npx twousers --help` to see every command.");
    }
  } catch (error) {
    explain(context, error);
    if (flags.json) process.stdout.write(`${JSON.stringify({ tool: "twousers", version: VERSION, valid: false, problem: (error as Error).message, next: (error as { next?: string }).next ?? null }, null, 2)}\n`);
    if (error instanceof InvalidRun) return 2;
    if (!(error instanceof SetupError) && process.env["DEBUG"]) console.error(error);
    return 3;
  }
}
