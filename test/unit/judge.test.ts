import { describe, expect, it } from "vitest";
import { judge } from "../../src/judge/judge.js";
import { valuesSeen } from "../../src/judge/seen.js";
import { judgeWrite } from "../../src/judge/writes.js";
import { A, B, evidence, exchange, file, html, json, req, status } from "../helpers/fixtures.js";

const verdict = (overrides: Parameters<typeof evidence>[0] = {}) => judge(evidence(overrides), A, B);
const kind = (overrides: Parameters<typeof evidence>[0] = {}) => {
  const result = verdict(overrides);
  return "kind" in result ? result.kind : `needs ${result.need}`;
};
const both = (response: ReturnType<typeof json>) => ({ a: [response, response] as [typeof response, typeof response], b: response });

describe("rule 1: a broken test proves nothing", () => {
  it.each([500, 404, 401, 302, 0])("A's own repeat answers %i", (code) => {
    expect(kind({ a: [status(code), status(code)] })).toBe("could-not-test");
  });
  it("only one of A's two repeats fails", () => {
    expect(kind({ a: [json({ userId: 1 }), status(500)] })).toBe("could-not-test");
  });
  it("A's own GraphQL request answers 200 with only errors", () => {
    const request = req("/graphql", { method: "POST", body: { query: "{ history(id: 1) { text } }" } });
    const failed = json({ data: { history: null }, errors: [{ message: "Something broke" }] });
    expect(kind({ request, a: [failed, failed], b: failed })).toBe("could-not-test");
  });
  it.each([0, 429, 502, 503, 504])("B's request answers %i, which says nothing about access", (code) => {
    expect(kind({ b: status(code) })).toBe("could-not-test");
  });
  it("B's own token was never seen", () => {
    expect(verdict({ b: status(401), problem: "No token of B's was seen for this host." })).toEqual({ kind: "could-not-test", reason: "No token of B's was seen for this host." });
  });
});

describe("rule 2: B was refused", () => {
  it.each([301, 302, 303, 307, 400, 401, 403, 404, 410, 500])("status %i", (code) => {
    expect(kind({ b: status(code) })).toBe("protected");
  });
  it("comes before public, so a refused request is never called public", () => {
    expect(kind({ b: status(403), reachedByVisitor: true })).toBe("protected");
  });
});

describe("rule 3: a visitor reached it", () => {
  it("is public even when it shows A's email", () => {
    const profile = html(`<h1>Ananya</h1><p>${A.email}</p>`);
    expect(verdict({ ...both(profile), reachedByVisitor: true })).toEqual({ kind: "public", showsSecret: false });
  });
  it("warns when a public answer holds A's secret text", () => {
    expect(verdict({ reachedByVisitor: true })).toEqual({ kind: "public", showsSecret: true });
  });
});

describe("rule 4: the address carries its own signature", () => {
  it.each([
    "https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=9f8e7d6c5b4a39281706f5e4d3c2b1a0",
    "https://storage.googleapis.com/b/a.pdf?X-Goog-Signature=9f8e7d6c5b4a39281706f5e4d3c2b1a0",
    "https://x.supabase.co/storage/v1/object/sign/files/a.pdf?token=eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJhIn0.c2ln",
    "https://account.blob.core.windows.net/c/a.pdf?se=2026&sig=abcdefghijklmnopqrstuvwxyz",
    "/signed/photo?signature=9f8e7d6c5b4a39281706f5e4d3c2b1a0",
  ])("%s", (address) => {
    expect(kind({ request: req(address) })).toBe("signed-link");
  });
  it("does not treat a short or empty value as a signature", () => {
    expect(kind({ request: req("/api/notes/101?token=1") })).toBe("leak");
  });
});

describe("rule 5: proof", () => {
  it("B never reached it, and A's secret came back: a leak", () => {
    expect(verdict()).toMatchObject({ kind: "leak", noSignIn: false, sharedCache: false, proof: [{ kind: "secret" }, { kind: "id", field: "userId" }] });
  });
  it("asks for a signed-out repeat before calling it a leak", () => {
    const { signedOut: _, ...rest } = evidence();
    expect(judge(rest, A, B)).toEqual({ need: "signed-out" });
  });
  it("the proof also comes back signed out: no sign-in needed", () => {
    expect(verdict({ signedOut: json({ userId: 1, text: A.secret }) })).toMatchObject({ kind: "leak", noSignIn: true });
  });
  it("a signed-out answer without the proof doesn't count", () => {
    expect(verdict({ signedOut: html("Sign in") })).toMatchObject({ kind: "leak", noSignIn: false });
  });
  it("needs the proof in A's answer as well", () => {
    // Something B owns that happens to name A isn't what A's request returned.
    expect(kind({ a: [json({ ok: true }), json({ ok: true })] })).toBe("nothing-leaked");
  });

  it.each(["userId", "user_id", "ownerId", "owner_id", "authorId", "accountId", "createdBy", "created_by", "user-id"])("finds the id in %s", (field) => {
    expect(verdict(both(json({ [field]: 1, title: "x" })))).toMatchObject({ kind: "leak", proof: [{ kind: "id", value: "1", field }] });
  });
  it("finds the id in a nested owner", () => {
    expect(verdict(both(json({ owner: { id: 1 } })))).toMatchObject({ kind: "leak", proof: [{ kind: "id", field: "owner.id" }] });
  });
  it("a short id anywhere else means nothing", () => {
    expect(kind(both(json({ id: 1, page: 1, count: 1 })))).toBe("nothing-leaked");
  });

  describe("text that was already in the request is ignored", () => {
    it("an email in the address", () => {
      const answer = (email: string) => json({ q: email, message: `0 results for ${email}` });
      const search = (email: string) => req(`/api/search?q=${encodeURIComponent(email)}`);
      // B's own search page showed the same sentence about B's email.
      const seenByOthers = valuesSeen([exchange(search(B.email), answer(B.email))]);
      expect(kind({ request: search(A.email), ...both(answer(A.email)), seenByOthers })).toBe("nothing-leaked");
    });
    it("an email in the address, when B never searched: the repeated email is still no proof", () => {
      const answer = json({ message: `0 results for ${A.email}` });
      expect(verdict({ request: req(`/api/search?q=${encodeURIComponent(A.email)}`), ...both(answer) })).toMatchObject({ kind: "please-check", proof: [] });
    });
    it("a secret in the body", () => {
      const request = req("/api/find", { method: "POST", body: { text: A.secret } });
      expect(kind({ request, ...both(json({ youSearchedFor: A.secret })) })).toBe("nothing-leaked");
    });
    it("a user id in the address", () => {
      expect(kind({ request: req("/api/orders?userId=1"), ...both(json({ userId: 1 })) })).toBe("nothing-leaked");
    });
    it("a long id inside a database filter", () => {
      const id = "7f3a0c1e-1111-4222-8333-444455556666";
      const result = judge(evidence({ request: req(`/rest/v1/notes?user_id=eq.${id}`), ...both(json([{ user_id: id }])) }), { ...A, ids: [id] }, B);
      expect(result).toEqual({ kind: "nothing-leaked" });
    });
    it("a long id inside a file name", () => {
      const id = "7f3a0c1e-1111-4222-8333-444455556666";
      const result = judge(evidence({ request: req(`/avatars/u_${id}_small`), ...both(json({ userId: id })) }), { ...A, ids: [id] }, B);
      expect(result).toEqual({ kind: "nothing-leaked" });
    });
    it("but a different proof in the same answer still counts", () => {
      expect(verdict({ request: req("/api/orders?userId=1"), ...both(json({ userId: 1, contact: A.email })) })).toMatchObject({ kind: "leak", proof: [{ kind: "email" }] });
    });
    it("and 101 in the address does not hide the user id 1", () => {
      expect(kind({ request: req("/api/notes/101"), ...both(json({ userId: 1 })) })).toBe("leak");
    });
  });

  describe("when B reaches it in normal use", () => {
    const team = json({ members: [{ userId: 1, email: A.email }, { userId: 2, email: B.email }] });
    const onlyA = json({ id: 1, email: A.email });
    const onlyB = json({ id: 2, email: B.email });

    it("A's secret text in it is still a leak", () => {
      expect(kind({ reachedByB: true })).toBe("leak");
    });
    it("asks for a fresh repeat before deciding", () => {
      expect(verdict({ ...both(team), reachedByB: true })).toEqual({ need: "fresh-as-b" });
    });
    it("A's details disappear with a fresh address: a shared cache", () => {
      expect(verdict({ ...both(onlyA), reachedByB: true, freshAsB: onlyB })).toMatchObject({ kind: "leak", sharedCache: true });
    });
    it("a failed fresh repeat doesn't prove a cache", () => {
      expect(kind({ ...both(onlyA), reachedByB: true, freshAsB: status(400) })).toBe("please-check");
    });
    it("both people are in it: shared", () => {
      expect(kind({ ...both(team), reachedByB: true, freshAsB: team })).toBe("shared");
    });
    it("only A is in it: please check", () => {
      expect(verdict({ ...both(onlyA), reachedByB: true, freshAsB: onlyA })).toMatchObject({ kind: "please-check", proof: [{ kind: "email" }] });
    });
  });
});

describe("rule 6: values only A had seen", () => {
  const template = json({ id: 1, name: "Weekly review", body: "What went well?" });
  const request = req("/api/templates/1");

  it("shows the values and asks a person to check", () => {
    expect(verdict({ request, ...both(template) })).toEqual({ kind: "please-check", proof: [], values: ["What went well?", "Weekly review"] });
  });
  it("ignores values B or the visitor saw", () => {
    const seenByOthers = valuesSeen([exchange(req("/api/templates/2"), json({ name: "Weekly review" })), exchange(req("/"), html("<p>What went well?</p>"))]);
    expect(kind({ request, ...both(template), seenByOthers })).toBe("nothing-leaked");
  });
  it("ignores values from answers that were errors", () => {
    const seenByOthers = valuesSeen([exchange(req("/x"), json({ name: "Weekly review", body: "What went well?" }, 404))]);
    expect(kind({ request, ...both(template), seenByOthers })).toBe("please-check");
  });
  it("ignores values that were in the request", () => {
    expect(kind({ request: req("/api/find?name=Weekly+review"), ...both(json({ name: "Weekly review" })) })).toBe("nothing-leaked");
  });
  it("ignores values that change every time", () => {
    const stats = (n: number) => json({ sample: `run-${n}`, visits: 1000 + n });
    expect(kind({ request: req("/api/stats"), a: [stats(1), stats(2)], b: stats(1) })).toBe("nothing-leaked");
    expect(kind({ request: req("/api/stats"), a: [stats(1), stats(2)], b: stats(2) })).toBe("nothing-leaked");
  });
  it("treats the same page about another record as seen", () => {
    const seenByOthers = valuesSeen([exchange(req("/notes/201"), html("<h1>Note 201</h1>"))]);
    expect(kind({ request: req("/notes/101"), ...both(html("<h1>Note 101</h1>")), seenByOthers })).toBe("nothing-leaked");
  });
  it("compares files by fingerprint", () => {
    const scan = file(Buffer.from([0, 1, 2, 3, 250, 251]), "image/png");
    expect(kind({ request: req("/files/scan.png"), ...both(scan) })).toBe("please-check");
    expect(kind({ request: req("/files/scan.png"), ...both(scan), seenByOthers: valuesSeen([exchange(req("/files/logo.png"), scan)]) })).toBe("nothing-leaked");
  });
});

describe("rule 7: a 200 that leaks nothing", () => {
  const mine = json({ id: 401, title: "Renew library card" });
  it.each([
    ["an error message", json({ error: "not found" })],
    ["an empty list", json([])],
    ["an empty body", status(200)],
    ["a sign-in page", html("<h1>Sign in</h1><form><input name=email></form>")],
    ["B's own data", json({ id: 402, title: "Book train", email: B.email })],
  ])("%s", (_, b) => {
    expect(kind({ request: req("/api/tasks/401"), a: [mine, mine], b })).toBe("nothing-leaked");
  });
});

describe("how answers are read", () => {
  it("finds the secret in visible HTML, across inline tags and odd spacing", () => {
    expect(kind(both(html("<p>the spare key\n   is under the <b>blue</b> pot</p>")))).toBe("leak");
  });
  it("finds the id in embedded page data", () => {
    expect(kind(both(html('<script id="__NEXT_DATA__" type="application/json">{"props":{"note":{"ownerId":1}}}</script>')))).toBe("leak");
    expect(kind(both(html('<script>self.__next_f.push([1,"5:{\\"note\\":{\\"ownerId\\":1}}"])</script>')))).toBe("leak");
    expect(kind(both(html('<div data-user-id="1"></div>')))).toBe("leak");
  });
  it("does not read styles or templates as text", () => {
    expect(kind(both(html(`<style>/* ${A.secret} */</style>`)))).toBe("nothing-leaked");
  });
  it("finds the secret in the bytes of a file, also as UTF-16", () => {
    const bytes = (encoding: BufferEncoding) => Buffer.concat([Buffer.from([0, 255, 1]), Buffer.from(A.secret!, encoding), Buffer.from([0, 9])]);
    expect(kind(both(file(bytes("utf8"))))).toBe("leak");
    expect(kind(both(file(bytes("utf16le"))))).toBe("leak");
  });
  it("reads streamed React page data", () => {
    const rsc = { status: 200, headers: { "content-type": "text/x-component" }, body: Buffer.from(`4:["$","p",null,{"children":"${A.secret}","ownerId":1}]\n`) };
    expect(verdict(both(rsc))).toMatchObject({ kind: "leak", proof: [{ kind: "secret" }, { kind: "id" }] });
  });
  it("reads JSON behind an anti-hijacking prefix, and escaped characters", () => {
    const body = Buffer.from(`)]}',\n{"note":"the spare key is under the \\u0062lue pot"}`);
    expect(kind(both({ status: 200, headers: { "content-type": "application/json" }, body }))).toBe("leak");
  });
  it("does not confuse one email with a longer one", () => {
    expect(kind(both(json({ contact: "jananya@test.local", other: "ananya@test.local.example" })))).toBe("please-check");
  });
});

describe("changes (section 6)", () => {
  const ok = json({ ok: true });
  const base = { canReadBack: true, ownWrite: ok, asB: ok, markerFoundAfterB: false, markerFoundAfterA: true };
  it("the marker is there when A reads again: a leak", () => {
    expect(judgeWrite({ ...base, markerFoundAfterB: true }).kind).toBe("write-leak");
  });
  it("the marker counts even when the app told B it failed", () => {
    expect(judgeWrite({ ...base, asB: status(500), markerFoundAfterB: true }).kind).toBe("write-leak");
  });
  it("a 200 that changed nothing is protected", () => {
    expect(judgeWrite(base).kind).toBe("protected");
  });
  it("B was refused", () => {
    expect(judgeWrite({ ...base, asB: status(403) }).kind).toBe("protected");
  });
  it.each([
    ["nothing can be read back", { canReadBack: false }],
    ["A's own change fails", { ownWrite: status(422) }],
    ["the change never shows, even for A", { markerFoundAfterA: false }],
    ["B's request got no answer", { asB: status(0) }],
    ["B's token was never seen", { problem: "No token." }],
  ])("couldn't test: %s", (_, change) => {
    expect(judgeWrite({ ...base, ...change }).kind).toBe("could-not-test");
  });
});
