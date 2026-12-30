const LEARNING_PAGES = 3;
const FIRST_QUIET = 1200;
const SHORTEST = 250;
const LONGEST = 3000;

/**
 * Decides when a page is finished. Some apps are done at once, others pause before they start, for example while a
 * sign-in library reads its session. So the first pages get more time to open, the longest pause is remembered, and
 * everything after that is given a little more than that pause.
 */
export class Rhythm {
  #pages = 0;
  #opening = false;
  #longestPause = 0;
  #lastActivity = 0;
  /** How often each kind of request was sent since the last page or click. */
  #seen = new Map<string, number>();

  /** A page is about to open, or a control is about to be clicked. */
  begin(now: number, what: "page" | "click"): void {
    this.#opening = what === "page";
    if (this.#opening) this.#pages++;
    this.#seen.clear();
    this.#lastActivity = now;
  }

  /** Returns false for background polling: the third request of the same kind says nothing about the page being ready. */
  started(now: number, kind: string): boolean {
    const count = (this.#seen.get(kind) ?? 0) + 1;
    this.#seen.set(kind, count);
    if (count > 2) return false;
    const pause = now - this.#lastActivity;
    if (count === 1 && pause <= LONGEST) this.#longestPause = Math.max(this.#longestPause, pause);
    this.#lastActivity = now;
    return true;
  }

  finished(now: number): void {
    this.#lastActivity = Math.max(this.#lastActivity, now);
  }

  /** How long nothing may happen before the page counts as finished. */
  get quiet(): number {
    const learned = Math.min(LONGEST, Math.max(SHORTEST, this.#longestPause * 1.5 + 100));
    return this.#opening && this.#pages <= LEARNING_PAGES ? Math.max(FIRST_QUIET, learned) : learned;
  }

  isQuiet(now: number): boolean {
    return now - this.#lastActivity >= this.quiet;
  }
}
