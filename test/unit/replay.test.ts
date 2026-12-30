import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Limiter } from "../../src/limiter.js";
import { CookieJar } from "../../src/replay/cookies.js";
import { Identity } from "../../src/replay/identity.js";
import { chooseReads } from "../../src/replay/reads.js";
import { secretsInSession } from "../../src/secrets.js";
import type { Who } from "../../src/types.js";
import { A, B, exchange, html, json, req, status } from "../helpers/fixtures.js";

const HOST = "127.0.0.1:4000";

function identity(who: Who, headers: Record<string, string[]> = {}, options: { secrets?: string[]; cookies?: Record<string, string> } = {}): Identity {
  const jar = new CookieJar(Object.entries(options.cookies ?? {}).map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/", secure: false, expires: -1 })));
  return new Identity({ who, person: who === "a" ? A : who === "b" ? B : null, jar, sent: new Map([[HOST, new Map(Object.entries(headers))]]), secrets: new Set(options.secrets ?? []), limiter: new Limiter(1e6) });
}

describe("sending A's request as B", () => {
  const a = identity("a", { authorization: ["Bearer token-of-a"], apikey: ["public-key"], "x-csrf-token": ["csrf-a"] });
  const b = identity("b", { authorization: ["Bearer old-b", "Bearer token-of-b"], apikey: ["public-key"], "x-csrf-token": ["csrf-b"] });
  const n = identity("n", { apikey: ["public-key"] });
  const request = req("/api/notes/1?x=1", { headers: { authorization: "Bearer token-of-a", apikey: "public-key", "x-csrf-token": "csrf-a", accept: "application/json", "x-tenant": "7", "if-none-match": '"1"', "if-modified-since": "yesterday", cookie: "sid=a" } });

  it("uses B's newest token, keeps shared keys, and changes nothing else", () => {
    const { request: sent, problem } = b.prepare(request, a, [a, b]);
    expect(problem).toBeUndefined();
    expect(sent.headers).toEqual({ authorization: "Bearer token-of-b", apikey: "public-key", "x-csrf-token": "csrf-b", accept: "application/json", "x-tenant": "7" });
    expect([sent.method, sent.url, sent.body]).toEqual([request.method, request.url, request.body]);
  });
  it("uses A's newest token when repeating as A", () => {
    const renewed = identity("a", { authorization: ["Bearer token-of-a", "Bearer newer-a"], apikey: ["public-key"], "x-csrf-token": ["csrf-a"] });
    expect(renewed.prepare(request, renewed, [renewed, b]).request.headers["authorization"]).toBe("Bearer newer-a");
  });
  it("signed out keeps only the shared key", () => {
    const { headers } = n.prepare(request, a, [a, b]).request;
    expect(headers["authorization"]).toBeUndefined();
    expect(headers["x-csrf-token"]).toBeUndefined();
    expect(headers["apikey"]).toBe("public-key");
  });
  it("prefers B's own token over the public one B sent before signing in", () => {
    const anon = "Bearer public-anon";
    const [first, second] = [identity("a", { authorization: [anon, "Bearer token-of-a"] }), identity("b", { authorization: ["Bearer token-of-b", anon] })];
    expect(second.prepare(req("/x", { headers: { authorization: "Bearer token-of-a" } }), first, [first, second]).request.headers["authorization"]).toBe("Bearer token-of-b");
  });
  it("doesn't send the request when B's own value is unknown", () => {
    const { request: sent, problem } = identity("b").prepare(request, a, [a, identity("b")]);
    expect(problem).toMatch(/never saw user B's own/);
    expect(JSON.stringify(sent.headers)).not.toContain("token-of-a");
  });
  it("takes a header that repeats a cookie from B's cookie", () => {
    const [first, second] = [identity("a", { "x-xsrf-token": ["aaa=="] }, { cookies: { "XSRF-TOKEN": "aaa%3D%3D" } }), identity("b", {}, { cookies: { "XSRF-TOKEN": "bbb" } })];
    expect(second.prepare(req("/x", { headers: { "x-xsrf-token": "aaa==" } }), first, [first, second]).request.headers["x-xsrf-token"]).toBe("bbb");
  });
  it("refuses a request that carries A's session token in its address or body", () => {
    const secret = "a-session-token-1234567890";
    const holder = identity("a", {}, { secrets: [secret] });
    expect(b.prepare(req(`/x?access_token=${secret}`), holder, [holder, b]).problem).toMatch(/session token/);
    expect(b.prepare(req("/x", { method: "POST", body: { token: secret } }), holder, [holder, b]).problem).toMatch(/session token/);
  });
  it("never sends any of A's secrets as B, whatever the headers are called", () => {
    const names = fc.constantFrom("authorization", "x-auth-token", "x-session-id", "x-api-key", "x-custom", "token", "x-csrf-token");
    fc.assert(
      fc.property(fc.dictionary(names, fc.stringMatching(/^A-[a-z0-9]{12,20}$/)), fc.dictionary(names, fc.stringMatching(/^B-[a-z0-9]{12,20}$/)), (forA, forB) => {
        const lists = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]]));
        const [first, second] = [identity("a", lists(forA), { secrets: Object.values(forA) }), identity("b", lists(forB))];
        const { headers } = second.prepare(req("/x", { headers: forA }), first, [first, second]).request;
        for (const value of Object.values(headers)) expect(value).not.toMatch(/^A-/);
      }),
    );
  });
});

describe("cookies", () => {
  it("follow domain, path, secure and expiry rules", () => {
    const jar = new CookieJar();
    jar.store("http://app.test/account/login", ["sid=1; Path=/", "deep=2; Path=/account", "wide=3; Domain=app.test; Path=/", "locked=4; Path=/; Secure", "gone=5; Path=/; Max-Age=0", "other=6; Domain=evil.com"]);
    expect(jar.header("http://app.test/account/x")).toBe("deep=2; sid=1; wide=3");
    expect(jar.header("http://app.test/accounts")).toBe("sid=1; wide=3");
    expect(jar.header("http://api.app.test/")).toBe("wide=3");
    expect(jar.header("http://evil-app.test/")).toBe("");
    expect(jar.header("https://app.test/")).toBe("sid=1; wide=3; locked=4");
  });
  it("keep a rotated session and drop a removed one", () => {
    const jar = new CookieJar([{ name: "sid", value: "old", domain: "localhost", path: "/", secure: false, expires: -1 }]);
    jar.store("http://localhost:3000/x", ["sid=new; Path=/"]);
    expect(jar.header("http://localhost:3000/")).toBe("sid=new");
    jar.store("http://localhost:3000/x", ["sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]);
    expect(jar.header("http://localhost:3000/")).toBe("");
  });
});

describe("choosing what to repeat", () => {
  const a = identity("a");
  const choose = (...items: ReturnType<typeof exchange>[]) => chooseReads(a, items, (host) => host === HOST).tests.map(({ request }) => new URL(request.url).pathname);
  it("skips errors, other hosts, static files and session refreshes", () => {
    const css = { status: 200, headers: { "content-type": "text/css" }, body: Buffer.from("a{}") };
    const script = (text: string) => ({ status: 200, headers: { "content-type": "text/javascript" }, body: Buffer.from(text) });
    expect(
      choose(
        exchange(req("/ok"), json({})),
        exchange(req("/gone"), status(404)),
        exchange(req("/moved"), status(302)),
        exchange(req("http://cdn.example.com/data"), json({})),
        exchange(req("/a.css"), css),
        exchange(req("/a.js"), script("1")),
        exchange(req("/user-data.js"), script(`window.me = { "email": "${A.email}" }`)),
        exchange(req("/auth/refresh", { method: "POST", body: {} }), json({})),
        exchange(req("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: {} }), json({})),
        exchange(req("/graphql", { method: "POST", body: { query: "{ a }" } }), json({})),
        exchange(req("/api/filter", { method: "POST", body: { tag: "refreshing drinks" } }), json({})), // listed in readOnlyPosts, or it would have been stopped
      ),
    ).toEqual(["/ok", "/user-data.js", "/api/filter", "/graphql"]);
  });
  it("repeats the full page, not the preview Next.js loads ahead of time, in any order", () => {
    const preview = exchange(req("/notes/1?_rsc=1a2b", { headers: { rsc: "1", "next-router-prefetch": "1" } }), { status: 200, headers: { "content-type": "text/x-component" }, body: Buffer.from('0:["$","p",null,{}]') });
    const page = { ...exchange(req("/notes/1"), html(`<p>${A.secret}</p>`)), resourceType: "document" };
    for (const recorded of [[preview, page], [page, preview]]) {
      const [test, ...others] = chooseReads(a, recorded, () => true).tests;
      expect(others).toEqual([]);
      expect(test!.request.url).toBe(page.request.url);
      expect(test!.request.headers["rsc"]).toBeUndefined();
    }
  });
  it("repeats at most three of a kind, and counts the rest", () => {
    const many = [1, 2, 3, 4, 5].map((id) => exchange(req(`/notes/${id}`), html("x")));
    expect(chooseReads(a, [...many, many[0]!], () => true)).toMatchObject({ tests: { length: 3 }, leftOut: 2 });
  });
});

describe("finding session secrets", () => {
  const jwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from('{"sub":"user-1","iat":1}').toString("base64url")}.c2lnbmF0dXJlLXRoYXQtaXMtbG9uZw`;
  it("in cookies, local storage, IndexedDB and session storage, but leaves normal app data alone", () => {
    const packed = `base64-${Buffer.from(JSON.stringify({ access_token: jwt, refresh_token: "refresh-abcdef" })).toString("base64")}`;
    const secrets = secretsInSession({
      storageState: {
        cookies: [{ name: "sb", value: packed, domain: "x", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
        origins: [{ origin: "http://x", localStorage: [{ name: "draft", value: "Water the ferns on Sunday" }, { name: "auth", value: JSON.stringify({ refreshToken: "local-refresh-1" }) }], indexedDB: [{ name: "db", stores: [{ records: [{ value: { stsTokenManager: { accessToken: "idb-access-token-1" } } }] }] }] } as never],
      },
      sessionStorage: { "http://x": { "msal.token.keys": "session-token-1" } },
    });
    for (const secret of [packed, jwt, "refresh-abcdef", "local-refresh-1", "idb-access-token-1", "session-token-1"]) expect(secrets).toContain(secret);
    expect(secrets).not.toContain("Water the ferns on Sunday");
  });
});

it("the limiter never lets more than the agreed number through", async () => {
  const limiter = new Limiter(100);
  const start = performance.now();
  await Promise.all(Array.from({ length: 21 }, () => limiter.take()));
  expect(performance.now() - start).toBeGreaterThanOrEqual(195);
});
