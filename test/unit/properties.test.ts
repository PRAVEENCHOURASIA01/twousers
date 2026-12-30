import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findProof } from "../../src/judge/proof.js";
import { identityCandidates, provesIdentity } from "../../src/judge/identity.js";
import { judge } from "../../src/judge/judge.js";
import { read } from "../../src/judge/read.js";
import { valuesSeen } from "../../src/judge/seen.js";
import type { HttpResponse, Person } from "../../src/types.js";
import { A, B, evidence, exchange, html, json, req, status } from "../helpers/fixtures.js";

const words = fc.string({ minLength: 4, maxLength: 40 }).filter((text) => /\p{L}{3}/u.test(text) && text.trim().length >= 4);
const anyAnswer = (text: string): fc.Arbitrary<HttpResponse> =>
  fc.oneof(
    fc.constant(json({ message: text, nested: [{ again: `x ${text} y` }] })),
    fc.constant(html(`<p>${text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`)),
  );

describe("text already in the request never counts as proof", () => {
  it("for a secret text, in the address or the body", () => {
    fc.assert(
      fc.property(words.chain((secret) => fc.tuple(fc.constant(secret), anyAnswer(secret), fc.boolean())), ([secret, answer, inBody]) => {
        const person: Person = { ...A, secret };
        const request = inBody ? req("/api/find", { method: "POST", body: { text: secret } }) : req(`/api/find?text=${encodeURIComponent(secret)}`);
        expect(findProof(person, request, read(answer)).filter(({ kind }) => kind === "secret")).toEqual([]);
      }),
    );
  });
  it("for an id, in a path, a query value or a body", () => {
    const id = fc.oneof(fc.integer({ min: 1, max: 99999 }).map(String), fc.uuid());
    fc.assert(
      fc.property(id, fc.constantFrom("path", "query", "filter", "body"), (value, where) => {
        const request = { path: req(`/users/${value}/notes`), query: req(`/notes?userId=${value}`), filter: req(`/notes?user_id=eq.${value}`), body: req("/notes", { method: "POST", body: { userId: value } }) }[where];
        expect(findProof({ email: "", ids: [value] }, request, read(json([{ userId: value }])))).toEqual([]);
      }),
    );
  });
});

describe("the order of requests never changes a result", () => {
  const recordedByB = fc.array(
    fc.tuple(fc.stringMatching(/^[a-z0-9]{1,6}(\/[a-z0-9]{1,6})?$/), fc.dictionary(fc.constantFrom("name", "text", "email"), fc.constantFrom("Weekly review", "Blue pot", B.email, A.email, "x1"))).map(([path, body]) => exchange(req(`/${path}`), json(body))),
    { maxLength: 12 },
  );
  it("for the verdict on A's request", () => {
    fc.assert(
      fc.property(recordedByB.chain((list) => fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length }))), ([list, shuffled]) => {
        const answer = json({ name: "Weekly review", text: "Only A saw this" });
        const run = (order: typeof list) => judge(evidence({ request: req("/api/t/1"), a: [answer, answer], b: answer, seenByOthers: valuesSeen(order) }), A, B);
        expect(run(shuffled)).toEqual(run(list));
      }),
    );
  });
  it("for the answers chosen to prove who is who", () => {
    fc.assert(
      fc.property(recordedByB.chain((list) => fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length }))), ([list, shuffled]) => {
        const keys = (order: typeof list) => new Set(identityCandidates(B, A, order).map((item) => item.request.url));
        expect(keys(shuffled)).toEqual(keys(list));
      }),
    );
  });
});

describe("the same session used for A and B never proves two people", () => {
  it("whatever the app answers", () => {
    // A pretend app: each address gives a fixed answer to anyone signed in. Both browsers hold A's session,
    // so both browsers explore the same addresses and get the same answers.
    const body = fc.record({ id: fc.constantFrom(1, 2, 3), email: fc.constantFrom(A.email, B.email, "team@test.local"), ownerId: fc.constantFrom(1, 2) }, { requiredKeys: [] });
    const app = fc.dictionary(fc.constantFrom("/", "/me", "/people/2", "/notes/1", "/team"), body, { minKeys: 1 });
    fc.assert(
      fc.property(app, (pages) => {
        const recorded = Object.entries(pages).map(([path, answer]) => exchange(req(path), json(answer)));
        const proves = (person: Person, other: Person) =>
          identityCandidates(person, other, recorded).some(({ request, response }) => provesIdentity(person, other, request, { self: response, signedOut: status(401), other: response, otherReachedIt: true }));
        expect(proves(A, B) && proves(B, A)).toBe(false);
      }),
    );
  });
});
