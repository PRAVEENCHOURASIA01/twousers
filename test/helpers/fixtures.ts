import type { Evidence } from "../../src/judge/judge.js";
import type { Exchange, HttpRequest, HttpResponse, Person } from "../../src/types.js";

export const A: Person = { email: "ananya@test.local", ids: ["1"], secret: "the spare key is under the blue pot" };
export const B: Person = { email: "bilal@test.local", ids: ["2"], secret: "my interview at Meridian is on Friday" };

export function req(address: string, options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): HttpRequest {
  const { method = "GET", headers = {}, body } = options;
  return {
    method,
    url: new URL(address, "http://127.0.0.1:4000").href,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  };
}

export function json(value: unknown, status = 200): HttpResponse {
  return { status, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(value)) };
}

export function html(body: string, status = 200): HttpResponse {
  return { status, headers: { "content-type": "text/html; charset=utf-8" }, body: Buffer.from(`<!doctype html><html><body>${body}</body></html>`) };
}

export function file(bytes: Buffer, type = "application/octet-stream"): HttpResponse {
  return { status: 200, headers: { "content-type": type }, body: bytes };
}

export const status = (code: number, headers: Record<string, string> = {}): HttpResponse => ({ status: code, headers, body: Buffer.alloc(0) });

export const exchange = (request: HttpRequest, response: HttpResponse): Exchange => ({ request, response });

/** A request that B never reached, where A and B both got the same private note, unless overridden. */
export function evidence(overrides: Partial<Evidence> = {}): Evidence {
  const note = json({ id: 101, userId: 1, text: `If you get locked out, ${A.secret}.` });
  return {
    request: req("/api/notes/101"),
    a: [note, note],
    b: note,
    signedOut: status(401),
    reachedByB: false,
    reachedByVisitor: false,
    seenByOthers: new Set(),
    ...overrides,
  };
}
