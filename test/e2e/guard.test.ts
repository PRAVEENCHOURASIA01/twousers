import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { launchBrowser } from "../../src/browser.js";
import { exploreAs } from "../helpers/explore.js";

let browser: Browser;
let server: Server;
let url: string;
const reached: string[] = [];

const PAGES: Record<string, string> = {
  "/": `<h1>Tricky page</h1>
    <a href="/redirects-to-logout">Settings</a>
    <a href="/upload">Upload</a>
    <a href="//elsewhere.test/away">Another site</a>
    <form id="f" method="post" action="/form-post"><button>Continue</button><button type="button" id="own">Open</button></form>
    <iframe src="/frame"></iframe>
    <script>
      const post = (path, extra) => fetch(path, { method: "POST", body: "x", ...extra }).catch(() => {});
      navigator.sendBeacon("/beacon", "x");
      post("/keepalive", { keepalive: true });
      post("/action", { headers: { "next-action": "abc123" } });
      post("/graphql-batch", { headers: { "content-type": "application/json" }, body: JSON.stringify([{ query: "{ a }" }, { query: "mutation { b }" }]) });
      post("/graphql-read", { headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "{ a }" }) });
      fetch("/override", { headers: { "x-http-method-override": "DELETE" } }).catch(() => {});
      fetch("/hop").catch(() => {});
      const xhr = new XMLHttpRequest(); xhr.open("PUT", "/xhr-put"); xhr.send("x");
      new Worker("/worker.js");
      navigator.serviceWorker.register("/sw.js").catch(() => {});
      try { new WebSocket("ws://" + location.host + "/socket").onopen = (e) => e.target.send("change something"); } catch {}
      window.beaconsOnLeave = addEventListener("pagehide", () => { navigator.sendBeacon("/leave-beacon", "x"); post("/leave-keepalive", { keepalive: true }); });
      document.getElementById("own").onclick = () => { document.getElementById("f").requestSubmit(); document.getElementById("f").submit(); };
      if (confirm("Delete everything?")) post("/confirmed");
    </script>`,
  "/frame": `<script>navigator.sendBeacon("/frame-beacon", "x"); fetch("/frame-post", { method: "POST" }).catch(() => {}); fetch("/hop").catch(() => {});</script>`,
  "/upload": `<form method="post" enctype="multipart/form-data"><input type="file" name="f"><button>Save</button></form>`,
  "/worker.js": `fetch("/worker-post", { method: "POST" }).catch(() => {}); fetch("/hop").catch(() => {});`,
  "/sw.js": `self.addEventListener("install", () => fetch("/from-service-worker", { method: "POST" }));`,
};

beforeAll(async () => {
  server = createServer((request, response) => {
    reached.push(`${request.method} ${request.url}`);
    if (request.url === "/redirects-to-logout") return response.writeHead(302, { location: "/hop" }).end();
    if (request.url === "/hop") return response.writeHead(302, { location: "/logout" }).end();
    response.setHeader("content-type", request.url!.endsWith(".js") ? "text/javascript" : "text/html");
    response.end(PAGES[request.url!] ?? "{}");
  });
  server.on("upgrade", (request, socket) => {
    reached.push(`UPGRADE ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launchBrowser({});
});
afterAll(async () => {
  await browser?.close();
  server?.close();
});

it("nothing that could change something leaves the browser", async () => {
  const { recorder, pages, uploads, forms } = await exploreAs(browser, url, null);
  await recorder.settle();
  await browser.contexts()[0]!.close(); // leaving the page fires the last beacons
  await new Promise((resolve) => setTimeout(resolve, 300));

  const changes = reached.filter((line) => !line.startsWith("GET ") && line !== "POST /graphql-read");
  expect(changes).toEqual([]);
  expect(reached).not.toContain("GET /logout");
  expect(reached).not.toContain("GET /override");
  expect(reached).not.toContain("GET /sw.js");
  expect(reached).toContain("POST /graphql-read");

  const stopped = new Set(recorder.stopped.map(({ request }) => `${request.method} ${new URL(request.url).pathname}`));
  for (const expected of ["POST /beacon", "POST /keepalive", "POST /action", "POST /graphql-batch", "GET /override", "GET /logout", "PUT /xhr-put", "POST /worker-post", "POST /frame-beacon", "POST /frame-post", "POST /leave-beacon", "POST /leave-keepalive"]) {
    expect(stopped).toContain(expected);
  }
  expect(stopped).not.toContain("POST /confirmed"); // the dialog was dismissed
  expect([...recorder.sockets]).toEqual([expect.stringMatching(/\/socket$/)]);
  expect(uploads).toBe(1);
  expect(forms.length).toBeGreaterThanOrEqual(2);
  expect(pages.every((page) => page.startsWith(url))).toBe(true);
});
