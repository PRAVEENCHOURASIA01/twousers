import { KEY_PATTERNS } from "../redact.js";

const NAMED_SECRET = /((?:pass(?:word|wd|phrase)?|pwd|secret|token|api_?key|private_?key|access_?key|signing_?key|credentials?|dsn|connection_?string)\w*["'\]]?\s*(?::\s*\w+\s*)?[:=]\s*)(["'`])((?:\\.|(?!\2)[^\\\n]){3,})\2/gi;
const URL_PASSWORD = /(\b\w+:\/\/[^\s:@/"'`]*:)([^\s@/"'`]+)(@)/g;
const LONG_TEXT = /(["'`])([A-Za-z0-9+/_=-]{24,})\1/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]*\w/g;

/** Takes keys, passwords and email addresses out of code before anybody else sees it. */
export class Scrubber {
  readonly #known: string[];
  readonly #values: string[] = [];

  /** `known` holds this computer's own session values, in case one was pasted into the code. */
  constructor(known: Iterable<string> = []) {
    this.#known = [...known].filter((value) => value.length >= 8).sort((x, y) => y.length - x.length);
  }

  get removed(): number {
    return this.#values.length;
  }

  scrub(text: string): string {
    let clean = text;
    for (const value of this.#known) clean = clean.split(value).join(clean.includes(value) ? this.#hide(value) : value);
    clean = clean.replace(NAMED_SECRET, (all, start: string, quote: string, value: string) => (/^\$\{[^}]*\}$|^\[removed \d+\]$/.test(value) ? all : `${start}${quote}${this.#hide(value)}${quote}`));
    clean = clean.replace(URL_PASSWORD, (_, start: string, value: string, end: string) => `${start}${this.#hide(value)}${end}`);
    for (const pattern of KEY_PATTERNS) clean = clean.replace(pattern, (value) => this.#hide(value));
    clean = clean.replace(LONG_TEXT, (all, quote: string, value: string) => (looksRandom(value) ? `${quote}${this.#hide(value)}${quote}` : all));
    return clean.replace(EMAIL, (value) => this.#hide(value));
  }

  restore(text: string): string {
    return text.replace(/\[removed (\d+)\]/g, (all, number: string) => this.#values[Number(number) - 1] ?? all);
  }

  /** The same value always gets the same number. */
  #hide(value: string): string {
    const known = this.#values.indexOf(value);
    return `[removed ${known >= 0 ? known + 1 : this.#values.push(value)}]`;
  }
}

/** Random keys use many different characters. Names such as `components-notes-editor-toolbar` repeat a few. */
function looksRandom(value: string): boolean {
  if (!/\d/.test(value) || !/[A-Za-z]/.test(value)) return false;
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  const entropy = [...counts.values()].reduce((sum, count) => sum - (count / value.length) * Math.log2(count / value.length), 0);
  return entropy > 3.6;
}
