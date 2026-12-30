interface Cookie {
  name: string;
  value: string;
  domain: string;
  /** True when subdomains may use it too. */
  wide: boolean;
  path: string;
  secure: boolean;
  /** Seconds since 1970, or -1 for the length of the session. */
  expires: number;
}

/** The cookies of one person. Kept apart from everyone else's, and updated when the app rotates them. */
export class CookieJar {
  #cookies: Cookie[] = [];

  constructor(cookies: { name: string; value: string; domain: string; path: string; secure: boolean; expires: number }[] = []) {
    this.replaceAll(cookies);
  }

  replaceAll(cookies: ConstructorParameters<typeof CookieJar>[0] & object): void {
    this.#cookies = cookies.map(({ name, value, domain, path, secure, expires }) => ({ name, value, path, secure, expires, domain: domain.replace(/^\./, "").toLowerCase(), wide: domain.startsWith(".") }));
  }

  #matching(address: string): Cookie[] {
    const url = new URL(address);
    const host = url.hostname.toLowerCase();
    const local = host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";
    return this.#cookies.filter(
      (cookie) =>
        (host === cookie.domain || (cookie.wide && host.endsWith(`.${cookie.domain}`))) &&
        (url.pathname === cookie.path || url.pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`)) &&
        (!cookie.secure || url.protocol === "https:" || local) &&
        (cookie.expires < 0 || cookie.expires > Date.now() / 1000),
    );
  }

  /** The `Cookie` header for an address, or an empty text. */
  header(address: string): string {
    return this.#matching(address).sort((x, y) => y.path.length - x.path.length).map(({ name, value }) => `${name}=${value}`).join("; ");
  }

  get(address: string, name: string): string | undefined {
    return this.#matching(address).find((cookie) => cookie.name === name)?.value;
  }

  /** The name of the cookie that holds this value, for sites that repeat a cookie in a header against forged requests. */
  nameOf(address: string, value: string): string | undefined {
    return this.#matching(address).find((cookie) => cookie.value === value || safeDecode(cookie.value) === value)?.name;
  }

  /** Applies `Set-Cookie` headers from an answer. */
  store(address: string, lines: string[]): void {
    const url = new URL(address);
    for (const line of lines) {
      const [pair = "", ...attributes] = line.split(";").map((part) => part.trim());
      const at = pair.indexOf("=");
      if (at < 1) continue;
      const options = new Map(attributes.map((part) => [part.split("=")[0]!.toLowerCase(), part.slice(part.indexOf("=") + 1)] as const));
      const domain = options.get("domain")?.replace(/^\./, "").toLowerCase();
      if (domain && url.hostname !== domain && !url.hostname.endsWith(`.${domain}`)) continue;
      const maxAge = options.get("max-age");
      const expires = maxAge !== undefined ? Date.now() / 1000 + Number(maxAge) : options.has("expires") ? Date.parse(options.get("expires")!) / 1000 : -1;
      const path = options.get("path");
      const cookie: Cookie = {
        name: pair.slice(0, at),
        value: pair.slice(at + 1),
        domain: domain ?? url.hostname.toLowerCase(),
        wide: domain !== undefined,
        path: path?.startsWith("/") ? path : url.pathname.slice(0, Math.max(1, url.pathname.lastIndexOf("/"))),
        secure: options.has("secure"),
        expires: Number.isNaN(expires) ? -1 : expires,
      };
      this.#cookies = this.#cookies.filter((other) => !(other.name === cookie.name && other.domain === cookie.domain && other.path === cookie.path));
      if (cookie.expires < 0 || cookie.expires > Date.now() / 1000) this.#cookies.push(cookie);
    }
  }

  values(): string[] {
    return this.#cookies.map(({ value }) => value);
  }
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
