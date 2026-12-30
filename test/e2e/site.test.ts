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
      const proof = page.locator(".when-leaky .side-b mark.a", { hasText: ananya.secret });
      for (const part of [page.locator("#command"), proof]) expect((await part.boundingBox())!.y).toBeLessThan(800);
    });
  });

  it.each([360, 1440])("the switch shows the corrected app, also by keyboard and without scripts, at %i px", async (width) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(site.url);
    const b = page.locator(".side-b:visible");
    expect(await b.innerText()).toMatch(/200 OK[^]*spare key is under the blue pot/);
    const height = (await page.locator(".example").boundingBox())!.height;
    await page.locator("#leaky").focus();
    await page.keyboard.press("ArrowRight");
    expect(await b.innerText()).toMatch(/404 Not Found[^]*"Not found"/);
    expect(await b.locator("mark").count()).toBe(0); // no blue left in B's column
    expect(await page.locator(".side-a:visible mark.a").count()).toBe(2); // and A still sees the note
    expect(await page.locator(".line ins:visible").innerText()).toBe("&& n.userId === req.user.id");
    if (width > 720) expect(Math.abs((await page.locator(".example").boundingBox())!.height - height)).toBeLessThan(4); // nothing below jumps
    await page.getByText("Leaky app").click();
    expect(await b.innerText()).toContain("200 OK");
    await context.close();
  });

  it("the chart shows every request once, and its numbers match its squares", async () => {
    await open("/", 1440, async (page) => {
      const rows = await page.locator(".chart > li").evaluateAll((all) => all.map((row) => [parseInt(row.querySelector("b")!.textContent!), row.querySelectorAll("i").length]));
      expect(rows.map(([said, drawn]) => said === drawn)).toEqual([true, true, true]);
      const [real, harmless, refused] = rows.map(([said]) => said!) as [number, number, number];
      expect(await page.locator("#chart").innerText()).toBe(`A simple check raises ${real + harmless} alarms. Only ${real} are real.`);
      expect(await page.locator(".wide").first().innerText()).toContain(`all ${real + harmless + refused} requests`);
      expect(await page.locator(".squares .found").count()).toBe(real);
    });
  });

  it("the film loads only when someone plays it, with captions that match the written words", async () => {
    await open("/", 1440, async (page, problems) => {
      const video = page.locator(".film video");
      await video.scrollIntoViewIfNeeded();
      const asked: string[] = await page.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name));
      expect(asked.filter((address) => /film\.(mp4|vtt)$/.test(address))).toEqual([]); // the page itself stays light
      expect(await video.evaluate((film: HTMLVideoElement) => [film.controls, film.autoplay])).toEqual([true, false]);

      const file = await page.request.get(`${site.url}/film.mp4`);
      const body = await file.body();
      expect(file.headers()["content-type"]).toBe("video/mp4");
      expect(body.length).toBeLessThan(8e6);
      expect(body.indexOf("moov")).toBeLessThan(body.indexOf("mdat")); // starts before the whole file has arrived

      const cues = (await (await page.request.get(`${site.url}/film.vtt`)).text()).trim().split("\n\n").slice(1).map((cue) => cue.split("\n"));
      const times = cues.flatMap(([time]) => time!.split(" --> ").map((at) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3))));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times.at(-1)).toBeLessThan(59);
      const written = await page.locator(".film details p").allTextContents();
      expect(cues.map(([, ...lines]) => lines.join(" ")).join(" ")).toBe(written.join(" "));
      expect(problems).toEqual([]);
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
      const links = await page.locator(".found-list a").evaluateAll((all) => all.map((link) => [link.getAttribute("href")!, link.textContent!]));
      expect(links).toHaveLength(8);
      const picture = page.locator(".picture img");
      await picture.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".picture img")!.naturalWidth > 1000);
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
