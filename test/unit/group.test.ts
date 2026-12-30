import { describe, expect, it } from "vitest";
import { group, type Outcome } from "../../src/judge/group.js";
import { requestKey, shapeOfRequest, shapeOfUrl } from "../../src/shape.js";
import { req } from "../helpers/fixtures.js";

const shape = (path: string) => shapeOfUrl(`http://localhost${path}`);

describe("address shapes", () => {
  it.each([
    ["/notes/101", "/notes/:id"],
    ["/notes/7f3a0c1e-1111-4222-8333-444455556666/print", "/notes/:id/print"],
    ["/o/64b7f9c2a1d3e4f5a6b7c8d9", "/o/:id"],
    ["/files/house-plan-8842.bin", "/files/:name"],
    ["/api/orders?userId=1", "/api/orders?userId=:id"],
    ["/rest/v1/notes?user_id=eq.7f3a0c1e-1111-4222-8333-444455556666&select=*", "/rest/v1/notes?select=*&user_id=eq.:id"],
    ["/search?q=blue%20pot", "/search?q=:text"],
    ["/settings?tab=billing", "/settings?tab=billing"],
    ["/notes?_rsc=1x2y", "/notes"],
    ["/photo?token=abc&size=2", "/photo?size=:id&token=:signature"],
    ["/app#/notes/12", "/app#/notes/:id"],
    ["/help#contact", "/help"],
    ["/index.html", "/index.html"],
  ])("%s becomes %s", (path, expected) => expect(shape(path)).toBe(expected));

  it("names the GraphQL field", () => {
    expect(shapeOfRequest(req("/graphql", { method: "POST", body: { query: "query X($id: ID!) { h: history(id: $id) { text } }" } }))).toBe("POST /graphql history");
  });
});

it("the same request has the same key whatever the order of its parts", () => {
  expect(requestKey(req("/a?x=1&y=2"))).toBe(requestKey(req("/a?y=2&x=1&_rsc=abc")));
  expect(requestKey(req("/g", { method: "POST", body: { a: 1, b: 2 } }))).toBe(requestKey(req("/g", { method: "POST", body: { b: 2, a: 1 } })));
  expect(requestKey(req("/a?x=1"))).not.toBe(requestKey(req("/a?x=2")));
});

describe("grouping findings", () => {
  const leak = (noSignIn = false): Outcome => ({ kind: "leak", proof: [], noSignIn, sharedCache: false });
  const item = (name: string, key: string, outcome: Outcome) => ({ shape: name, key, outcome });
  const items = [
    item("GET /templates/:id", "1", { kind: "please-check", proof: [], values: [] }),
    item("GET /notes/:id", "102", leak()),
    item("PATCH /notes/:id", "1", { kind: "write-leak" }),
    item("GET /notes/:id", "101", leak()),
    item("GET /invoices/:id", "1", leak(true)),
  ];
  it("combines the same shape and sorts by seriousness", () => {
    expect(group(items).map((entry) => [entry.shape, entry.examples.length])).toEqual([
      ["GET /invoices/:id", 1],
      ["PATCH /notes/:id", 1],
      ["GET /notes/:id", 2],
      ["GET /templates/:id", 1],
    ]);
  });
  it("a please-check of the same shape as a proven leak is one more example of it", () => {
    const groups = group([item("GET /notes/:id", "102", { kind: "please-check", proof: [], values: ["x"] }), item("GET /notes/:id", "101", leak()), item("GET /notes/:id", "103", { kind: "protected" })]);
    expect(groups.map((entry) => entry.examples.map(({ key }) => key))).toEqual([["101", "102"], ["103"]]);
  });
  it("does not depend on the order", () => {
    expect(group([...items].reverse())).toEqual(group(items));
  });
  it("one example that needs no sign-in makes the whole finding the most serious kind", () => {
    const groups = group([item("GET /x/:id", "1", leak()), item("GET /x/:id", "2", leak(true)), item("PATCH /y", "1", { kind: "write-leak" })]);
    expect(groups[0]!.shape).toBe("GET /x/:id");
    expect(groups[0]!.examples[0]!.outcome).toMatchObject({ noSignIn: true });
  });
});
