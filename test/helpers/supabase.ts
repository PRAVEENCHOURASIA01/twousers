import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";
import { ananya, bilal } from "./people.js";

/**
 * A small stand-in for a Supabase project. The page uses the real supabase-js client, but the server only copies
 * the parts of the API that TwoUsers has to recognise. It is not a replacement for a test against real Supabase.
 */
export async function startSupabaseStandIn({ rls = false } = {}): Promise<{ url: string; apiUrl: string; log: string[]; people: typeof PEOPLE; close: () => Promise<void> }> {
  const bundle = await rolldown({ input: "client", platform: "browser", plugins: [{ name: "client", resolveId: (id) => (id === "client" ? fileURLToPath(new URL("./client-entry.js", import.meta.url)) : null), load: (id) => (id.endsWith("client-entry.js") ? 'export { createClient } from "@supabase/supabase-js";' : null) }] });
  const client = (await bundle.generate({ format: "iife", name: "supabase" })).output[0].code;
  await bundle.close();

  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const sign = (claims: object) => {
    const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
    return `${head}.${createHmac("sha256", "stand-in").update(head).digest("base64url")}`;
  };
  const anon = sign({ iss: "supabase-stand-in", role: "anon", exp: 4_000_000_000 });
  const sessionOf = (person: (typeof PEOPLE)["a"]) => {
    const user = { id: person.id, aud: "authenticated", role: "authenticated", email: person.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
    const access_token = sign({ sub: person.id, email: person.email, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600, session_id: randomUUID() });
    return { access_token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: randomUUID().replaceAll("-", ""), user };
  };
  const rows = Object.values(PEOPLE).map((person, index) => ({ id: index + 1, user_id: person.id, body: `Remember: ${person.secret}` }));
  const log: string[] = [];

  const api = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://api");
    let text = "";
    for await (const chunk of request) text += chunk;
    response.setHeader("access-control-allow-origin", "*").setHeader("access-control-allow-headers", "*, authorization").setHeader("access-control-allow-methods", "*").setHeader("access-control-expose-headers", "*");
    if (request.method === "OPTIONS") return response.writeHead(204).end();
    log.push(`${request.method} ${request.url}`);
    const answer = (status: number, value: unknown, type = "application/json") => response.writeHead(status, { "content-type": type }).end(type === "application/json" ? JSON.stringify(value) : (value as string));
    if (url.pathname.startsWith("/storage/v1/object/sign/")) return url.searchParams.get("token")?.startsWith("signed-") ? answer(200, `scan of ${rows[0]!.body}`, "text/plain") : answer(400, {});
    if (request.headers["apikey"] !== anon) return answer(401, { message: "No API key found in request" });
    const claims = JSON.parse(Buffer.from((request.headers.authorization ?? `Bearer ${anon}`).split(".")[1]!, "base64url").toString()) as { sub?: string };
    const person = Object.values(PEOPLE).find(({ id }) => id === claims.sub);

    if (url.pathname === "/auth/v1/token") {
      const { email, password } = JSON.parse(text) as { email: string; password: string };
      const found = Object.values(PEOPLE).find((item) => item.email === email && item.password === password);
      return found ? answer(200, sessionOf(found)) : answer(400, { error: "invalid_grant" });
    }
    if (url.pathname === "/auth/v1/user") return person ? answer(200, sessionOf(person).user) : answer(401, { message: "invalid claim" });
    const allowed = rows.filter((row) => !rls || row.user_id === person?.id);
    if (url.pathname === "/rest/v1/notes") {
      const filter = url.searchParams.get("user_id")?.replace("eq.", "");
      return answer(200, allowed.filter((row) => !filter || row.user_id === filter));
    }
    if (url.pathname === "/rest/v1/profiles") return answer(200, person ? [{ id: person.id, email: person.email }] : []);
    if (url.pathname.startsWith("/storage/v1/object/private/")) {
      const row = allowed.find(({ user_id }) => url.pathname.includes(user_id));
      return row ? answer(200, `private file: ${row.body}`, "text/plain") : answer(400, { statusCode: "404", error: "not_found" });
    }
    if (url.pathname === "/graphql/v1") return answer(200, { data: { notesCollection: { edges: allowed.filter((row) => row.user_id === (JSON.parse(text) as { variables: { id: string } }).variables.id).map((node) => ({ node })) } } });
    return answer(404, {});
  });
  const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  const apiUrl = await listen(api);

  const web = createServer((request, response) => {
    if (request.url === "/client.js") return response.setHeader("content-type", "text/javascript").end(client);
    response.setHeader("content-type", "text/html").end(`<!doctype html><title>Stand-in</title><link rel="icon" href="data:,"><nav id="nav"></nav><div id="view"></div><script src="/client.js"></script><script>
      const db = supabase.createClient(${JSON.stringify(apiUrl)}, ${JSON.stringify(anon)});
      (async () => {
        const { data: { session } } = await db.auth.getSession();
        if (!session) {
          view.innerHTML = '<form><input name="email"><input name="password" type="password"><button>Sign in</button></form>';
          document.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); await db.auth.signInWithPassword({ email: f.get("email"), password: f.get("password") }); location.href = "/"; };
          return;
        }
        nav.innerHTML = '<a href="/">Home</a> <a href="/notes">Notes</a> <a href="/files">Files</a> <button id="out">Sign out</button>';
        const id = session.user.id, show = (v) => { view.textContent = JSON.stringify(v); };
        if (location.pathname === "/notes") {
          show((await db.from("notes").select("*").eq("user_id", id)).data);
          await fetch(${JSON.stringify(apiUrl)} + "/graphql/v1", { method: "POST", headers: { apikey: ${JSON.stringify(anon)}, authorization: "Bearer " + session.access_token, "content-type": "application/json" }, body: JSON.stringify({ query: "query($id: UUID!) { notesCollection(filter: { user_id: { eq: $id } }) { edges { node { id body } } } }", variables: { id } }) });
        } else if (location.pathname === "/files") {
          const file = await db.storage.from("private").download(id + "/scan.txt"); show(await file.data?.text());
          await fetch(${JSON.stringify(apiUrl)} + "/storage/v1/object/sign/private/" + id + "/scan.txt?token=signed-0123456789abcdef").then((r) => r.text());
        } else { show((await db.auth.getUser()).data.user.email); await db.from("profiles").select("*"); }
      })();
    </script>`);
  });
  const url = await listen(web);
  const close = (server: Server) => new Promise<void>((resolve) => (server.close(() => resolve()), server.closeAllConnections()));
  return { url, apiUrl, log, people: PEOPLE, close: async () => void (await Promise.all([close(web), close(api)])) };
}

const PEOPLE = {
  a: { ...ananya, id: "11111111-aaaa-4aaa-8aaa-000000000001" },
  b: { ...bilal, id: "22222222-bbbb-4bbb-8bbb-000000000002" },
};
