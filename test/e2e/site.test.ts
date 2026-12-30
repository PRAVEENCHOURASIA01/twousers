import { readFileSync } from "node:fs";
import { AxeBuilder } from "@axe-core/playwright";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveSite } from "../../scripts/serve-site.mjs";
import { launchBrowser } from "../../src/browser.js";
import { ananya } from "../helpers/people.js";

let browser: Browser;
let site: Awaited<ReturnType<typeof serveSite>>;
beforeAll(async () => {
  [browser, site] = await Promise.all([launchBrowser({}), serveSite()]);
});
afterAll(async () => {
  await browser?.close();
  site?.close();
});

const open = async (path: string, width: number, use: (page: Page, problems: string[]) => Promise<void>): Promise<void> => {
  const context = await browser.newContext({ viewport: { width, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("request", (request) => !request.url().startsWith(site.url) && !request.url().startsWith("data:") && problems.push(`asked for ${request.url()}`));
  page.on("response", (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));
  await page.goto(site.url + path, { waitUntil: "networkidle" });
  await use(page, problems);
  expect(await context.cookies()).toEqual([]);
  await context.close();
};

describe.concurrent("the site", () => {
  it.each([360, 768, 1440])("has no accessibility problems and nothing sticks out at %i px", async (width) => {
    await open("/", width, async (page, problems) => {
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(problems).toEqual([]); // nothing from other sites, nothing missing, nothing blocked by the policy
    });
  });

  it("shows the question, the command and A's secret in B's column on the first screen", async () => {
    await open("/", 1440, async (page) => {
      expect(await page.locator("h1").innerText()).toMatch(/Can\s+user B\s+see\s+user A\u2019s\s+data\?/);
      const proof = page.locator(".side-b mark.a", { hasText: ananya.secret });
      for (const part of [page.locator("#command"), proof]) expect((await part.boundingBox())!.y).toBeLessThan(800);
    });
  });

  it("the copy button copies the command", async () => {
    await open("/", 1440, async (page) => {
      await page.getByRole("button", { name: "Copy" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("npx twousers demo");
      expect(await page.locator("button").innerText()).toBe("Copied");
    });
  });

  it("the sample report is real demo output, labelled as the practice app, and every link into it works", async () => {
    await open("/", 1440, async (page) => {
      const links = await page.locator(".found a").evaluateAll((all) => all.map((link) => [link.getAttribute("href")!, link.textContent!]));
      expect(links).toHaveLength(8);
      await page.getByRole("link", { name: "Open the whole sample report" }).click();
      await page.waitForURL("**/sample-report");
      expect(await page.locator("h1").innerText()).toBe("User B could reach user A\u2019s data in 8 places.");
      expect(await page.locator(".notice").innerText()).toContain("This is the practice app that comes with TwoUsers.");
      for (const [address, title] of links) expect(await page.locator(`[id="${address!.split("#")[1]}"] h3`).innerText()).toBe(title);
    });
  });

  it("never claims that anything is secure or safe, and invents nobody", async () => {
    await open("/", 1440, async (page) => {
      const text = await page.locator("body").innerText();
      expect(text).not.toMatch(/\b(secure|safe|safely|trusted by|customers|testimonial|stars)\b/i);
    });
    expect(readFileSync("site/index.html", "utf8")).not.toMatch(/analytics\.|gtag|plausible|posthog/i);
  });
});
