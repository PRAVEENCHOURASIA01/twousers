import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import { startLeakyNotes, USERS } from "../../practice/leaky-notes/server.mjs";
import { startLeakyTokens } from "../../practice/leaky-tokens/server.mjs";
import { captureSession } from "../../src/commands/login.js";
import type { Report } from "../../src/report/build.js";
import { cli, withFolder, writeAuthFile } from "../helpers/cli.js";

const { ananya, bilal } = USERS;
const passwords = { PASSWORD_A: ananya.password, PASSWORD_B: bilal.password };
const answers = (app: string) => ["--app", app, "--a-email", ananya.email, "--a-secret", ananya.secret, "--b-email", bilal.email, "--b-secret", bilal.secret];
const setLimits = async (folder: string, extra: object = {}) => {
  const path = join(folder, "twousers.config.json");
  await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), limits: { requestsPerSecond: 200 }, ...extra }));
};
const IDS = ["change-notes-title", "files", "history", "invoices", "me", "notes", "notes-print", "orders"];

describe.concurrent("commands", () => {
  it("init, run, verify and report, on an app that is then fixed", async () => {
    await withFolder(async (folder) => {
      let app = await startLeakyNotes();
      const port = Number(new URL(app.url).port);
      try {
        await writeFile(join(folder, ".gitignore"), "node_modules");
        expect((await cli(folder, ["init", ...answers(app.url)])).code).toBe(0);
        expect(await readFile(join(folder, ".gitignore"), "utf8")).toBe("node_modules\n\n# TwoUsers keeps sign-in sessions here\n.twousers/\n");
        await setLimits(folder);
        await writeAuthFile(folder);

        const first = await cli(folder, ["run", "--test-writes", "--yes", "--json"], passwords);
        expect(first.code).toBe(1);
        const report = JSON.parse(first.out) as Report;
        expect(report.answer).toBe("User B could reach user A's data in 8 places.");
        expect(report.findings.map(({ id }) => id).sort()).toEqual(IDS);
        expect(report.findings[0]).toMatchObject({ id: "invoices", noSignIn: true });
        expect(report.pleaseCheck.map(({ id }) => id)).toEqual(["templates"]);
        expect(first.err).toContain("User B could reach user A's data in 8 places.");
        expect(first.err).not.toContain("\u001B"); // no terminal, so no colours or cursor movement
        if (process.platform !== "win32") {
          expect((await stat(join(folder, ".twousers"))).mode & 0o777).toBe(0o700);
          for (const name of ["report.html", "report.json", "last-run.json"]) expect((await stat(join(folder, ".twousers", name))).mode & 0o777).toBe(0o600);
        }

        const [still, unknown, opened] = await Promise.all([cli(folder, ["verify", "notes"], passwords), cli(folder, ["verify", "nothing-like-this"], passwords), cli(folder, ["report", "--no-open"])]);
        expect([still.code, still.err]).toEqual([1, expect.stringContaining("Still there.")]);
        expect(unknown.err).toContain("notes-print");
        expect(opened.err).toContain(join(".twousers", "report.html"));

        await app.close();
        app = await startLeakyNotes({ port, fixed: true });
        const [templates, ...checks] = await Promise.all(["templates", "notes", "me", "history", "files", "change-notes-title"].map((id) => cli(folder, ["verify", id, "--yes"], passwords)));
        for (const check of checks) expect([check.code, check.err]).toEqual([0, expect.stringContaining("Fixed here.")]);
        expect([templates!.code, templates!.err]).toEqual([0, expect.stringContaining("Please check.")]);
        expect(app.data.notes[0]!.title).toBe("House sitting");
      } finally {
        await app.close();
      }
    });
  });

  it.each([
    { args: ["run", "--test-writes", "--yes"], code: 0 },
    { args: ["run", "--strict"], code: 1 },
  ])("a fixed app: twousers $args exits with $code", async ({ args, code }) => {
    await withFolder(async (folder) => {
      const app = await startLeakyNotes({ fixed: true });
      try {
        await cli(folder, ["init", ...answers(app.url)]);
        await setLimits(folder);
        await writeAuthFile(folder);
        expect((await cli(folder, args, passwords)).code).toBe(code);
      } finally {
        await app.close();
      }
    });
  });

  it.skipIf(process.platform === "win32")("Ctrl+C during a change test puts the record back before it leaves", async () => {
    await withFolder(async (folder) => {
      const app = await startLeakyNotes();
      try {
        await cli(folder, ["init", ...answers(app.url)]);
        // Only the pages that matter, and slow enough to be interrupted halfway through a change.
        await setLimits(folder, { limits: { requestsPerSecond: 12, pages: 3 }, startPages: ["/account", "/notes/101"] });
        await writeAuthFile(folder);
        const child = spawn(process.execPath, [resolve("dist/cli.js"), "run", "--test-writes", "--yes"], { cwd: folder, env: { ...process.env, CI: "1", ...passwords }, stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        child.stderr.on("data", (chunk) => (err += chunk));
        const changedByB = () => app.data.notes.find(({ title }) => title.startsWith("twousers"));
        const ended = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
        await vi.waitUntil(changedByB, { timeout: 60_000, interval: 5 });
        child.kill("SIGINT");
        expect(await ended).toBe(130);
        expect(err).toContain("putting back the record");
        expect(app.data.notes.map(({ title }) => title)).toEqual(["House sitting", "Gift ideas", "Career", "Gym plan"]);
      } finally {
        await app.close();
      }
    });
  });

  it("an invalid run gives no results and exits with 2", async () => {
    await withFolder(async (folder) => {
      const app = await startLeakyNotes();
      try {
        await cli(folder, ["init", ...answers(app.url)]);
        await setLimits(folder);
        await writeAuthFile(folder);
        const result = await cli(folder, ["run", "--json"], { ...passwords, SAME_ACCOUNT: "1" });
        expect(result.code).toBe(2);
        expect(JSON.parse(result.out)).toMatchObject({ valid: false, problem: expect.stringContaining("signed in as ananya@test.local") });
        expect(result.out).not.toContain("findings");
        await expect(stat(join(folder, ".twousers", "report.html"))).rejects.toThrow();
      } finally {
        await app.close();
      }
    });
  });

  it("setup problems exit with 3 and say what to do next", async () => {
    await withFolder(async (folder) => {
      const expectProblem = async (args: string[], message: string | RegExp) => {
        const { code, err } = await cli(folder, args);
        expect([code, err]).toEqual([3, expect.stringMatching(message)]);
      };
      await expectProblem(["run"], /no twousers\.config\.json[^]*npx twousers init/);
      await expectProblem(["dance"], /no command called "dance"/);
      await expectProblem(["run", "--unknown"], /Unknown option/);
      await expectProblem(["init"], /as options/);
      await expectProblem(["init", ...answers("not an address")], /web address/);
      await expectProblem(["report"], /no report/);
      const app = await startLeakyNotes();
      await cli(folder, ["init", ...answers(app.url)]);
      await expectProblem(["run"], /hasn't signed in yet[^]*login a/);
      await expectProblem(["login", "c"], /login a/);
      await expectProblem(["login", "a"], /needs a screen/);
      await expectProblem(["run", "--test-writes"], /--yes/);
      await expectProblem(["run", "--max-pages", "zero"], /number above 0/);
      await expectProblem(["verify", "x"], /no earlier run/);
      await expectProblem(["init", ...answers(app.url)], /already exists/);
      await app.close();
      await expectProblem(["run"], /didn't open[^]*Start your app first/);
      // Another host needs the proof, whatever else is given.
      const { err } = await cli(folder, ["init", "--yes", ...answers("https://twousers-does-not-exist.example")]);
      expect(err).toMatch(/twousers\.txt[^]*twousers-[0-9a-f]{48}/);
      await expectProblem(["run", "--yes"], /couldn't confirm that you control/);
      await expectProblem(["login", "a"], /couldn't confirm that you control/);
    });
  });

  it("no cookie, token or password ever leaves the session files", async () => {
    const passwordsAndTokens: string[] = [ananya.password, bilal.password];
    const check = async (folder: string, outputs: string[]) => {
      const names = (await readdir(join(folder, ".twousers"))).filter((name) => !name.startsWith("session-"));
      expect(names).toContain("last-run.json");
      const texts = [...outputs, ...(await Promise.all(names.map((name) => readFile(join(folder, ".twousers", name), "utf8"))))];
      expect(passwordsAndTokens.length).toBeGreaterThan(3);
      for (const secret of passwordsAndTokens) for (const text of texts) expect(text.includes(secret)).toBe(false);
    };
    await withFolder(async (folder) => {
      const app = await startLeakyNotes();
      await cli(folder, ["init", ...answers(app.url)]);
      await setLimits(folder);
      await writeAuthFile(folder);
      const { out, err } = await cli(folder, ["run", "--json", "--test-writes", "--yes"], { ...passwords, DEBUG: "1" });
      passwordsAndTokens.push(...app.sessions.keys());
      await app.close();
      await check(folder, [out, err]);
    });
    await withFolder(async (folder) => {
      const app = await startLeakyTokens({ tokenSeconds: 4 });
      await cli(folder, ["init", ...answers(app.url)]);
      await setLimits(folder, { apiHosts: [app.apiUrl] });
      await writeAuthFile(folder);
      const { code, out, err } = await cli(folder, ["run", "--json"], { ...passwords, DEBUG: "1" });
      expect(code).toBe(1);
      passwordsAndTokens.push(...app.issued);
      await app.close();
      await check(folder, [out, err]);
      const verified = await cli(folder, ["verify", "projects"], passwords); // the app is closed, so this can't work
      expect(verified.code).toBe(3);
    });
  });

  it("login keeps the session until the window closes", async () => {
    const app = await startLeakyNotes();
    const browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    const captured = captureSession(context, page, new Promise(() => {}));
    await page.goto(`${app.url}/login`);
    await page.fill('[name="email"]', ananya.email);
    await page.fill('[name="password"]', ananya.password);
    await page.click("button");
    await page.waitForURL(`${app.url}/`);
    await page.waitForTimeout(700);
    await context.close();
    expect((await captured)?.storageState.cookies.map(({ name }) => name)).toEqual(["sid"]);
    await browser.close();
    await app.close();
  });

  it("the demo needs no setup and leaves the project's own files alone", async () => {
    await withFolder(async (folder) => {
      const { code, err } = await cli(folder, ["demo"]);
      expect(code).toBe(1);
      expect(err).toContain("User B could reach user A's data in 8 places.");
      expect(err).toContain(ananya.secret);
      expect(await readdir(folder)).toEqual([".twousers"]);
      const fixed = await cli(folder, ["demo", "--fixed"]);
      expect([fixed.code, fixed.err]).toEqual([0, expect.stringContaining("I found no place where user B could reach user A's data.")]);
    });
  });
});
