import type { Session } from "./session.js";

const TOKEN_NAME = /token|jwt|secret|session|auth|credential|password|api.?key/i;
const JWT = /[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g;

/** Finds every session value inside a saved session: cookies, tokens in storage, and tokens packed inside other values. */
export function secretsInSession(session: Session | null): Set<string> {
  const secrets = new Set<string>();
  if (!session) return secrets;
  const { cookies, origins } = session.storageState;
  for (const { value } of cookies) addSecret(secrets, value);
  for (const origin of origins) {
    for (const { name, value } of origin.localStorage) collectTokens(secrets, value, name);
    collectTokens(secrets, (origin as { indexedDB?: unknown }).indexedDB, "");
  }
  for (const items of Object.values(session.sessionStorage)) {
    for (const [name, value] of Object.entries(items)) collectTokens(secrets, value, name);
  }
  return secrets;
}

/** Adds a value that is secret as a whole, such as a cookie, plus the tokens packed inside it. */
export function addSecret(secrets: Set<string>, value: string): void {
  const versions = new Set([value, decode(value), value.replace(/^(Bearer|Basic|Token)\s+/i, "")]);
  for (const version of versions) {
    if (version.length >= 8) secrets.add(version);
    collectTokens(secrets, version, "");
    if (/^base64-/.test(version)) collectTokens(secrets, Buffer.from(version.slice(7), "base64").toString("utf8"), "");
  }
}

/** Walks through storage and keeps only what looks like a token, because storage can also hold normal app data. */
function collectTokens(secrets: Set<string>, value: unknown, name: string, depth = 0): void {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (/^\s*[[{"]/.test(value)) {
      try {
        return collectTokens(secrets, JSON.parse(value), name, depth + 1);
      } catch {
        // not JSON
      }
    }
    for (const [token] of value.matchAll(JWT)) if (token.length >= 40) secrets.add(token);
    if (TOKEN_NAME.test(name) && value.length >= 8 && !/\s/.test(value)) secrets.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTokens(secrets, item, name, depth + 1);
  } else if (typeof value === "object") {
    for (const [key, item] of Object.entries(value)) collectTokens(secrets, item, TOKEN_NAME.test(key) ? key : /^(value|v|o|k|\d+)$/.test(key) ? name : key, depth + 1);
  }
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
