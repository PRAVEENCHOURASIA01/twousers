import type { Exchange, HttpRequest } from "../types.js";
import { identityCandidates, names, provesIdentity, type IdentityAnswers } from "../judge/identity.js";
import { requestKey } from "../shape.js";
import type { Identity } from "./identity.js";

/** Rule 4: a broken test is never a pass. Thrown whenever A and B can't be proven to be two signed-in people. */
export class InvalidRun extends Error {
  readonly next: string;
  constructor(message: string, next: string) {
    super(message);
    this.name = "InvalidRun";
    this.next = next;
  }
}

const TRIES = 12;

interface IdentityProof {
  request: HttpRequest;
  /** Whether the other person's browser sent the same request while exploring. */
  otherReachedIt: boolean;
}

export interface WhoOptions {
  a: Identity;
  b: Identity;
  visitor: Identity;
  recordedByA: Exchange[];
  recordedByB: Exchange[];
  /** An address from the config that tells who is signed in. */
  whoami: string | undefined;
}

/** Section 5a. Finds one answer for each person that proves who they are, and repeats it to be sure it works now. */
export class WhoIsWho {
  readonly #options: WhoOptions;
  readonly #proofs = new Map<Identity, IdentityProof>();

  constructor(options: WhoOptions) {
    this.#options = options;
  }

  /** Finds the proofs. Throws `InvalidRun` with a helpful reason when either person can't be proven. */
  async establish(): Promise<void> {
    const { a, b, recordedByA, recordedByB } = this.#options;
    await this.#find(a, b, recordedByA, recordedByB);
    await this.#find(b, a, recordedByB, recordedByA);
  }

  async #find(self: Identity, other: Identity, recorded: Exchange[], recordedByOther: Exchange[]): Promise<void> {
    const [person, otherPerson] = [self.person!, other.person!];
    const reached = new Set(recordedByOther.map(({ request }) => requestKey(request)));
    const candidates = this.#options.whoami ? [this.#whoamiRequest(self)] : identityCandidates(person, otherPerson, recorded).slice(0, TRIES).map(({ request }) => request);
    let sameAccount = false;
    for (const request of candidates) {
      const proof = { request, otherReachedIt: reached.has(requestKey(request)) };
      const answers = await this.#ask(self, other, proof);
      if (!answers) continue;
      if (provesIdentity(person, otherPerson, request, answers)) {
        this.#proofs.set(self, proof);
        return;
      }
      // Both browsers sent this by themselves, and both are told they are this person.
      sameAccount ||= proof.otherReachedIt && names(person, request, answers.self) && names(person, request, answers.other) && !names(person, request, answers.signedOut);
    }
    throw this.#explain(self, other, recorded, candidates.length, sameAccount);
  }

  async #ask(self: Identity, other: Identity, { request, otherReachedIt }: IdentityProof): Promise<IdentityAnswers | null> {
    const everyone = [this.#options.a, this.#options.b];
    const [mine, theirs, nobody] = [self, other, this.#options.visitor].map((identity) => identity.prepare(request, self, everyone));
    if (mine!.problem) return null;
    const [answer, signedOut, asOther] = await Promise.all([self.send(mine!.request), this.#options.visitor.send(nobody!.request), other.send(theirs!.request)]);
    return { self: answer, signedOut, other: asOther, otherReachedIt };
  }

  #whoamiRequest(identity: Identity): HttpRequest {
    const url = this.#options.whoami!;
    const { host } = new URL(url);
    const headers: Record<string, string> = { accept: "application/json, text/html;q=0.9, */*;q=0.8" };
    for (const [name, values] of identity.sent.get(host) ?? []) if (/authorization|token|api-?key/i.test(name)) headers[name] = values.at(-1)!;
    return { method: "GET", url, headers, body: null };
  }

  /** The requests that proved who is who, for `verify` to use again. */
  proofOf(identity: Identity): HttpRequest | undefined {
    return this.#proofs.get(identity)?.request;
  }

  /** True when both people can still be proven right now. */
  async stillTrue(): Promise<boolean> {
    const { a, b } = this.#options;
    const checks = [[a, b], [b, a]].map(async ([self, other]) => {
      const proof = this.#proofs.get(self!);
      const answers = proof && (await this.#ask(self!, other!, proof));
      return !!answers && provesIdentity(self!.person!, other!.person!, proof.request, answers);
    });
    return (await Promise.all(checks)).every(Boolean);
  }

  #explain(self: Identity, other: Identity, recorded: Exchange[], candidates: number, sameAccount: boolean): InvalidRun {
    const name = `user ${self.who.toUpperCase()}`;
    const { email } = self.person!;
    const wrongPerson = (identity: Identity, seen: string): InvalidRun =>
      new InvalidRun(
        `The browser for user ${identity.who.toUpperCase()} seems to be signed in as ${seen}, not ${identity.person!.email}.`,
        `Both sessions must belong to different people. Run \`npx twousers login ${identity.who}\` and sign in as ${identity.person!.email}.`,
      );
    if (sameAccount) return wrongPerson(other, email);
    if (candidates === 0 && identityCandidates(other.person!, self.person!, recorded).length > 0) return wrongPerson(self, other.person!.email);
    if (candidates > 0) {
      return new InvalidRun(
        `I couldn't prove that ${name} (${email}) is signed in. Their session may have ended.`,
        `Run \`npx twousers login ${self.who}\` to sign in again, then \`npx twousers run\`.`,
      );
    }
    const paths = [...new Set(recorded.map(({ page }) => page))].filter((page) => page !== undefined).length;
    return new InvalidRun(
      `I opened ${paths} ${paths === 1 ? "page" : "pages"} and read ${recorded.length} ${recorded.length === 1 ? "answer" : "answers"} as ${name}, but never saw ${email} or their user id in one that needs a sign-in. So I can't tell who is who.`,
      `Check that the email in twousers.config.json is right and run \`npx twousers login ${self.who}\` again. If your app never shows it, add a "whoami" address that returns the signed-in person, such as "/api/me".`,
    );
  }
}
