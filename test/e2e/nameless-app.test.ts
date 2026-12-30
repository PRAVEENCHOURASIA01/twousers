import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "../../src/browser.js";
import { checkConfig } from "../../src/config.js";
import { InvalidRun } from "../../src/replay/who.js";
import { run } from "../../src/run.js";
import type { Session } from "../../src/session.js";
import { summary } from "../helpers/run.js";

let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser({})));
afterAll(() => browser?.close());

const PEOPLE = { "session-of-a": { id: "acc-77", email: "ananya@test.local", note: 1 }, "session-of-b": { id: "acc-88", email: "bilal@test.local", note: 2 } };
const NOTES: Record<string, string> = { "1": "the spare key is under the blue pot", "2": "my interview at Meridian is on Friday" };

/** An app that never shows anybody's email or id, except at one address no page links to. */
async function withApp(use: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((request, response) => {
    const person = PEOPLE[/sid=([\w-]+)/.exec(request.headers.cookie ?? "")?.[1] as keyof typeof PEOPLE];
    const json = (value: object) => response.setHeader("content-type", "application/json").end(JSON.stringify(value));
    if (!person) return void response.writeHead(401, { "content-type": "text/html" }).end("Sign in");
    if (request.url === "/whoami") return void json({ email: person.email });
    if (request.url === "/account-number") return void json({ accountId: person.id });
    if (request.url!.startsWith("/api/notes/")) return void json({ text: NOTES[request.url!.split("/").pop()!] });
    response.setHeader("content-type", "text/html").end(`<h1>Your note</h1><script>fetch("/api/notes/${person.note}")</script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const session = (value: string): Session => ({ storageState: { cookies: [{ name: "sid", value, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }, sessionStorage: {} });
const test = (app: string, config: object, ids: { a?: string; b?: string } = {}, second = "session-of-b") =>
  run({
    config: checkConfig({ app, limits: { requestsPerSecond: 200 }, users: { a: { email: PEOPLE["session-of-a"].email, secret: NOTES["1"], id: ids.a }, b: { email: PEOPLE["session-of-b"].email, secret: NOTES["2"], id: ids.b } }, ...config }),
    sessions: { a: session("session-of-a"), b: session(second) },
    browsers: { a: browser, b: browser, n: browser },
    testWrites: false,
  });

describe.concurrent("an app that never shows who is signed in", () => {
  it("is invalid at first, and the message asks for a whoami address", async () => {
    await withApp(async (url) => {
      const error = await test(url, {}).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InvalidRun);
      expect((error as InvalidRun).next).toContain('add a "whoami" address');
    });
  });
  it("works with a whoami address that returns an email", async () => {
    await withApp(async (url) => expect(summary(await test(url, { whoami: "/whoami" })).leaks).toEqual(["GET /api/notes/:id"]));
  });
  it("works with a whoami address that returns an id, when the ids are set by hand", async () => {
    await withApp(async (url) => expect(summary(await test(url, { whoami: "/account-number" }, { a: "acc-77", b: "acc-88" })).leaks).toEqual(["GET /api/notes/:id"]));
  });
  it("refuses a whoami address on a host that wasn't approved", async () => {
    await withApp(async (url) => expect(await test(url, { whoami: "https://example.com/me" }).catch((reason: unknown) => reason)).toMatchObject({ name: "SetupError", message: expect.stringContaining("example.com") }));
  });
  it("is still invalid when both sessions belong to the same person", async () => {
    await withApp(async (url) => expect(await test(url, { whoami: "/whoami" }, {}, "session-of-a").catch((reason: unknown) => reason)).toBeInstanceOf(InvalidRun));
  });
});
