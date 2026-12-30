import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AxeBuilder } from "@axe-core/playwright";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLeakyNotes } from "../../practice/leaky-notes/server.mjs";
import { launchBrowser } from "../../src/browser.js";
import { buildReport } from "../../src/report/build.js";
import { renderReport } from "../../src/report/html.js";
import { ananya } from "../helpers/people.js";
import { runPractice } from "../helpers/run.js";

// A real report, made from a run where A's own note tries to break out of the page.
const NASTY = `<script>document.title="owned"</script></script><img src=x onerror=document.title="owned">`;
let browser: Browser;
let folder: string;
let address: string;

beforeAll(async () => {
  browser = await launchBrowser({});
  folder = await mkdtemp(join(tmpdir(), "twousers-report-"));
  const app = await startLeakyNotes();
  app.data.notes[0]!.text = `${NASTY} ${ananya.secret} ${NASTY}`;
  app.data.notes[0]!.title = NASTY;
  const outcome = await runPractice(browser, app);
  expect(app.data.notes[0]!.title).toBe(NASTY); // put back exactly
  await app.close();
  const path = join(folder, "report.html");
  await writeFile(path, renderReport(buildReport(outcome)));
  address = pathToFileURL(path).href;
});
afterAll(async () => {
  await browser?.close();
  await rm(folder, { recursive: true, force: true });
});

const open = async (width: number, use: (page: Page, asked: string[]) => Promise<void>): Promise<void> => {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.goto(address);
  await use(page, asked);
  await context.close();
};

describe("the report in a browser", () => {
  it("runs nothing from the tested app, and asks the internet for nothing", async () => {
    await open(1280, async (page, asked) => {
      await page.waitForTimeout(200);
      expect(await page.title()).toMatch(/^TwoUsers report/);
      expect(await page.locator("script, img, svg, iframe").count()).toBe(0);
      expect(await page.locator("body").innerText()).toContain(`<script>document.title="owned"</script>`);
      expect(asked.filter((url) => !url.startsWith("file:") && !url.startsWith("data:"))).toEqual([]);
    });
  });
  it.each([360, 768, 1440])("has no accessibility problems and nothing sticks out at %i px", async (width) => {
    await open(width, async (page) => {
      for (const summary of await page.locator("summary").all()) await summary.click();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
  it("shows what B got first on a phone, and side by side on a desktop", async () => {
    const places = (page: Page) => page.locator(".finding").first().evaluate((finding) => [".side-a", ".side-b"].map((side) => finding.querySelector(side)!.getBoundingClientRect()).map(({ x, y }) => ({ x, y })));
    await open(360, async (page) => {
      const [a, b] = await places(page);
      expect(b!.y).toBeLessThan(a!.y);
    });
    await open(1280, async (page) => {
      const [a, b] = await places(page);
      expect([a!.y === b!.y, a!.x < b!.x]).toEqual([true, true]);
    });
  });
  it("works with the keyboard", async () => {
    await open(1280, async (page) => {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Skip to the findings");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      expect(await page.locator("details[open]").count()).toBe(1);
    });
  });
  it("prints everything, including the folded parts", async () => {
    await open(1280, async (page) => {
      await page.emulateMedia({ media: "print" });
      expect(await page.locator(".rest li").first().evaluate((item) => item.getBoundingClientRect().height)).toBeGreaterThan(0);
    });
  });
});
