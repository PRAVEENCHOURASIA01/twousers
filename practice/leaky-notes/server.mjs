// Leaky Notes: a small practice app that is insecure on purpose.
// It only ever listens on 127.0.0.1. Run it with: node server.mjs   (FIXED=1 closes every hole)
import { createServer } from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createData, USERS } from "./data.mjs";
import { addRoutes as addSharedRoutes } from "./routes.mjs";

export { USERS };

export async function startLeakyNotes({ port = 0, fixed = false, holes } = {}) {
  const data = createData();
  const sessions = new Map();
  const cache = new Map();
  const log = [];
  const signingKey = randomBytes(16);
  const sign = (text) => createHmac("sha256", signingKey).update(text).digest("hex").slice(0, 32);

  const app = createRouter();
  const context = { data, sessions, cache, sign };
  // `holes` lets the fix measurement load a changed copy of holes.mjs.
  const { addRoutes } = holes ?? (await import(fixed ? "./holes-fixed.mjs" : "./holes.mjs"));
  addRoutes(app, context);
  addSharedRoutes(app, context);

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const sid = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(request.headers.cookie ?? "")?.[1];
    const body = await readBody(request);
    const user = data.users.find((u) => u.id === sessions.get(sid));
    log.push({ method: request.method, url: request.url, userId: user?.id ?? null, body });
    try {
      await app.handle({ method: request.method, url: request.url, path: url.pathname, query: url.searchParams, headers: request.headers, body, sid, user }, reply(response));
    } catch (error) {
      if (!response.headersSent) reply(response).json(500, { error: "Something went wrong" });
      if (process.env.DEBUG) console.error(error);
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    data,
    log,
    sessions,
    /** Ends every session of one user, as if they signed out somewhere else. */
    endSessions(userId) {
      for (const [sid, id] of sessions) if (id === userId) sessions.delete(sid);
    },
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

function createRouter() {
  const routes = [];
  const fields = new Map();
  const add = (method) => (pattern, handler) => {
    const names = [];
    const regex = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, name) => (names.push(name), "([^/]+)"))}$`);
    routes.push({ method, regex, names, handler });
  };
  return {
    get: add("GET"),
    post: add("POST"),
    patch: add("PATCH"),
    delete: add("DELETE"),
    /** Registers one GraphQL field. All fields are served by POST /graphql. */
    graphql: (field, resolver) => fields.set(field, resolver),
    async handle(req, res) {
      if (req.method === "POST" && req.path === "/graphql") return handleGraphql(fields, req, res);
      for (const { method, regex, names, handler } of routes) {
        const match = method === req.method && regex.exec(req.path);
        if (!match) continue;
        req.params = Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
        return handler(req, res);
      }
      res.json(404, { error: "Not found" });
    },
  };
}

/** Just enough GraphQL for one field per request: { field(id: $id) { ... } } */
function handleGraphql(fields, req, res) {
  const { query = "", variables = {} } = req.body ?? {};
  const field = /{\s*(\w+)/.exec(query)?.[1];
  const resolver = fields.get(field);
  if (!resolver) return res.json(200, { errors: [{ message: `Unknown field ${field}` }] });
  try {
    res.json(200, { data: { [field]: resolver(req, variables) } });
  } catch (error) {
    res.json(200, { data: { [field]: null }, errors: [{ message: error.message }] });
  }
}

function reply(response) {
  const send = (status, type, body, headers = {}) => {
    response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
    response.end(body);
  };
  return {
    json: (status, value) => send(status, "application/json", JSON.stringify(value)),
    html: (status, html) => send(status, "text/html; charset=utf-8", html),
    svg: (status, svg) => send(status, "image/svg+xml", svg),
    file: (status, name, bytes) => send(status, "application/octet-stream", bytes, { "content-disposition": `attachment; filename="${name}"` }),
    redirect: (location, headers = {}) => send(302, "text/plain", "", { location, ...headers }),
    escape: (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
  };
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  if ((request.headers["content-type"] ?? "").includes("json")) {
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixed = process.env.FIXED === "1";
  const app = await startLeakyNotes({ port: Number(process.env.PORT ?? 4310), fixed });
  console.log(`Leaky Notes (${fixed ? "fixed" : "insecure on purpose"}) is on ${app.url}`);
  for (const user of Object.values(USERS)) console.log(`  ${user.email}  password: ${user.password}`);
}
