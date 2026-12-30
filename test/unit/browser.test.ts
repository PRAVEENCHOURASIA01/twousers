import type { Browser, LaunchOptions } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import { launchBrowser } from "../../src/browser.js";

/** A computer where only the browsers in `installed` start. */
function computer(...installed: string[]) {
  const tried: string[] = [];
  const launch = async (options: LaunchOptions): Promise<Browser> => {
    const name = options.channel ?? "chromium";
    tried.push(name);
    if (installed.includes(name)) return { name } as unknown as Browser;
    throw new Error(`browserType.launch: Chromium distribution '${name}' is not found at /somewhere`);
  };
  return { launch, tried, install: (name: string) => installed.push(name) };
}

describe("finding a browser", () => {
  it("uses the person's Chrome, or Edge when there is no Chrome", async () => {
    expect(await launchBrowser({}, undefined, computer("chrome").launch)).toEqual({ name: "chrome" });
    expect(await launchBrowser({}, undefined, computer("msedge").launch)).toEqual({ name: "msedge" });
  });
  it("asks before it downloads one, and accepts a no", async () => {
    const { launch } = computer();
    const ask = vi.fn(async () => false);
    await expect(launchBrowser({}, ask, launch)).rejects.toMatchObject({ name: "SetupError", next: expect.stringContaining("Install Google Chrome") });
    expect(ask).toHaveBeenCalledOnce();
  });
  it("starts the downloaded one after a yes", async () => {
    const { launch, install } = computer();
    expect(await launchBrowser({}, async () => (install("chromium"), true), launch)).toEqual({ name: "chromium" });
  });
  it("never asks when a browser is there", async () => {
    const ask = vi.fn(async () => true);
    await launchBrowser({}, ask, computer("chrome").launch);
    expect(ask).not.toHaveBeenCalled();
  });
});
