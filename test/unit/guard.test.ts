import { describe, expect, it } from "vitest";
import { decide, isDevelopmentSocket } from "../../src/explore/guard.js";
import { createSkipList } from "../../src/explore/skip.js";
import { req } from "../helpers/fixtures.js";

const options = { skipList: createSkipList(), readOnlyPosts: ["/api/filter", "http://api.localhost:9000/lookup"] };
const allowed = (...args: Parameters<typeof req>) => decide(req(...args), options).allow;
const graphql = (query: string, extra: object = {}) => ({ method: "POST", body: { query, ...extra } });

describe("reads are allowed", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("%s", (method) => expect(allowed("/notes/1", { method })).toBe(true));
  it("a GraphQL query", () => {
    expect(allowed("/graphql", graphql("query Notes { notes { id } }", { variables: {}, operationName: "Notes" }))).toBe(true);
    expect(allowed("/graphql", graphql("{ notes { id } }"))).toBe(true);
    expect(allowed("/graphql", graphql("fragment F on Note { id } query { notes { ...F } }"))).toBe(true);
    expect(allowed("/graphql", graphql('# mutation in a comment\nquery { search(text: "mutation { x }") { id } }'))).toBe(true);
  });
  it("a batch of only queries", () => {
    expect(allowed("/graphql", { method: "POST", body: [{ query: "{ a }" }, { query: "query { b }" }] })).toBe(true);
  });
  it.each([
    ["Supabase", "/auth/v1/token?grant_type=refresh_token", { refresh_token: "x" }],
    ["Firebase", "/v1/token?key=abc", "grant_type=refresh_token&refresh_token=x"],
    ["Auth0", "/oauth/token", { grant_type: "refresh_token", refresh_token: "x" }],
    ["a common custom address", "/api/auth/refresh", {}],
    ["another common address", "/api/v1/refresh-token", {}],
    ["Clerk", "/v1/client/sessions/sess_1/tokens", {}],
  ])("a session refresh: %s", (_, address, body) => expect(allowed(address, { method: "POST", body })).toBe(true));
  it("an address listed in readOnlyPosts", () => {
    expect(allowed("/api/filter", { method: "POST", body: { tag: "x" } })).toBe(true);
    expect(allowed("http://api.localhost:9000/lookup?x=1", { method: "POST", body: {} })).toBe(true);
    expect(allowed("/api/filter/save", { method: "POST", body: {} })).toBe(false);
  });
});

describe("everything else is stopped", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE", "PROPFIND"])("%s", (method) => expect(allowed("/api/notes/1", { method, body: { a: 1 } })).toBe(false));
  it("a GraphQL mutation or subscription", () => {
    expect(allowed("/graphql", graphql("mutation { deleteNote(id: 1) }"))).toBe(false);
    expect(allowed("/graphql", graphql("subscription { notes { id } }"))).toBe(false);
    expect(allowed("/graphql", graphql("query A { a } mutation B { b }", { operationName: "A" }))).toBe(false);
    expect(allowed("/graphql", graphql("query($a: X = {b: 1}) { a } mutation { b }"))).toBe(false);
  });
  it("a batch that hides a mutation", () => {
    expect(allowed("/graphql", { method: "POST", body: [{ query: "{ a }" }, { query: "mutation { b }" }] })).toBe(false);
    expect(allowed("/graphql", { method: "POST", body: [{ query: "{ a }" }, { id: "saved-mutation" }] })).toBe(false);
  });
  it("a mutation in the address, for GET and for POST", () => {
    const mutation = `/graphql?query=${encodeURIComponent("mutation { deleteNote(id: 1) }")}`;
    expect(allowed(mutation)).toBe(false);
    expect(allowed(mutation, graphql("{ a }"))).toBe(false);
  });
  it("a saved query, because its text can't be checked", () => {
    expect(allowed("/graphql", { method: "POST", body: { operationName: "X", extensions: { persistedQuery: { sha256Hash: "a" } } } })).toBe(false);
  });
  it("a normal POST that happens to have a query field", () => {
    expect(allowed("/api/run", graphql("shoes"))).toBe(false);
    expect(allowed("/api/run", graphql("{ a }", { save: true }))).toBe(false);
  });
  it("method overrides, in headers, the address and the body", () => {
    for (const name of ["x-http-method-override", "x-http-method", "x-method-override"]) {
      expect(allowed("/api/notes/1", { headers: { [name]: "DELETE" } })).toBe(false);
      expect(allowed("/api/filter", { method: "POST", headers: { [name]: "put" }, body: {} })).toBe(false);
    }
    expect(allowed("/api/notes/1?_method=DELETE")).toBe(false);
    expect(allowed("/api/filter", { method: "POST", body: "_method=delete&id=1" })).toBe(false);
    expect(allowed("/api/filter", { method: "POST", body: { _method: "DELETE" } })).toBe(false);
  });
  it("a Next.js server action, even at a listed address", () => {
    expect(allowed("/api/filter", { method: "POST", headers: { "next-action": "7f3a" }, body: "[]" })).toBe(false);
  });
  it.each(["/v1/orders/refresh", "/api/notes/refresh", "/auth/users/5/refresh", "/refresh/all", "/api/feeds/refresh_token/apply"])("POST %s, which refreshes something else than a session", (address) => {
    expect(allowed(address, { method: "POST", body: {} })).toBe(false);
  });
  it("signing in again is not a refresh", () => {
    expect(allowed("/auth/v1/token?grant_type=password", { method: "POST", body: { email: "x" } })).toBe(false);
  });
  it.each(["/logout", "/api/auth/signout", "/api/auth/sign-out", "/user/logOut", "/log_off", "/notes/1/delete", "/wp-login.php?action=logout", "/?logout", "/unsubscribe/abc", "/logout?_rsc=1x"])("GET %s", (address) => {
    expect(allowed(address)).toBe(false);
  });
  it.each(["/api/cancelled-orders", "/blog/logouts-explained", "/_next/static/chunks/logout.js", "/api/payments", "/api/invites", "/sign/out-of-office"])("but GET %s is a normal read", (address) => {
    expect(allowed(address)).toBe(true);
  });
  it("says why", () => {
    expect(decide(req("/logout"), options)).toEqual({ allow: false, reason: 'its address says "logout"' });
    expect(decide(req("/x", { method: "DELETE" }), options)).toEqual({ allow: false, reason: "DELETE requests can change data" });
  });
});

describe("the one WebSocket that may pass", () => {
  const app = "http://localhost:3000";
  it.each(["ws://localhost:3000/_next/hmr?id=1", "ws://localhost:3000/_next/webpack-hmr", "ws://localhost:3000/shop/_next/hmr"])("%s, the reload channel of a Next.js development server", (address) => {
    expect(isDevelopmentSocket(address, app)).toBe(true);
  });
  it.each([
    ["ws://localhost:3000/socket", app],
    ["ws://localhost:3000/_next/hmr/chat", app],
    ["ws://localhost:3000/chat?x=/_next/hmr", app],
    ["ws://localhost:4000/_next/hmr", app],
    ["wss://staging.example.com/_next/hmr", "https://staging.example.com"],
  ])("but not %s on %s", (address, origin) => {
    expect(isDevelopmentSocket(address, origin)).toBe(false);
  });
});

describe("links and buttons to leave alone", () => {
  const skip = createSkipList(["Abmelden", "löschen"]);
  it.each(["Log out", "Sign Out", "Logout", "Delete note", "Remove", "Pay now", "Buy", "Send message", "Invite people", "Cancel plan", "Revoke key", "Reset password", "Abmelden", "Notiz löschen"])("%s", (text) => {
    expect(skip.risky({ text })).not.toBeNull();
  });
  it.each(["Notes", "Orders", "Payments", "Show more", "Next", "Edit", "Save title", "History", "Sent items", "Discover", "Undeleted"])("%s is fine", (text) => {
    expect(skip.risky({ text })).toBeNull();
  });
  it("judges the address when the text says nothing", () => {
    expect(skip.risky({ text: "", address: "http://localhost/account/delete" })).toBe("delete");
    expect(skip.risky({ text: "Goodbye", address: "http://localhost/auth/signOut" })).toBe("sign out");
  });
});
