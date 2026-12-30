/** The change that is being tested right now. It must end with the original value back in place. */
let unfinished: Promise<unknown> | null = null;

/** Runs something that must not stop halfway, even when the person presses Ctrl+C. */
export async function uninterrupted<T>(work: () => Promise<T>): Promise<T> {
  if (stopping) throw new Interrupted();
  const running = work();
  unfinished = running.catch(() => {});
  try {
    return await running;
  } finally {
    unfinished = null;
  }
}

export class Interrupted extends Error {
  constructor() {
    super("Stopped.");
    this.name = "Interrupted";
  }
}

let stopping = false;

/** On Ctrl+C: waits until a record that was changed for a test is back as it was, then leaves. A second Ctrl+C leaves at once. */
export function handleInterrupts(write: (text: string) => void, exit: (code: number) => void): void {
  const stop = (code: number) => (): void => {
    if (stopping || !unfinished) return exit(code);
    stopping = true;
    write("\n  Stopping. I'm putting back the record I was testing first.\n");
    void unfinished.then(() => exit(code));
  };
  process.on("SIGINT", stop(130));
  process.on("SIGTERM", stop(143));
}
