import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface CliResult {
  code: number | null;
  out: string;
  err: string;
}

/** Runs the built command line in a folder, without a terminal, like a build server does. */
export function cli(folder: string, args: string[], env: Record<string, string> = {}): Promise<CliResult> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [resolve("dist/cli.js"), ...args], { cwd: folder, env: { ...process.env, CI: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("exit", (code) => done({ code, out, err }));
  });
}

export async function withFolder<T>(use: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "twousers-test-"));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** The sign-in file from the README, with test passwords from the environment. */
export const writeAuthFile = (folder: string): Promise<void> =>
  writeFile(
    join(folder, "twousers.auth.mjs"),
    `export async function signIn(page, user) {
  await page.goto("/login");
  await page.fill('[name="email"]', user.who === "b" && process.env.SAME_ACCOUNT ? "ananya@test.local" : user.email);
  await page.fill('[name="password"]', user.who === "a" || process.env.SAME_ACCOUNT ? process.env.PASSWORD_A : process.env.PASSWORD_B);
  await page.click("button");
  await page.waitForURL((url) => !url.pathname.includes("login"));
}
`,
  );
