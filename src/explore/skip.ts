/** Splits `signOut`, `sign-out` and `sign_out` into the same words, in lower case. */
export function words(text: string): string {
  return text
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim();
}

/** What a link or button must not say: signing out, deleting, paying, sending, inviting, cancelling, revoking, resetting. */
const RISKY = [
  "log ?out", "sign ?out", "log ?off", "sign ?off", "end session", "switch account",
  "delete", "remove", "erase", "destroy", "discard", "purge", "wipe", "trash", "archive", "clear all", "deactivate", "close account", "leave",
  "pay", "pay now", "check ?out", "buy", "purchase", "place order", "order now", "subscribe", "upgrade", "donate", "transfer", "withdraw", "refund",
  "send", "resend", "submit", "publish", "invite", "reply",
  "cancel", "unsubscribe", "revoke", "reset", "block", "ban", "approve", "reject",
];

/** Words that make even a plain GET dangerous, such as `GET /logout`. Kept short so normal reads still work. */
const RISKY_ADDRESS = ["log ?out", "sign ?out", "log ?off", "sign ?off", "delete", "destroy", "remove", "revoke", "cancel", "unsubscribe", "deactivate"];
const ACTION_PARAMS = /^(action|do|op|cmd|command|task|event|_method|method)$/i;
const STATIC_FILE = /\.(m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico|webmanifest)$/i;

const pattern = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(${list.join("|")})(?![\\p{L}\\p{N}])`, "u");
const escape = (text: string) => words(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface SkipList {
  /** Returns the word that makes this link or button risky, or null. */
  risky(control: { text: string; address?: string | null }): string | null;
  /** Returns the word that makes a request to this address risky even as a GET, or null. */
  riskyAddress(address: string): string | null;
}

export function createSkipList(extraWords: string[] = []): SkipList {
  const extra = extraWords.map(escape).filter(Boolean);
  const inText = pattern([...RISKY, ...extra]);
  const inAddress = pattern([...RISKY_ADDRESS, ...extra]);

  const addressWords = (address: string): string => {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return words(address);
    }
    const params = [...url.searchParams].map(([name, value]) => (value === "" ? name : ACTION_PARAMS.test(name) ? value : ""));
    // A slash separates words that don't belong together, so `/sign/out-of-office` isn't "sign out".
    return [...decode(url.pathname).split("/"), ...params].map(words).filter(Boolean).join(" / ");
  };

  return {
    risky({ text, address }) {
      return inText.exec(words(text))?.[1] ?? (address ? (inText.exec(addressWords(address))?.[1] ?? null) : null);
    },
    riskyAddress(address) {
      if (STATIC_FILE.test(new URL(address).pathname)) return null;
      return inAddress.exec(addressWords(address))?.[1] ?? null;
    },
  };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
