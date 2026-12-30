/** Spreads requests out so the tested app never gets more than `perSecond` of them. Shared by the whole run. */
export class Limiter {
  readonly #gap: number;
  #next = 0;

  constructor(perSecond: number) {
    this.#gap = 1000 / Math.max(0.1, perSecond);
  }

  async take(): Promise<void> {
    const now = performance.now();
    const at = Math.max(now, this.#next);
    this.#next = at + this.#gap;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }
}
