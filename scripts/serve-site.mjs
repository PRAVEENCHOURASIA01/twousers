// Serves site/ on this computer with the same headers and clean addresses as in vercel.json: node scripts/serve-site.mjs [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const site = join(dirname(fileURLToPath(import.meta.url)), "../site");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };

export async function serveSite(port = 0) {
  const { headers } = JSON.parse(await readFile(join(site, "vercel.json"), "utf8"));
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    for (const rule of headers) if (new RegExp(`^${rule.source}$`).test(pathname)) for (const { key, value } of rule.headers) response.setHeader(key, value);
    const name = pathname === "/" ? "index.html" : extname(pathname) ? pathname : `${pathname}.html`;
    try {
      const body = await readFile(join(site, normalize(name)));
      response.writeHead(200, { "content-type": TYPES[extname(name)] ?? "application/octet-stream" }).end(body);
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => (server.close(), server.closeAllConnections()) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log((await serveSite(Number(process.argv[2] ?? 4400))).url);
