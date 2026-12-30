import { request as httpRequest, Agent as HttpAgent } from "node:http";
import { request as httpsRequest, Agent as HttpsAgent } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import type { HttpRequest, HttpResponse } from "../types.js";
import { isLocalAddress } from "../ownership.js";
import { MAX_BODY } from "../explore/recorder.js";

const httpAgent = new HttpAgent({ keepAlive: true, maxSockets: 16 });
const httpsAgent = new HttpsAgent({ keepAlive: true, maxSockets: 16 });
const localHttpsAgent = new HttpsAgent({ keepAlive: true, maxSockets: 16, rejectUnauthorized: false });

export interface RawAnswer {
  response: HttpResponse;
  setCookie: string[];
}

const NO_ANSWER: RawAnswer = { response: { status: 0, headers: {}, body: Buffer.alloc(0) }, setCookie: [] };

/** Sends one request exactly as given. It never follows redirects, and a failure becomes status 0. */
export function send(request: HttpRequest, timeout = 15_000): Promise<RawAnswer> {
  const url = new URL(request.url);
  const secure = url.protocol === "https:";
  const local = isLocalAddress(url.origin);
  return new Promise((resolve) => {
    const outgoing = (secure ? httpsRequest : httpRequest)(
      {
        method: request.method,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || (secure ? 443 : 80),
        path: url.pathname + url.search,
        headers: { ...request.headers, host: url.host, "accept-encoding": "identity", ...(request.body ? { "content-length": request.body.length } : {}) },
        agent: secure ? (local ? localHttpsAgent : httpsAgent) : httpAgent,
        // Browsers always send *.localhost to this machine. The system's own lookup may not know those names.
        ...(url.hostname.endsWith(".localhost") ? { hostname: "localhost", servername: url.hostname } : {}),
        timeout,
      },
      (incoming) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let finished = false;
        const finish = (truncated: boolean): void => {
          if (finished) return;
          finished = true;
          clearTimeout(cutOff);
          const headers = Object.fromEntries(Object.entries(incoming.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : (value ?? "")]));
          const body = decompress(Buffer.concat(chunks), headers["content-encoding"] ?? "").subarray(0, MAX_BODY);
          resolve({ response: { status: incoming.statusCode ?? 0, headers, body, ...(truncated ? { truncated } : {}) }, setCookie: incoming.headers["set-cookie"] ?? [] });
          if (truncated) incoming.destroy();
        };
        // Event streams never end by themselves, so a short look is enough.
        const cutOff = setTimeout(() => finish(true), (incoming.headers["content-type"] ?? "").includes("event-stream") ? 1500 : timeout);
        incoming.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > MAX_BODY) finish(true);
        });
        incoming.on("end", () => finish(false));
        incoming.on("error", () => (finished ? undefined : resolve(NO_ANSWER)));
      },
    );
    outgoing.on("timeout", () => outgoing.destroy(new Error("timeout")));
    outgoing.on("error", () => resolve(NO_ANSWER));
    outgoing.end(request.body ?? undefined);
  });
}

function decompress(body: Buffer, encoding: string): Buffer {
  try {
    if (/gzip/.test(encoding)) return gunzipSync(body);
    if (/br/.test(encoding)) return brotliDecompressSync(body);
    if (/deflate/.test(encoding)) return inflateSync(body);
  } catch {
    // Cut-off or mislabelled bodies are kept as they are.
  }
  return body;
}
