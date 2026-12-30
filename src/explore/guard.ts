import type { HttpRequest } from "../types.js";
import { graphqlOperations } from "../graphql.js";
import { isLocalAddress } from "../ownership.js";
import type { SkipList } from "./skip.js";

export type Decision = { allow: true } | { allow: false; reason: string };

export interface GuardOptions {
  skipList: SkipList;
  /** Addresses from the config that only read, although they use POST. A path, or a full address for another host. */
  readOnlyPosts: string[];
}

const ALLOW: Decision = { allow: true };
const stop = (reason: string): Decision => ({ allow: false, reason });
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const OVERRIDE_HEADERS = ["x-http-method-override", "x-http-method", "x-method-override"];

/**
 * The network guard. Every request the browser wants to send while exploring goes through here,
 * and anything that could change something is stopped before it leaves the browser.
 */
export function decide(request: HttpRequest, { skipList, readOnlyPosts }: GuardOptions): Decision {
  const url = new URL(request.url);

  const override = methodOverride(request, url);
  if (override && !READS.has(override)) return stop(`it asks the server to treat it as ${override}`);

  const risky = skipList.riskyAddress(request.url);
  if (risky) return stop(`its address says "${risky}"`);

  // Checked for GET as well: some servers run a mutation from the address.
  const operations = graphqlOperations(request);
  const change = operations?.find(({ type }) => type !== "query");
  if (change) return stop(`it is a GraphQL ${change.type}`);

  if (READS.has(request.method)) return ALLOW;
  if (request.headers["next-action"]) return stop("it is a Next.js server action");
  if (request.method !== "POST") return stop(`${request.method} requests can change data`);

  if (operations) return ALLOW;
  if (isSessionRefresh(request, url)) return ALLOW;
  if (readOnlyPosts.some((entry) => (entry.startsWith("/") ? url.pathname === entry : url.href.split("?")[0] === entry))) return ALLOW;
  return stop("POST requests can change data");
}

/**
 * WebSockets are blocked, because nobody can tell what a message changes. There is one exception: since version 16, a
 * Next.js page on a development server doesn't start before its reload channel is connected. That channel only carries
 * file names and logs to the development server itself, so it may pass, but only on this computer.
 */
export function isDevelopmentSocket(address: string, app: string): boolean {
  const url = new URL(address);
  return url.host === new URL(app).host && isLocalAddress(app) && /\/_next\/(hmr|webpack-hmr)$/.test(url.pathname);
}

function methodOverride(request: HttpRequest, url: URL): string | null {
  for (const name of OVERRIDE_HEADERS) {
    if (request.headers[name]) return request.headers[name].trim().toUpperCase();
  }
  const inAddress = url.searchParams.get("_method");
  if (inAddress) return inAddress.toUpperCase();
  const inBody = /(?:^|&|")_method"?\s*[=:]\s*"?(\w+)/.exec(request.body?.toString("utf8") ?? "")?.[1];
  return inBody?.toUpperCase() ?? null;
}

/** Requests that sign-in libraries send by themselves to keep a session alive. They change nothing in the app. */
function isSessionRefresh(request: HttpRequest, url: URL): boolean {
  const body = request.body?.toString("utf8") ?? "";
  const grant = url.searchParams.get("grant_type") ?? /"?grant_type"?\s*[=:]\s*"?([\w-]+)/.exec(body)?.[1];
  if (grant) return grant === "refresh_token"; // Supabase, Firebase, Auth0, Keycloak and other OAuth servers
  // Common names for the same thing in apps with their own sign-in. "/orders/refresh" could mean anything, so it isn't one.
  if (/\/(auth|oauth2?|sessions?|tokens?|login|jwt)\/(refresh|refresh[-_]token|token[-_]refresh)\/?$/i.test(url.pathname)) return true;
  if (/^(\/api)?(\/v\d+)?\/(refresh|refresh[-_]token|token[-_]refresh)\/?$/i.test(url.pathname)) return true;
  if (/\/v1\/client\/sessions\/[^/]+\/tokens(\/[^/]+)?$/.test(url.pathname)) return true; // Clerk
  if (/\/v1\/accounts:lookup$/.test(url.pathname)) return true; // Firebase: reads the signed-in user
  const cognito = request.headers["x-amz-target"] ?? "";
  if (/\.(GetUser|GetId|GetCredentialsForIdentity)$/.test(cognito)) return true;
  return /\.InitiateAuth$/.test(cognito) && /"AuthFlow"\s*:\s*"REFRESH_TOKEN(_AUTH)?"/.test(body);
}
