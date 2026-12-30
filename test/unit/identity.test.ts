import { describe, expect, it } from "vitest";
import { findIds, identityCandidates, idFromToken, provesIdentity } from "../../src/judge/identity.js";
import { A, B, exchange, html, json, req, status } from "../helpers/fixtures.js";

const profile = req("/api/profile");
const bProfile = json({ id: 2, email: B.email });
const aProfile = json({ id: 1, email: A.email });
const good = { self: bProfile, signedOut: status(401), other: aProfile, otherReachedIt: true };

describe("proving who is signed in", () => {
  it("accepts an answer only B gets", () => {
    expect(provesIdentity(B, A, profile, good)).toBe(true);
  });
  it("prototype mistake 1: B's session ended, but a leak shows B's email to everyone", () => {
    const invoice = json({ id: 601, billedTo: B.email });
    expect(provesIdentity(B, A, req("/api/invoices/601"), { self: invoice, signedOut: invoice, other: invoice, otherReachedIt: false })).toBe(false);
  });
  it("prototype mistake 2: both browsers are signed in as A", () => {
    expect(provesIdentity(B, A, profile, { ...good, self: aProfile })).toBe(false);
    // B's email appears on a page every signed-in person can open, and both browsers opened it.
    const page = html(`<p>Contact ${B.email}</p>`);
    expect(provesIdentity(B, A, req("/people/bilal"), { self: page, signedOut: status(302), other: page, otherReachedIt: true })).toBe(false);
  });
  it("accepts a profile address without an owner check when only B's browser asked for it", () => {
    expect(provesIdentity(B, A, req("/api/users/bilal"), { self: bProfile, signedOut: status(401), other: bProfile, otherReachedIt: false })).toBe(true);
  });
  it("rejects a failed repeat, a sign-in page and an answer that names both people", () => {
    expect(provesIdentity(B, A, profile, { ...good, self: status(401) })).toBe(false);
    expect(provesIdentity(B, A, profile, { ...good, self: json({ error: "Session expired", email: B.email }, 403) })).toBe(false);
    expect(provesIdentity(B, A, profile, { ...good, self: html("Sign in") })).toBe(false);
    expect(provesIdentity(B, A, profile, { ...good, self: json([{ email: A.email }, { email: B.email }]) })).toBe(false);
  });
  it("rejects an answer that only repeats the request", () => {
    const request = req(`/api/search?q=${encodeURIComponent(B.email)}`);
    expect(provesIdentity(B, A, request, { ...good, self: json({ q: B.email }) })).toBe(false);
  });
  it("does not accept the secret text alone, only an email or id", () => {
    expect(provesIdentity(B, A, profile, { ...good, self: json({ note: B.secret }) })).toBe(false);
  });
});

describe("choosing answers to repeat", () => {
  const recorded = [
    exchange(req("/team"), json([{ email: A.email }, { email: B.email }])),
    exchange(req("/"), html(`Hello ${B.email}`)),
    exchange(req("/api/profile"), bProfile),
    exchange(req("/api/profile"), bProfile),
    exchange(req("/gone"), json({ email: B.email }, 404)),
  ];
  it("prefers a JSON profile and skips doubles, shared pages and errors", () => {
    expect(identityCandidates(B, A, recorded).map((item) => new URL(item.request.url).pathname)).toEqual(["/api/profile", "/"]);
  });
  it("gives the same order whatever order the requests came in", () => {
    expect(identityCandidates(B, A, [...recorded].reverse())).toEqual(identityCandidates(B, A, recorded));
  });
});

describe("finding user ids", () => {
  it("takes the id next to the person's own email", () => {
    const recorded = [exchange(req("/api/team"), json({ teamId: 9, members: [{ id: 1, email: A.email }, { id: 2, email: B.email }] }))];
    expect(findIds(A, recorded)).toEqual(["1"]);
    expect(findIds(B, recorded)).toEqual(["2"]);
  });
  it("reads a session token", () => {
    const token = `h.${Buffer.from(JSON.stringify({ sub: "u-77", email: A.email })).toString("base64url")}.s`;
    expect(idFromToken(`Bearer ${token}`)).toEqual({ id: "u-77", email: A.email });
    expect(idFromToken("Bearer not-a-token")).toBeNull();
  });
});
