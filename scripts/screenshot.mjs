// Takes full-page screenshots at phone, tablet and desktop width: node scripts/screenshot.mjs <file or address> <output folder> [name]
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const [target, folder, name = "page"] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
for (const width of [360, 768, 1440]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: width === 360 ? 2 : 1 });
  await page.goto(/^https?:/.test(target) ? target : pathToFileURL(resolve(target)).href, { waitUntil: "networkidle" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (overflow > 0) console.log(`${width}px: the page is ${overflow}px too wide`);
  await page.screenshot({ path: join(folder, `${name}-${width}-top.png`) });
  await page.screenshot({ path: join(folder, `${name}-${width}-full.png`), fullPage: true });
  await page.close();
}
await browser.close();
