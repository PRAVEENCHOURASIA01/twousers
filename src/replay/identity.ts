import type { HttpRequest, HttpResponse, Person, Who } from "../types.js";
import type { Limiter } from "../limiter.js";
import { addSecret } from "../secrets.js";
import type { CookieJar } from "./cookies.js";
import { safeDecode } from "../shape.js";
import { send } from "./client.js";

const AUTH_NAME = /^(proxy-)?authorization$|auth|token|csrf|xsrf|session|jwt|api-?key|secret|credential/i;

/** True for headers that say who is asking: Authorization, CSRF tokens and similar, or any header that holds a known secret. */
export function isAuthHeader(name: string, value: string, secrets: ReadonlySet<string>): boolean {
  return AUTH_NAME.test(name) || /^(Bearer|Basic|Token)\s/i.test(value) || secrets.has(value);
}

export interface Prepared {
  request: HttpRequest;
  /** Set when the request can't be sent honestly as this person. */
  problem?: string;
}

/** The headers one person's own browser sent: host, then header name, then its values with the newest last. */
export type SentHeaders = Map<string, Map<string, string[]>>;

/** One person as TwoUsers acts for them: their cookies and their own tokens, never anyone else's. */
export class Identity {
  readonly who: Who;
  readonly person: Person | null;
  readonly jar: CookieJar;
  readonly sent: SentHeaders;
  readonly secrets: Set<string>;
  readonly #limiter: Limiter;

  constructor(options: { who: Who; person: Person | null; jar: CookieJar; sent: SentHeaders; secrets: Set<string>; limiter: Limiter }) {
    this.who = options.who;
    this.person = options.person;
    this.jar = options.jar;
    this.sent = options.sent;
    this.secrets = options.secrets;
    this.#limiter = options.limiter;
  }

  valuesOf(host: string, header: string): string[] {
    return this.sent.get(host)?.get(header) ?? [];
  }

  /** The newest value of a header this person sent, but not one that `others` send too. */
  #own(host: string, name: string, others: Identity[]): string | undefined {
    const values = this.valuesOf(host, name);
    const shared = new Set(others.flatMap((other) => other.valuesOf(host, name)));
    return values.findLast((value) => !shared.has(value)) ?? values.at(-1);
  }

  /**
   * Turns a request recorded from `from` into the same request sent by this person. The address, ids and body stay
   * exactly the same. Every auth-style header gets this person's own value, or the request isn't sent at all.
   */
  prepare(request: HttpRequest, from: Identity, everyone: Identity[]): Prepared {
    const { host } = new URL(request.url);
    const others = everyone.filter((other) => other !== this);
    const headers: Record<string, string> = {};
    let problem: string | undefined;

    for (const [name, value] of Object.entries(request.headers)) {
      if (name === "cookie" || name === "if-none-match" || name === "if-modified-since") continue;
      if (!isAuthHeader(name, value, from.secrets)) {
        headers[name] = value;
        continue;
      }
      // The same value from A and B is a shared key, such as Supabase's public apikey.
      const signedIn = everyone.filter(({ who }) => who !== "n");
      const isShared = signedIn.length > 1 && signedIn.every((identity) => identity.valuesOf(host, name).includes(value));
      if (isShared || (this === from && this.valuesOf(host, name).length === 0)) {
        headers[name] = value;
        continue;
      }
      const twin = from.jar.nameOf(request.url, value);
      const own = (twin && this.jar.get(request.url, twin)) ?? this.#own(host, name, others);
      if (own !== undefined) headers[name] = own;
      else if (this.who !== "n") problem = `I never saw user ${this.who.toUpperCase()}'s own ${name} value for ${host}, so this request can't be sent as them.`;
    }

    if (this !== from) {
      const carried = `${request.url}\n${safeDecode(request.url)}\n${request.body?.toString("utf8") ?? ""}`;
      // Values that both people have are shared keys, not a session.
      const personal = [...from.secrets].filter((secret) => secret.length >= 16 && !everyone.some((other) => other !== from && other.secrets.has(secret)));
      if (personal.some((secret) => carried.includes(secret))) {
        problem = `The request itself carries user ${from.who.toUpperCase()}'s session token, so sending it as someone else would prove nothing.`;
      }
    }
    return { request: { ...request, headers }, ...(problem ? { problem } : {}) };
  }

  /** Sends a prepared request with this person's cookies, and keeps cookies the app rotates. */
  async send(request: HttpRequest): Promise<HttpResponse> {
    for (let attempt = 0; ; attempt++) {
      await this.#limiter.take();
      const cookie = this.jar.header(request.url);
      const { response, setCookie } = await send({ ...request, headers: { ...request.headers, ...(cookie ? { cookie } : {}) } });
      if (setCookie.length > 0) {
        this.jar.store(request.url, setCookie);
        for (const value of this.jar.values()) addSecret(this.secrets, value);
      }
      if ((response.status !== 429 && response.status !== 503) || attempt === 2) return response;
      const wait = Number(response.headers["retry-after"]);
      await new Promise((resolve) => setTimeout(resolve, Math.min(10, Number.isFinite(wait) && wait > 0 ? wait : 1 + attempt) * 1000));
    }
  }

  /** When this person's newest token for a host stops working, in milliseconds since 1970. Infinity if unknown. */
  tokenEnds(): number {
    let ends = Infinity;
    for (const headers of this.sent.values()) {
      const token = headers.get("authorization")?.at(-1)?.replace(/^Bearer\s+/i, "");
      const part = token?.split(".")[1];
      if (!part) continue;
      try {
        const { exp } = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: number };
        if (typeof exp === "number") ends = Math.min(ends, exp * 1000);
      } catch {
        // not a JSON Web Token
      }
    }
    return ends;
  }
}
