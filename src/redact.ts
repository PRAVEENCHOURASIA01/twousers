import { signatureParams } from "./judge/signed.js";

const HIDDEN = "[hidden]";

/** Things that look like a key or token, whoever they belong to. */
export const KEY_PATTERNS = [
  /eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g, // JSON Web Tokens
  /\b(sk|pk|rk)_(live|test)_\w{8,}/g, // Stripe
  /\bsk-[\w-]{16,}/g, // OpenAI, Anthropic
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, // AWS
  /\bgh[pousr]_\w{20,}/g, // GitHub
  /\bsb[ps]_[\w-]{16,}/g, // Supabase
  /\bxox[abprs]-[\w-]{10,}/g, // Slack
  /\bAIza[\w-]{30,}/g, // Google
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[^]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(?<=\bBearer\s)[\w.~+/=-]{8,}/gi,
];

/** Rule 7: sessions are secrets. Every text that leaves TwoUsers goes through here first. */
export class Redactor {
  readonly #secrets: string[];

  /** `keep` holds texts the person gave on purpose, such as emails, so an app that uses one as a cookie doesn't blank the report. */
  constructor(secrets: Iterable<string>, keep: string[] = []) {
    const kept = new Set(keep.map((text) => text.toLowerCase()));
    const all = new Set<string>();
    for (const secret of secrets) {
      if (secret.length < 8 || kept.has(secret.toLowerCase())) continue;
      const packed = Buffer.from(secret).toString("base64");
      for (const version of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), packed, packed.replace(/=+$/, "")]) all.add(version);
    }
    this.#secrets = [...all].sort((x, y) => y.length - x.length);
  }

  text(text: string): string {
    let clean = text;
    for (const secret of this.#secrets) if (clean.includes(secret)) clean = clean.split(secret).join(HIDDEN);
    for (const pattern of KEY_PATTERNS) clean = clean.replace(pattern, HIDDEN);
    return clean;
  }

  /** An address without its origin, and without the values that work like a password. */
  address(address: string): string {
    const url = new URL(address);
    for (const name of signatureParams(address)) url.searchParams.set(name, HIDDEN);
    return this.text(safeDecode(url.pathname + url.search));
  }

  /** Cleans every text inside a value. */
  deep<T>(value: T): T {
    if (typeof value === "string") return this.text(value) as T;
    if (Array.isArray(value)) return value.map((item) => this.deep(item)) as T;
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.deep(item)])) as T;
    return value;
  }
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}
