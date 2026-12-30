import type { Browser, BrowserContextOptions, Page } from "playwright-core";
import type { HttpRequest, Who } from "../types.js";
import { openSignedIn, type Session } from "../session.js";
import type { Limiter } from "../limiter.js";
import { isLocalAddress } from "../ownership.js";
import { looksLikeId, shapeOfUrl } from "../shape.js";
import { createSkipList } from "./skip.js";
import { lookAtPage, preparePage, type PageControl, type PageLook } from "./page-scripts.js";
import { Recorder } from "./recorder.js";

const PER_SHAPE = 3;
const PER_LIST = 12;
const CLICKS_PER_PAGE = 30;

export interface ExploreOptions {
  who: Who;
  app: URL;
  startPages: string[];
  readOnlyPosts: string[];
  skipWords: string[];
  maxPages: number;
  /** When exploring must stop, as a `Date.now()` time. */
  deadline: number;
  limiter: Limiter;
  /** Opens only the start pages, without following links or clicking. Used by `verify`. */
  onlyStartPages?: boolean;
  session: Session | null;
  /** The longest time to wait for one page, in milliseconds. */
  patience?: number;
  onPage?: (pages: number, address: string) => void;
  contextOptions?: BrowserContextOptions;
}

export interface SkippedControl {
  text: string;
  address: string | null;
  word: string;
}

export interface Exploration {
  who: Who;
  recorder: Recorder;
  page: Page;
  pages: string[];
  /** Screens found without a new address, for example behind a tab. */
  views: number;
  skipped: SkippedControl[];
  forms: string[];
  uploads: number;
  /** In plain words: which limits were reached. */
  limits: string[];
  /** Files that downloaded instead of opening. They still have to be fetched. */
  downloads: HttpRequest[];
}

/** Explores the app as one person: breadth first, a few addresses per shape, clicking controls that look harmless. */
export async function explore(browser: Browser, options: ExploreOptions): Promise<Exploration> {
  const { who, app, deadline, limiter, session, maxPages } = options;
  const skipList = createSkipList(options.skipWords);
  const recorder = new Recorder(app.origin, { skipList, readOnlyPosts: options.readOnlyPosts }, limiter);
  if (options.patience) recorder.patience = options.patience;
  const contextOptions: BrowserContextOptions = {
    ...options.contextOptions,
    acceptDownloads: false,
    serviceWorkers: "block",
    ignoreHTTPSErrors: isLocalAddress(app.origin), // certificates made for local development
  };
  const context = session ? await openSignedIn(browser, contextOptions, session) : await browser.newContext(contextOptions);
  await context.addInitScript(preparePage, session?.sessionStorage ?? {});
  await recorder.attach(context);
  const page = await context.newPage();
  await recorder.guardPage(page);

  const result: Exploration = { who, recorder, page, pages: [], views: 0, skipped: [], forms: [], uploads: 0, limits: [], downloads: [] };
  const queue: string[] = [];
  const known = new Set<string>();
  const perShape = new Map<string, number>();
  const perList = new Map<string, Set<string>>();
  const useless = new Map<string, number>();
  const forms = new Set<string>();
  const limits = new Set<string>();

  const enqueue = (address: string): boolean => {
    const url = tidyAddress(address);
    if (!url || url.origin !== app.origin || known.has(url.href)) return false;
    known.add(url.href);
    const shape = shapeOfUrl(url.href);
    const count = perShape.get(shape) ?? 0;
    if (count >= PER_SHAPE) return false;
    // Addresses such as /blog/some-title have no id, so a long list of them is limited by its parent instead.
    const parts = url.pathname.split("/");
    const last = parts.pop() ?? "";
    if (parts.length > 1 && !looksLikeId(last)) {
      const siblings = perList.get(parts.join("/")) ?? new Set();
      if (!siblings.has(last) && siblings.size >= PER_LIST) return false;
      perList.set(parts.join("/"), siblings.add(last));
    }
    perShape.set(shape, count + 1);
    queue.push(url.href);
    return true;
  };

  const skip = (text: string, address: string | null, hint = ""): boolean => {
    const word = skipList.risky({ text: text || hint, address });
    if (word && !result.skipped.some((item) => item.text === text && item.address === address)) result.skipped.push({ text, address, word });
    return word !== null;
  };

  /** Reads the page, queues its links and reports how many addresses were new. */
  const look = async (): Promise<PageLook & { fresh: number }> => {
    const seen = await page.evaluate(lookAtPage).catch((): PageLook => ({ links: [], controls: [], forms: [], uploads: 0, signature: "" }));
    let fresh = 0;
    for (const { address, text } of seen.links) if (!skip(text, address) && enqueue(address)) fresh++;
    for (const form of seen.forms) forms.add(form);
    result.uploads = Math.max(result.uploads, seen.uploads);
    return { ...seen, fresh };
  };

  page.on("dialog", (dialog) => void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => {}));
  page.on("download", (download) => {
    result.downloads.push({ method: "GET", url: download.url(), headers: {}, body: null });
    void download.cancel().catch(() => {});
  });
  context.on("page", (popup) => {
    void (async () => {
      await popup.waitForURL(/^https?:/, { timeout: 2000, waitUntil: "commit" }).catch(() => {});
      enqueue(popup.url());
      await popup.close().catch(() => {});
    })();
  });

  const open = async (address: string): Promise<"page" | "file" | "failed"> => {
    recorder.page = address;
    recorder.rhythm.begin(Date.now(), "page");
    const downloads = result.downloads.length;
    const opened = await page.goto(address, { waitUntil: "domcontentloaded", timeout: 20_000 }).then(() => true, () => false);
    await recorder.settle();
    if (opened) return "page";
    return result.downloads.length > downloads ? "file" : "failed";
  };

  const timeIsUp = (): boolean => {
    if (Date.now() < deadline) return false;
    limits.add("the time limit");
    return true;
  };

  /** Clicks every harmless control on the page once, including the ones that appear on the way. */
  const clickThrough = async (address: string): Promise<void> => {
    const done = new Map<string, number>();
    const signatures = new Set<string>();
    let current = await look();
    if (current.links.length === 0 && current.controls.length === 0 && result.pages.length <= 3) {
      // An empty first page may still be starting. Give it one more chance before calling it a dead end.
      recorder.rhythm.begin(Date.now(), "click");
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await recorder.settle();
      current = await look();
    }
    signatures.add(current.signature);
    for (let clicks = 0; clicks < CLICKS_PER_PAGE; clicks++) {
      if (timeIsUp()) return;
      const next = current.controls.find((control) => {
        const key = controlKey(control);
        const allowed = /\b(more|next|older)\b/i.test(control.name) ? 3 : 1;
        return (done.get(key) ?? 0) < allowed && (useless.get(key) ?? 0) < 2 && !skip(control.name, control.address, control.hint);
      });
      if (!next) return;
      const key = controlKey(next);
      done.set(key, (done.get(key) ?? 0) + 1);

      const before = { exchanges: recorder.exchanges.length, stopped: recorder.stopped.length };
      recorder.rhythm.begin(Date.now(), "click");
      if (!(await click(page, next))) continue;
      await recorder.settle();

      const moved = tidyAddress(page.url())?.href !== tidyAddress(address)?.href;
      let useful = moved || recorder.exchanges.length > before.exchanges || recorder.stopped.length > before.stopped;
      if (moved) {
        // Take in the new screen's links, then go back to try the remaining controls here.
        enqueue(page.url());
        await look();
        if ((await open(address)) !== "page") return;
      }
      current = await look();
      if (!signatures.has(current.signature)) {
        signatures.add(current.signature);
        if (!moved) result.views++;
        useful = true;
      }
      if (!useful && current.fresh === 0) useless.set(key, (useless.get(key) ?? 0) + 1);
    }
  };

  for (const start of [app.href, ...options.startPages.map((path) => new URL(path, app.origin).href)]) enqueue(start);
  while (queue.length > 0) {
    if (timeIsUp()) break;
    if (result.pages.length >= maxPages) {
      limits.add("the page limit");
      break;
    }
    const address = queue.shift()!;
    const opened = await open(address);
    if (opened === "failed") continue;
    result.pages.push(address);
    options.onPage?.(result.pages.length, address);
    if (opened === "file") continue; // the browser still shows the page before it
    // Some apps send people to another site to sign in. That site isn't part of the test, so nothing is clicked there.
    if (options.onlyStartPages || new URL(page.url()).origin !== app.origin) continue;
    enqueue(page.url()); // a redirect may have led somewhere new
    await clickThrough(address);
  }
  if (queue.length > 0) limits.add(`${queue.length} known addresses not opened`);
  result.forms = [...forms];
  result.limits = [...limits];
  return result;
}

async function click(page: Page, control: PageControl): Promise<boolean> {
  const handle = await page.evaluateHandle((index) => (window as unknown as { __twousers?: Element[] }).__twousers?.[index] ?? null, control.index).catch(() => null);
  const element = handle?.asElement();
  if (!element) return false;
  try {
    await element.click({ timeout: 1000, noWaitAfter: true });
    return true;
  } catch {
    // Something may lie on top of it, such as an open menu. Close it and try once more.
    await page.keyboard.press("Escape").catch(() => {});
    return element.click({ timeout: 800, noWaitAfter: true }).then(() => true, () => false);
  } finally {
    await element.dispose().catch(() => {});
  }
}

const controlKey = ({ role, name, hint }: PageControl) => `${role} ${(name || hint).replace(/\d+/g, "0")}`;

/** Removes the part after # unless it is a route of a single-page app. */
function tidyAddress(address: string): URL | null {
  if (!/^https?:/.test(address)) return null;
  const url = new URL(address);
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url;
}
