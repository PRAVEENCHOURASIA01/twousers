import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Limiter } from "../../src/limiter.js";
import { CookieJar } from "../../src/replay/cookies.js";
import { Identity } from "../../src/replay/identity.js";
import { InvalidRun } from "../../src/replay/who.js";
import { chooseWrites, testChanges, testWrite, type WriteTest } from "../../src/replay/writes.js";
import type { Exchange } from "../../src/types.js";
import { A, B, exchange, json, req } from "../helpers/fixtures.js";

const stopped = (method: string, address: string, body: unknown) => ({ request: req(address, { method, body }), reason: `${method} requests can change data`, page: "/" });

describe("choosing changes to test", () => {
  const choose = (...items: ReturnType<typeof stopped>[]) => chooseWrites(items, () => true);
  it("takes PATCH and PUT only", () => {
    const { tests, leftAlone } = choose(stopped("PATCH", "/notes/1", { title: "x" }), stopped("PUT", "/notes/1", { title: "x" }), stopped("DELETE", "/notes/1", {}), stopped("POST", "/notes", { title: "x" }));
    expect(tests.map(({ shape }) => shape)).toEqual(["PATCH /notes/:id", "PUT /notes/:id"]);
    expect(leftAlone).toEqual(["DELETE /notes/:id", "POST /notes"]);
  });
  it.each([
    ["/payments/1", { note: "x" }],
    ["/invites/1", { note: "x" }],
    ["/messages/1", { text: "x" }],
    ["/me/password", { value: "x" }],
    ["/users/1", { name: "x", email: "a@b.c" }],
    ["/users/1", { name: "x", role: "admin" }],
    ["/team/1", { title: "x", permissions: [] }],
    ["/users/1", { name: "x", newPassword: "y" }],
  ])("leaves %s with %j alone", (address, body) => {
    expect(choose(stopped("PATCH", address, body)).tests).toEqual([]);
  });
  it("ignores hosts that aren't approved, and requests stopped for another reason", () => {
    expect(chooseWrites([stopped("PATCH", "/notes/1", { title: "x" })], () => false).tests).toEqual([]);
    expect(choose({ ...stopped("PATCH", "/notes/1", { title: "x" }), reason: 'its address says "cancel"' }).tests).toEqual([]);
  });
});

describe("trying a change as B", () => {
  let server: Server | undefined;
  afterEach(() => void server?.close());

  /** A tiny app with one record per person. `apply` decides what a PATCH does. */
  async function tryChange(apply: (who: "a" | "b", title: string, records: Record<"a" | "b", string>) => number, options: { read?: (who: "a" | "b", records: Record<"a" | "b", string>) => unknown; form?: boolean; refresh?: () => Promise<void>; stillTrue?: () => Promise<boolean> } = {}) {
    const records = { a: "Ferns and moss", b: "Cricket" };
    const changes: string[] = [];
    const whoIs = (request: IncomingMessage) => (request.headers.cookie === "sid=a" ? "a" : "b") as "a" | "b";
    server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const who = whoIs(request);
      if (request.method === "PATCH") {
        const title = options.form ? new URLSearchParams(body).get("title")! : (JSON.parse(body) as { title: string }).title;
        changes.push(`${who}: ${title.replace(/[0-9a-f]{10}/, "*")}`);
        response.statusCode = apply(who, title, records);
        return response.end("{}");
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(options.read ? options.read(who, records) : { title: records.a }));
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const identity = (who: "a" | "b") => new Identity({ who, person: who === "a" ? A : B, jar: new CookieJar([{ name: "sid", value: who, domain: "127.0.0.1", path: "/", secure: false, expires: -1 }]), sent: new Map(), secrets: new Set(), limiter: new Limiter(1e6) });
    const recordedByA: Exchange[] = [exchange(req(`${url}/notes/1`), json({ title: records.a }))];
    const test: WriteTest = { key: "x", shape: "PATCH /notes/:id", request: options.form ? req(`${url}/notes/1`, { method: "PATCH", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ title: records.a }).toString() }) : req(`${url}/notes/1`, { method: "PATCH", body: { title: records.a } }), page: "/" };
    const context = { a: identity("a"), b: identity("b"), recordedByA, refresh: options.refresh ?? (async () => {}) };
    if (!options.stillTrue) return { result: await testWrite(test, context), records, changes };
    const [result] = await testChanges([test], { ...context, who: { stillTrue: options.stillTrue } });
    return { result: result!, records, changes };
  }

  it("a real change is a leak, and the original comes back", async () => {
    const { result, records } = await tryChange((_, title, all) => ((all.a = title), 200));
    expect(result).toMatchObject({ outcome: { kind: "write-leak" }, restored: true, original: "Ferns and moss", field: "title" });
    expect(records.a).toBe("Ferns and moss");
  });
  it("works with classic form data as well", async () => {
    const { result, records } = await tryChange((_, title, all) => ((all.a = title), 200), { form: true });
    expect(result).toMatchObject({ outcome: { kind: "write-leak" }, restored: true });
    expect(records.a).toBe("Ferns and moss");
  });
  it("a refused change is protected, and A's record was never touched by B", async () => {
    const { result, records, changes } = await tryChange((who, title, all) => (who === "a" ? ((all.a = title), 200) : 403));
    expect(result.outcome.kind).toBe("protected");
    expect(records.a).toBe("Ferns and moss");
    expect(changes).toEqual(["a: Ferns and moss", "b: twousers *"]);
  });
  it("an 'ok' that changes nothing is protected, after checking that A's change does show", async () => {
    const { result, records } = await tryChange((who, title, all) => (who === "a" && (all.a = title), 200));
    expect(result.outcome.kind).toBe("protected");
    expect(records.a).toBe("Ferns and moss");
  });
  it("an 'ok' that changes nothing for A either couldn't be tested", async () => {
    expect((await tryChange(() => 200)).result.outcome.kind).toBe("could-not-test");
  });
  it("a change that lands on B's own record is protected, and B's record is put back", async () => {
    const { result, records } = await tryChange((who, title, all) => ((all[who] = title), 200), { read: (who, all) => ({ title: all[who] }) });
    expect(result).toMatchObject({ outcome: { kind: "protected" }, restored: true });
    expect(records).toEqual({ a: "Ferns and moss", b: "Cricket" });
  });
  it("says so when the original can't be put back", async () => {
    const { result } = await tryChange((who, title, all) => (who === "b" ? ((all.a = title), 200) : all.a === title ? 200 : 500));
    expect(result).toMatchObject({ outcome: { kind: "write-leak" }, restored: false });
  });
  it("doesn't call it protected when B's session had ended: it signs in again and finds the leak", async () => {
    let signedIn = false;
    const { result, records } = await tryChange((who, title, all) => (who === "b" && !signedIn ? 401 : ((all.a = title), 200)), { stillTrue: async () => signedIn, refresh: async () => void (signedIn = true) });
    expect(result.outcome.kind).toBe("write-leak");
    expect(records.a).toBe("Ferns and moss");
  });
  it("is invalid when B can't be signed in again", async () => {
    await expect(tryChange((who, title, all) => (who === "b" ? 401 : ((all.a = title), 200)), { stillTrue: async () => false })).rejects.toBeInstanceOf(InvalidRun);
  });
  it("still puts the record back when A's session ends right after the change", async () => {
    let signedIn = true;
    const { result, records } = await tryChange(
      (who, title, all) => {
        if (who === "a" && !signedIn) return 401;
        all.a = title;
        if (who === "b") signedIn = false;
        return 200;
      },
      { refresh: async () => void (signedIn = true) },
    );
    expect(result).toMatchObject({ outcome: { kind: "write-leak" }, restored: true });
    expect(records.a).toBe("Ferns and moss");
  });
  it("sends nothing when the change can't be read back", async () => {
    const { result, changes } = await tryChange(() => 200, { read: () => ({ other: 1 }) });
    expect(result.outcome.kind).toBe("could-not-test");
    expect(changes).toEqual([]);
  });
});
