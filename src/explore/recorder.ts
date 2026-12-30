import type { BrowserContext, CDPSession, Frame, Page, Request, Route } from "playwright-core";
import type { Exchange, HttpRequest } from "../types.js";
import type { Limiter } from "../limiter.js";
import { shapeOfUrl } from "../shape.js";
import { Rhythm } from "./rhythm.js";
import { decide, isDevelopmentSocket, type GuardOptions } from "./guard.js";

export const MAX_BODY = 5 * 1024 * 1024;
const STATIC = new Set(["script", "stylesheet", "font", "manifest"]);
/** Headers that belong to one connection or to the browser's cache, not to the request itself. */
const NOT_NEEDED = /^(:.*|cookie|host|connection|content-length|accept-encoding|if-none-match|if-modified-since|cache-control|pragma|priority|purpose|upgrade-insecure-requests|sec-ch-.*)$/;

export interface Stopped {
  request: HttpRequest;
  reason: string;
  /** The page that was open at the time. */
  page: string;
}

/** Watches one browser context: guards every request before it leaves, and records every answer. */
export class Recorder {
  readonly exchanges: Exchange[] = [];
  readonly stopped: Stopped[] = [];
  readonly sockets = new Set<string>();
  /** The headers this person's own browser sent, by host, newest value last. Never written anywhere. */
  readonly sentHeaders = new Map<string, Map<string, string[]>>();
  /** Other hosts the app called for data. */
  readonly dataHosts = new Map<string, number>();
  page = "";
  /** The longest time to wait for a page, in milliseconds. */
  patience = 15_000;
  readonly rhythm = new Rhythm();
  readonly #waiting = new Set<Request>();
  /** Kinds of addresses that never finish, such as live streams. They only hold up the first page. */
  readonly #endless = new Set<string>();
  readonly #captures = new Set<Promise<void>>();
  readonly #guard: GuardOptions;
  readonly #limiter: Limiter;
  readonly #appOrigin: string;

  constructor(appOrigin: string, guard: GuardOptions, limiter: Limiter) {
    this.#appOrigin = appOrigin;
    this.#guard = guard;
    this.#limiter = limiter;
  }

  /** Must run before the first page opens. */
  async attach(context: BrowserContext): Promise<void> {
    // The page believes it is connected, but nothing is passed on in either direction. Closing the connection instead
    // would make many apps and development servers try again without end.
    await context.routeWebSocket(/.*/, (socket) => {
      if (isDevelopmentSocket(socket.url(), this.#appOrigin)) return void socket.connectToServer();
      this.sockets.add(new URL(socket.url()).host + new URL(socket.url()).pathname);
    });
    await context.route(/.*/, (route) => this.#onRoute(route));
    context.on("request", (request) => {
      const counts = /^https?:/.test(request.url()) && !/^(eventsource|websocket|media)$/.test(request.resourceType());
      if (counts && this.rhythm.started(Date.now(), `${request.method()} ${shapeOfUrl(request.url())}`)) this.#waiting.add(request);
    });
    const done = (request: Request): void => {
      if (this.#waiting.delete(request)) this.rhythm.finished(Date.now());
    };
    context.on("requestfailed", done);
    context.on("requestfinished", (request) => {
      const capture = this.#capture(request).catch(() => {}).finally(() => {
        done(request);
        this.#captures.delete(capture);
      });
      this.#captures.add(capture);
    });
  }

  /**
   * The guard on the browser's own network layer. Playwright's routes don't see the later steps of a redirect,
   * or beacons sent while a page closes, and both can reach something like /logout.
   */
  async guardPage(page: Page): Promise<void> {
    const attach = async (target: Page | Frame): Promise<void> => {
      let session: CDPSession;
      try {
        session = await page.context().newCDPSession(target);
      } catch {
        return; // frames that share their parent's session are already covered
      }
      session.on("Fetch.requestPaused", (event) => {
        const { method, url, headers, postDataEntries, hasPostData } = event.request;
        const body = postDataEntries?.length ? Buffer.concat(postDataEntries.map(({ bytes }) => Buffer.from(bytes ?? "", "base64"))) : null;
        const allowed = this.#check({ method, url, headers: lowerCase(headers), body }, hasPostData === true && !body);
        const answer = allowed ? session.send("Fetch.continueRequest", { requestId: event.requestId }) : session.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "BlockedByClient" });
        answer.catch(() => {}); // the page went away
      });
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }).catch(() => {});
    };
    await attach(page);
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) void attach(frame);
    });
  }

  /** Decides about one request, and remembers it when it is stopped. */
  #check(request: HttpRequest, bodyUnknown = false): boolean {
    if (!/^https?:/.test(request.url)) return true;
    const decision = decide(request, this.#guard);
    if (decision.allow && !(bodyUnknown && request.method === "POST")) return true;
    this.stopped.push({ request: { ...request, headers: keepNeeded(request.headers) }, reason: decision.allow ? "its body couldn't be checked" : decision.reason, page: this.page });
    this.#remember(request);
    return false;
  }

  async #onRoute(route: Route): Promise<void> {
    const request = route.request();
    const described = { method: request.method(), url: request.url(), headers: lowerCase(request.headers()), body: request.postDataBuffer() };
    if (!this.#check(described)) return route.abort("blockedbyclient").catch(() => {});
    const sameSite = new URL(request.url()).origin === this.#appOrigin;
    if ((sameSite || /^(xhr|fetch)$/.test(request.resourceType())) && !STATIC.has(request.resourceType())) await this.#limiter.take();
    return route.continue().catch(() => {});
  }

  async #capture(request: Request): Promise<void> {
    if (!/^https?:/.test(request.url())) return;
    const page = this.page;
    const [response, headers] = [await request.response(), lowerCase(await request.allHeaders())];
    if (!response) return;
    const described: HttpRequest = { method: request.method(), url: request.url(), headers: keepNeeded(headers), body: request.postDataBuffer() };
    this.#remember(described);
    const url = new URL(request.url());
    if (url.origin !== this.#appOrigin && /^(xhr|fetch)$/.test(request.resourceType())) this.dataHosts.set(url.host, (this.dataHosts.get(url.host) ?? 0) + 1);

    const status = response.status();
    const answerHeaders = lowerCase(await response.allHeaders());
    const tooLong = Number(answerHeaders["content-length"] ?? 0) > MAX_BODY;
    const noBody = tooLong || (status >= 300 && status < 400) || request.method() === "HEAD" || request.method() === "OPTIONS";
    const body = noBody ? Buffer.alloc(0) : await response.body().catch(() => Buffer.alloc(0));
    this.add({ request: described, response: { status, headers: answerHeaders, body: body.subarray(0, MAX_BODY), ...(tooLong || body.length > MAX_BODY ? { truncated: true } : {}) }, page, resourceType: request.resourceType() });
  }

  add(exchange: Exchange): void {
    this.exchanges.push(exchange);
  }

  #remember({ url, headers }: HttpRequest): void {
    const { host } = new URL(url);
    const known = this.sentHeaders.get(host) ?? new Map<string, string[]>();
    for (const [name, value] of Object.entries(headers)) {
      if (name === "cookie") continue;
      known.set(name, [...(known.get(name) ?? []).filter((other) => other !== value), value].slice(-20));
    }
    this.sentHeaders.set(host, known);
  }

  /**
   * Waits until the page is finished. A development server can need many seconds for the first answer of a route, so
   * slow requests are waited for. One that never ends is remembered and not waited for again.
   */
  async settle(longest = this.patience): Promise<void> {
    const start = Date.now();
    const kind = (request: Request): string => shapeOfUrl(request.url());
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      const now = Date.now();
      const busy = [...this.#waiting].filter((request) => !this.#endless.has(kind(request)));
      if (busy.length === 0 && this.rhythm.isQuiet(now)) break;
      if (now - start < longest) continue;
      for (const request of busy) this.#endless.add(kind(request));
      break;
    }
    await Promise.race([Promise.allSettled([...this.#captures]), new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
}

function lowerCase(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

function keepNeeded(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !NOT_NEEDED.test(name)));
}
