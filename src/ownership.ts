import { randomBytes } from "node:crypto";
import type { HttpResponse } from "./types.js";

export const PROOF_PATH = "/.well-known/twousers.txt";

export class SetupError extends Error {
  /** What the person should do next. */
  readonly next: string;
  constructor(message: string, next: string) {
    super(message);
    this.name = "SetupError";
    this.next = next;
  }
}

/** A random text that only someone who controls the app can put on it. */
export const createProof = (): string => `twousers-${randomBytes(24).toString("hex")}`;

/** Reads an app address from a person or a config file. Refuses anything ambiguous. */
export function parseAppAddress(input: string): URL {
  const text = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new SetupError(`"${input}" isn't a web address.`, "Use something like http://localhost:3000.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SetupError(`"${input}" isn't a web address.`, "It must start with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new SetupError("The app address contains a user name or password.", "Remove everything before the @ sign.");
  }
  return url;
}

/**
 * True for addresses that can only be on this machine: localhost, 127.0.0.1, [::1], *.localhost and *.test.
 * The text must be written exactly like that. `new URL` turns 2130706433 and 0x7f.1 into 127.0.0.1,
 * so the original text is compared too, and those forms need the ownership token like any other host.
 */
export function isLocalAddress(input: string): boolean {
  let url: URL;
  try {
    url = parseAppAddress(input);
  } catch {
    return false;
  }
  const written = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(\[[^\]]*\]|[^/?#:\\]*)/i.exec(input.trim())?.[1]?.toLowerCase();
  const host = url.hostname;
  if (written !== host) return false;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(localhost|test)$/.test(host);
}

/**
 * Rule 1: only apps the person controls. Local addresses work directly. Any other host must serve the
 * token from `npx twousers init`. Runs at the start of every run, and nothing can turn it off.
 */
export async function requireControl(appAddress: string, proof: string | undefined, get: (url: string) => Promise<HttpResponse>): Promise<void> {
  const app = parseAppAddress(appAddress);
  if (isLocalAddress(appAddress)) return;

  const address = `${app.origin}${PROOF_PATH}`;
  if (!proof || !/^twousers-[0-9a-f]{48}$/.test(proof)) {
    throw new SetupError(`${app.host} isn't a local address, and the config has no proof that you control it.`, "Run `npx twousers init` to create one.");
  }
  const { status, body } = await get(address);
  if (status >= 300 && status < 400) {
    throw new SetupError(`${address} sends visitors to another address.`, "The app itself must serve the file, without a redirect.");
  }
  if (status !== 200 || body.toString("utf8").trim() !== proof) {
    throw new SetupError(
      `I couldn't confirm that you control ${app.host}. ${address} ${status === 200 ? "holds a different text" : status === 0 ? "didn't answer" : `answered ${status}`}.`,
      `Make your app serve exactly this text at that address, then run again:\n\n  ${proof}`,
    );
  }
}
