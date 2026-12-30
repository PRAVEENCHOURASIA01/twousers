import { existsSync } from "node:fs";
import { chromium, type Browser, type LaunchOptions } from "playwright-core";
import { SetupError } from "./ownership.js";

export interface BrowserChoice {
  name: string;
  options: LaunchOptions;
}

/** Playwright's own Chromium if it is installed, then the person's Chrome or Edge. */
function choices(): BrowserChoice[] {
  const list: BrowserChoice[] = [
    { name: "Google Chrome", options: { channel: "chrome" } },
    { name: "Microsoft Edge", options: { channel: "msedge" } },
  ];
  const own = process.env["TWOUSERS_BROWSER"];
  if (own) list.unshift({ name: own, options: existsSync(own) ? { executablePath: own } : { channel: own } });
  else if (existsSync(chromium.executablePath())) list.unshift({ name: "Chromium", options: {} });
  return list;
}

/** Starts a browser. When none is installed, it calls `offerDownload`, which must ask the person first. */
export async function launchBrowser(options: LaunchOptions, offerDownload?: () => Promise<boolean>, launch: (options: LaunchOptions) => Promise<Browser> = (all) => chromium.launch(all)): Promise<Browser> {
  // Keeps frames from other sites in the same process, so the network guard sees their requests too.
  const args = ["--disable-site-isolation-trials", ...(options.args ?? [])];
  let lastError = "";
  for (const choice of choices()) {
    try {
      // Ctrl+C is handled in interrupt.ts. By default Playwright would end the program at once.
      return await launch({ ...options, ...choice.options, args, handleSIGINT: false, handleSIGTERM: false });
    } catch (error) {
      lastError = String((error as Error).message).split("\n")[0]!;
    }
  }
  if (offerDownload && (await offerDownload())) return launch({ ...options, args, handleSIGINT: false, handleSIGTERM: false });
  throw new SetupError(
    `I couldn't start a browser. ${/not found|doesn't exist/i.test(lastError) ? "Chrome, Edge and Chromium don't seem to be installed." : lastError}`,
    "Install Google Chrome, or run: npx playwright-core install chromium",
  );
}
