import type { HttpRequest, HttpResponse, Person } from "../types.js";
import { graphqlOperations } from "../graphql.js";
import { findProof, sentInRequest, type Proof } from "./proof.js";
import { read } from "./read.js";
import { isSignedLink } from "./signed.js";

export type Verdict =
  | { kind: "could-not-test"; reason: string }
  | { kind: "protected" }
  | { kind: "public"; showsSecret: boolean }
  | { kind: "signed-link" }
  | { kind: "leak"; proof: Proof[]; noSignIn: boolean; sharedCache: boolean }
  | { kind: "shared" }
  | { kind: "please-check"; proof: Proof[]; values: string[] }
  | { kind: "nothing-leaked" };

/** The judge asks for one more answer only when it needs it. */
export type Need = { need: "signed-out" | "fresh-as-b" };

export interface Evidence {
  request: HttpRequest;
  /** A's own request, repeated twice as A. */
  a: [HttpResponse, HttpResponse];
  /** The same request as B. */
  b: HttpResponse;
  /** The same request with no sign-in. */
  signedOut?: HttpResponse;
  /** As B again, with a random extra query value so a shared cache can't answer. */
  freshAsB?: HttpResponse;
  reachedByB: boolean;
  reachedByVisitor: boolean;
  /** Values B or the visitor saw while exploring. See `valuesSeen`. */
  seenByOthers: ReadonlySet<string>;
  /** Set when the request could not be sent properly as B, for example because B's own token was never seen. */
  problem?: string;
}

interface Case {
  evidence: Evidence;
  a: Person;
  b: Person;
}

type Rule = (input: Case) => Verdict | Need | null;

/** Section 5c. The order matters: each rule relies on the ones before it. */
export const RULES: readonly Rule[] = [
  ownRepeatFails,
  otherPersonIsRefused,
  visitorReachedIt,
  addressCarriesSignature,
  proofOfOwnership,
  valuesOnlyOwnerHadSeen,
];

export function judge(evidence: Evidence, a: Person, b: Person): Verdict | Need {
  for (const rule of RULES) {
    const verdict = rule({ evidence, a, b });
    if (verdict) return verdict;
  }
  return { kind: "nothing-leaked" };
}

/** 1. If A can't repeat A's own request, the test itself is broken and proves nothing. */
function ownRepeatFails({ evidence }: Case): Verdict | null {
  if (evidence.problem) return { kind: "could-not-test", reason: evidence.problem };
  const failed = evidence.a.find((answer) => !isSuccess(answer) || isGraphqlFailure(evidence.request, answer));
  if (failed) return { kind: "could-not-test", reason: `User A's own request ${describeFailure(failed)} when it was repeated.` };
  const { b } = evidence;
  // No answer, "slow down" and "try later" say nothing about whether B is allowed.
  if (b.status === 0 || b.status === 429 || (b.status >= 502 && b.status <= 504)) {
    return { kind: "could-not-test", reason: `The request as user B ${describeFailure(b)}.` };
  }
  return null;
}

/** 2. The app refused B, or sent B somewhere else. */
function otherPersonIsRefused({ evidence }: Case): Verdict | null {
  return isSuccess(evidence.b) ? null : { kind: "protected" };
}

/** 3. A signed-out visitor got here by following links, so it is meant to be public. */
function visitorReachedIt({ evidence, a }: Case): Verdict | null {
  if (!evidence.reachedByVisitor) return null;
  const proof = findProof(a, evidence.request, read(evidence.b));
  return { kind: "public", showsSecret: proof.some(({ kind }) => kind === "secret") };
}

/** 4. The link itself is the key, as with S3, Google Cloud and Supabase signed links. */
function addressCarriesSignature({ evidence }: Case): Verdict | null {
  return isSignedLink(evidence.request.url) ? { kind: "signed-link" } : null;
}

/** 5. A's secret text, email or id came back to B, and it wasn't already in the request. */
function proofOfOwnership({ evidence, a, b }: Case): Verdict | Need | null {
  const { request, reachedByB, signedOut, freshAsB } = evidence;
  const inA = evidence.a.flatMap((answer) => findProof(a, request, read(answer)));
  const proof = findProof(a, request, read(evidence.b)).filter(({ kind, value }) => inA.some((other) => other.kind === kind && other.value === value));
  if (proof.length === 0) return null;

  const leak = (sharedCache: boolean): Verdict | Need => {
    if (!signedOut) return { need: "signed-out" };
    const noSignIn = isSuccess(signedOut) && findProof(a, request, read(signedOut)).length > 0;
    return { kind: "leak", proof, noSignIn, sharedCache };
  };

  if (!reachedByB) return leak(false);
  if (proof.some(({ kind }) => kind === "secret")) return leak(false);

  if (!freshAsB) return { need: "fresh-as-b" };
  if (isSuccess(freshAsB) && findProof(a, request, read(freshAsB)).length === 0) return leak(true);

  const showsBToo = findProof(b, request, read(evidence.b)).length > 0;
  return showsBToo ? { kind: "shared" } : { kind: "please-check", proof, values: [] };
}

/** 6. No proof, but B received values that nobody except A had seen. A person should look at these. */
function valuesOnlyOwnerHadSeen({ evidence }: Case): Verdict | null {
  const { request, a, b, seenByOthers } = evidence;
  const sent = sentInRequest(request);
  const [first, second] = [read(a[0]).values, read(a[1]).values];
  const values = [...read(b).values].filter((value) => {
    const changesEveryTime = !first.has(value) || !second.has(value);
    return !changesEveryTime && !sent.includesText(value) && !seenByOthers.has(value) && !seenByOthers.has(sent.mask(value));
  });
  return values.length ? { kind: "please-check", proof: [], values: values.sort((x, y) => y.length - x.length || (x < y ? -1 : 1)) } : null;
}

export function isSuccess({ status }: HttpResponse): boolean {
  return status >= 200 && status < 300;
}

/** GraphQL servers answer 200 even when the only field asked for failed. */
function isGraphqlFailure(request: HttpRequest, response: HttpResponse): boolean {
  if (!graphqlOperations(request)) return false;
  const answer = read(response).json as { data?: Record<string, unknown> | null; errors?: unknown[] } | undefined;
  return !!answer?.errors?.length && Object.values(answer.data ?? {}).every((value) => value === null);
}

function describeFailure({ status }: HttpResponse): string {
  if (status === 0) return "got no answer";
  if (isSuccess({ status } as HttpResponse)) return "answered with an error";
  return `answered ${status}`;
}
