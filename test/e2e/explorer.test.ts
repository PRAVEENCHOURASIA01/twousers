import type { Browser } from "playwright-core";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLeakyNotes, type PracticeApp } from "../../practice/leaky-notes/server.mjs";
import { launchBrowser } from "../../src/browser.js";
import { shapeOfRequest } from "../../src/shape.js";
import { exploreAs, signIn } from "../helpers/explore.js";
import { ananya } from "../helpers/people.js";

let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser({})));
afterAll(() => browser?.close());

describe.concurrent("exploring Leaky Notes", () => {
  /** Every test has its own app, so they can run at the same time. */
  const withApp = async (use: (app: PracticeApp) => Promise<void>): Promise<void> => {
    const app = await startLeakyNotes();
    try {
      await use(app);
    } finally {
      await app.close();
    }
  };

  it("finds every page and route as Ananya, and changes nothing", () => withApp(async (app) => {
    const session = await signIn(browser, app.url, ananya);
    app.log.length = 0;
    const found = await exploreAs(browser, app.url, session);
    await found.page.context().close();

    const shapes = new Set(found.recorder.exchanges.map(({ request }) => shapeOfRequest(request)));
    for (const shape of [
      "GET /api/notes/:id", "GET /api/orders?userId=:id", "GET /api/invoices/:id", "GET /api/me", "POST /graphql history", "GET /notes/:id/print",
      "GET /api/profile", "GET /api/private-notes/:id", "GET /api/tasks/:id", "GET /api/drafts/:id", "GET /api/search?q=:text", "GET /api/team", "GET /u/ananya", "GET /api/stats", "GET /api/templates/:id", "GET /api/notes/:id/title",
    ]) expect(shapes).toContain(shape);
    expect(found.downloads.map(({ url }) => new URL(url).pathname)).toEqual(["/files/house-plan-8842.bin"]);

    // Every "Save title" was tried and stopped, for both notes and the task.
    const patches = found.recorder.stopped.filter(({ request }) => request.method === "PATCH").map(({ request }) => [new URL(request.url).pathname, request.body?.toString()]);
    // Breadth first: the task page is one step from home, the notes are two.
    expect(patches).toEqual([
      ["/api/tasks/401/title", '{"title":"Renew library card"}'],
      ["/api/notes/101/title", '{"title":"House sitting"}'],
      ["/api/notes/102/title", '{"title":"Gift ideas"}'],
    ]);

    // Nothing but reads reached the app, and nothing that signs out or deletes was even tried.
    expect(app.log.filter(({ method, body }) => method !== "GET" && !String(body["query"]).startsWith("query"))).toEqual([]);
    expect(app.log.filter(({ url }) => /logout|delete/.test(url))).toEqual([]);
    expect(found.recorder.stopped.filter(({ request }) => /logout|account\/delete/.test(request.url) || request.method === "DELETE")).toEqual([]);
    expect(new Set(found.skipped.map(({ text }) => text))).toEqual(new Set(["Log out", "Delete note", "Delete account"]));
    expect(found.limits).toEqual([]);
  }));

  it("explores signed out, and only reaches public pages", () => withApp(async (app) => {
    const found = await exploreAs(browser, app.url, null);
    await found.page.context().close();
    expect(found.pages.map((page) => new URL(page).pathname).sort()).toEqual(["/", "/login", "/u/ananya", "/u/bilal"]);
  }));

  it("stops at the page limit and the time limit, and says so", () => withApp(async (app) => {
    const session = await signIn(browser, app.url, ananya);
    const few = await exploreAs(browser, app.url, session, { maxPages: 3 });
    await few.page.context().close();
    expect(few.pages).toHaveLength(3);
    expect(few.limits[0]).toBe("the page limit");
    const none = await exploreAs(browser, app.url, session, { deadline: Date.now() - 1 });
    await none.page.context().close();
    expect(none.limits[0]).toBe("the time limit");
  }));
});

describe.concurrent("exploring other kinds of apps", () => {
it("clicks nothing on another site it was sent to, such as a shared sign-in page", async () => {
  const start = async (answer: (path: string) => { status?: number; location?: string; html?: string }) => {
    const reached: string[] = [];
    const server = createServer((request, response) => {
      reached.push(request.url!);
      const { status = 200, location, html = "" } = answer(request.url!);
      response.writeHead(status, { "content-type": "text/html", ...(location ? { location } : {}) }).end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { reached, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
  };
  const other = await start(() => ({ html: `<button onclick="fetch('/clicked')">Continue</button><a href="/more">More</a>` }));
  const app = await start((path) => (path === "/account" ? { status: 302, location: `${other.url}/sign-in` } : { html: '<a href="/account">Account</a><a href="/help">Help</a>' }));
  const found = await exploreAs(browser, app.url, null);
  await found.page.context().close();
  [app, other].forEach(({ close }) => close());
  expect(app.reached).toContain("/help"); // it went on with the app afterwards
  expect(other.reached.filter((path) => !path.includes("favicon"))).toEqual(["/sign-in"]);
});

it("waits for slow first answers, but only once for an address that never ends", async () => {
  const server = createServer((request, response) => {
    const slow = (seconds: number) => setTimeout(() => response.setHeader("content-type", "application/json").end('{"found":"late answer"}'), seconds * 1000);
    if (request.url === "/api/slow") return void slow(1.5); // a development server compiling a route
    if (request.url!.startsWith("/api/stream/")) return void response.writeHead(200, { "content-type": "application/json" }).write("{"); // never ends
    response.setHeader("content-type", "text/html").end(`<a href="/one">One</a><a href="/two">Two</a><script>fetch("/api/stream/" + Math.floor(Math.random() * 1e9)); ${request.url === "/one" ? 'fetch("/api/slow")' : ""}</script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const start = Date.now();
  const found = await exploreAs(browser, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, null, { patience: 3000 });
  const seconds = (Date.now() - start) / 1000;
  await found.page.context().close();
  server.close();
  server.closeAllConnections();
  expect(found.pages).toHaveLength(3);
  expect(found.recorder.exchanges.some(({ response }) => response.body.toString().includes("late answer"))).toBe(true);
  expect(seconds).toBeLessThan(8); // 3 for the first endless address, 1.5 for the slow one, and hardly anything after that
});

it("waits for an app that needs a moment before it starts, on every page", async () => {
  // Like an app whose sign-in library first reads its session, and only then asks for data and shows the menu.
  const server = createServer((request, response) => {
    if (request.url!.startsWith("/api/")) return void response.setHeader("content-type", "application/json").end("{}");
    response.setHeader("content-type", "text/html").end(`<div id="app">Loading</div><script>setTimeout(async () => {
      await fetch("/api" + location.pathname);
      document.getElementById("app").innerHTML = [1, 2, 3, 4, 5, 6].map((n) => '<a href="/page' + "abcdefg"[n] + '">' + n + "</a>").join(" ");
    }, 700);</script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const found = await exploreAs(browser, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, null);
  await found.page.context().close();
  server.close();
  const data = found.recorder.exchanges.map(({ request }) => new URL(request.url).pathname).filter((path) => path.startsWith("/api/"));
  expect(data).toEqual(["/api/", "/api/pageb", "/api/pagec", "/api/paged", "/api/pagee", "/api/pagef", "/api/pageg"]);
});

it("handles a single-page app: tabs, menus, routes after #, buttons that change the address, endless lists", async () => {
  const html = `<!doctype html><title>SPA</title><div id="app"></div><script>
    const get = (path) => fetch("/api/" + path);
    const views = {
      "": () => '<h1>Home</h1><button id="menu" aria-expanded="false">Menu</button><div id="m" hidden><button id="go">Reports</button><button id="out">Log out</button></div><a href="#/items/1">Item 1</a> <a href="#/items/2">Item 2</a> <a href="#/items/3">Item 3</a> <a href="#/items/4">Item 4</a> <a href="#/items/5">Item 5</a> <button id="more">Load more</button><details><summary>About</summary><button id="deep">Deep</button></details><div style="cursor:pointer" id="card">Card</div>',
      items: (id) => { get("items/" + id); return '<h1>Item ' + id + '</h1><button role="tab" id="t1">One</button><button role="tab" id="t2">Two</button>'; },
      reports: () => { get("reports"); return "<h1>Reports</h1>"; },
    };
    let more = 0;
    function render() {
      const [, name = "", id] = location.hash.split("/");
      app.innerHTML = location.pathname === "/reports" ? views.reports() : (views[name] ?? views[""])(id);
      const on = (id, run) => document.getElementById(id)?.addEventListener("click", run);
      on("menu", () => { m.hidden = false; });
      on("go", () => { history.pushState({}, "", "/reports"); render(); });
      on("out", () => fetch("/logout", { method: "POST" }));
      on("more", () => get("list?page=" + ++more));
      on("deep", () => get("deep"));
      on("card", () => get("card"));
      on("t1", () => { get("tab-one"); }); on("t2", () => { get("tab-two"); });
    }
    addEventListener("hashchange", render); render();
  </script>`;
  const reached: string[] = [];
  const server = createServer((request, response) => {
    reached.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", request.url!.startsWith("/api/") ? "application/json" : "text/html").end(request.url!.startsWith("/api/") ? "{}" : html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const found = await exploreAs(browser, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, null);
  await found.page.context().close();
  server.close();

  for (const path of ["reports", "deep", "card", "tab-one", "tab-two", "items/1", "items/2", "items/3"]) expect(reached).toContain(`GET /api/${path}`);
  expect(reached).not.toContain("GET /api/items/4"); // three of a kind are enough
  expect(reached.filter((line) => line.includes("list?page="))).toHaveLength(3); // "Load more" is pressed three times, then left alone
  expect(reached.filter((line) => line.startsWith("POST"))).toEqual([]);
  expect(found.views).toBeGreaterThan(0);
  expect(found.pages.some((page) => page.endsWith("/reports"))).toBe(true);
});
});
