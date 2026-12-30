// Leaky Tokens: the second practice app. Insecure on purpose, 127.0.0.1 only.
// The page and the API run on different ports. People sign in with bearer tokens that are kept in
// IndexedDB and run out after a few seconds, so a page has to refresh them all the time.
//
// 2 leaks:  GET /v1/projects/:id        no owner check
//           GET /v1/exports/:id         no owner check, plain text
// 2 traps:  GET /v1/inbox               returns the data of whoever the token belongs to
//           GET /v1/reports/:id         answers 403 to anyone but the owner
import { createServer } from "node:http";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

export const PEOPLE = {
  ananya: { id: "5b0f6a52-7f1e-4c62-9a5e-0d3f0c1a1111", name: "Ananya Rao", email: "ananya@test.local", password: "practice-ananya", secret: "the spare key is under the blue pot" },
  bilal: { id: "c2a7d9e4-3b18-4f0b-8d26-9e7b5a2f2222", name: "Bilal Khan", email: "bilal@test.local", password: "practice-bilal", secret: "my interview at Meridian is on Friday" },
};
/** Public on purpose, like a Supabase anon key. Every request carries it, whoever sends it. */
export const PUBLIC_KEY = "pk_practice_public_0001";

export async function startLeakyTokens({ fixed = false, tokenSeconds = 4, port = 0, apiPort = 0 } = {}) {
  const people = Object.values(PEOPLE);
  const signingKey = randomBytes(32);
  const refreshTokens = new Map();
  const log = [];
  const issued = [];

  const sign = (text) => createHmac("sha256", signingKey).update(text).digest("base64url");
  const pack = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issue = (person) => {
    const head = `${pack({ alg: "HS256", typ: "JWT" })}.${pack({ sub: person.id, exp: Math.floor(Date.now() / 1000) + tokenSeconds, jti: randomUUID() })}`;
    const refreshToken = `rt_${randomBytes(24).toString("hex")}`;
    refreshTokens.set(refreshToken, person.id);
    const accessToken = `${head}.${sign(head)}`;
    issued.push(accessToken, refreshToken);
    return { accessToken, refreshToken };
  };
  const whoSent = (request) => {
    const [head, body, signature] = (request.headers.authorization ?? "").replace("Bearer ", "").split(".");
    if (!signature) return null;
    const expected = Buffer.from(sign(`${head}.${body}`));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    const { sub, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    return exp > Date.now() / 1000 ? people.find((person) => person.id === sub) : null;
  };

  const numbered = (index) => people[index];
  const projects = [1, 2].map((n) => ({ id: `prj_${n}00${n}`, ownerId: numbered(n - 1).id, name: ["House move", "Job hunt"][n - 1], notes: `Remember: ${numbered(n - 1).secret}.` }));
  const exports = [1, 2].map((n) => ({ id: `exp_${n}00${n}`, ownerId: numbered(n - 1).id, text: `date,entry\n2026-03-0${n},${numbered(n - 1).secret}\n` }));
  const reports = [1, 2].map((n) => ({ id: `rep_${n}00${n}`, ownerId: numbered(n - 1).id, summary: `Report ${n} mentions that ${numbered(n - 1).secret}` }));

  const api = createServer(async (request, response) => {
    const url = new URL(request.url, "http://api");
    let body = "";
    for await (const chunk of request) body += chunk;
    const person = whoSent(request);
    if (request.method !== "OPTIONS") log.push({ method: request.method, url: request.url, userId: person?.id ?? null });
    const answer = (status, value, type = "application/json") => {
      response.writeHead(status, { "content-type": type, "access-control-allow-origin": request.headers.origin ?? "*", "access-control-allow-headers": "authorization, content-type, x-api-key", "access-control-allow-methods": "*", "cache-control": "no-store" });
      response.end(type === "application/json" ? JSON.stringify(value) : value);
    };
    if (request.method === "OPTIONS") return answer(204, "");
    if (request.headers["x-api-key"] !== PUBLIC_KEY) return answer(400, { error: "Missing public key" });

    if (request.method === "POST" && url.pathname === "/auth/login") {
      const { email, password } = JSON.parse(body || "{}");
      const found = people.find((p) => p.email === email && p.password === password);
      return found ? answer(200, issue(found)) : answer(401, { error: "Wrong email or password" });
    }
    if (request.method === "POST" && url.pathname === "/auth/refresh") {
      const { refreshToken } = JSON.parse(body || "{}");
      const found = people.find((p) => p.id === refreshTokens.get(refreshToken));
      return found ? answer(200, issue(found)) : answer(401, { error: "Sign in again" });
    }
    if (!person) return answer(401, { error: "Token missing or out of date" });
    const mine = (list) => list.find((item) => item.ownerId === person.id);
    const [, , kind, id] = url.pathname.split("/");
    const byId = (list) => list.find((item) => item.id === id && (!fixed || item.ownerId === person.id));
    if (request.method !== "GET") return answer(200, { ok: true });
    if (kind === "me") return answer(200, { id: person.id, name: person.name, email: person.email });
    if (kind === "start") return answer(200, { project: mine(projects).id, export: mine(exports).id, report: mine(reports).id });
    if (kind === "inbox") return answer(200, { ownerId: person.id, unread: 2, latest: `Note to self: ${person.secret}` });
    if (kind === "projects") return byId(projects) ? answer(200, byId(projects)) : answer(404, { error: "Not found" });
    if (kind === "exports") return byId(exports) ? answer(200, byId(exports).text, "text/csv") : answer(404, { error: "Not found" });
    if (kind === "reports") {
      const report = reports.find((item) => item.id === id);
      return report?.ownerId === person.id ? answer(200, report) : answer(403, { error: "Not yours" });
    }
    return answer(404, { error: "Not found" });
  });
  const listen = (server, at) => new Promise((resolve, reject) => server.once("error", reject).listen(at, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
  const apiUrl = await listen(api, apiPort);

  const web = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(page(apiUrl));
  });
  const url = await listen(web, port);
  const close = (server) => new Promise((resolve) => (server.close(resolve), server.closeAllConnections()));
  return { url, apiUrl, log, issued, endSessions: (id) => refreshTokens.forEach((owner, token) => owner === id && refreshTokens.delete(token)), close: () => Promise.all([close(web), close(api)]) };
}

/** One page that shows a different view for each address, and keeps its tokens in IndexedDB. */
const page = (apiUrl) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Leaky Tokens</title><link rel="icon" href="data:,">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:32px auto;padding:0 20px;color:#22261f;background:#f6f5f0}nav a{margin-right:14px;color:#2f5d3a}pre{background:#fff;border:1px solid #dcdacf;padding:14px;white-space:pre-wrap}</style></head>
<body><nav id="nav"></nav><h1 id="title">Leaky Tokens</h1><div id="view"></div>
<script>
const API = ${JSON.stringify(apiUrl)}, KEY = ${JSON.stringify(PUBLIC_KEY)};
const db = new Promise((resolve) => { const open = indexedDB.open("practiceAuth", 1); open.onupgradeneeded = () => open.result.createObjectStore("tokens", { keyPath: "key" }); open.onsuccess = () => resolve(open.result); });
// Waits for the whole transaction. Leaving the page after "success" but before "complete" can lose the session.
const store = async (mode, run) => { const transaction = (await db).transaction("tokens", mode); return new Promise((resolve) => { const request = run(transaction.objectStore("tokens")); transaction.oncomplete = () => resolve(request.result); }); };
const load = async () => (await store("readonly", (s) => s.get("session")))?.value;
const save = (value) => store("readwrite", (s) => s.put({ key: "session", value }));
const post = (path, body) => fetch(API + path, { method: "POST", headers: { "content-type": "application/json", "x-api-key": KEY }, body: JSON.stringify(body) });
let refreshing;
async function token() {
  const session = await load();
  if (!session) return null;
  const { exp } = JSON.parse(atob(session.accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  if (exp - 1 > Date.now() / 1000) return session.accessToken;
  refreshing ??= post("/auth/refresh", { refreshToken: session.refreshToken }).then(async (r) => { if (!r.ok) return null; const next = await r.json(); await save(next); return next.accessToken; }).finally(() => { refreshing = undefined; });
  return refreshing;
}
async function get(path) {
  const t = await token();
  const r = await fetch(API + path, { headers: { "x-api-key": KEY, ...(t ? { authorization: "Bearer " + t } : {}) } });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return text; }
}
const show = (value) => { view.innerHTML = "<pre></pre>"; view.firstChild.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2); };
(async () => {
  const session = await load();
  const [, kind, id] = location.pathname.split("/");
  if (!session) {
    title.textContent = "Sign in";
    view.innerHTML = '<form><input name="email" type="email" aria-label="Email"> <input name="password" type="password" aria-label="Password"> <button>Sign in</button></form>';
    document.querySelector("form").onsubmit = async (event) => { event.preventDefault(); const r = await post("/auth/login", Object.fromEntries(new FormData(event.target))); if (r.ok) { await save(await r.json()); location.href = "/"; } };
    return;
  }
  const start = await get("/v1/start");
  nav.innerHTML = '<a href="/">Home</a><a href="/inbox">Inbox</a><a href="/projects/' + start.project + '">Project</a><a href="/exports/' + start.export + '">Export</a><a href="/reports/' + start.report + '">Report</a> <button id="out">Log out</button>';
  out.onclick = () => post("/auth/logout", {});
  show(await get(kind ? "/v1/" + kind + (id ? "/" + id : "") : "/v1/me"));
})();
</script></body></html>`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startLeakyTokens({ fixed: process.env.FIXED === "1", tokenSeconds: 300, port: Number(process.env.PORT ?? 4320), apiPort: Number(process.env.API_PORT ?? 4321) });
  console.log(`Leaky Tokens is on ${app.url}, its API on ${app.apiUrl}`);
}
