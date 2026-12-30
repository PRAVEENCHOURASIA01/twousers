import { randomBytes } from "node:crypto";
import type { Exchange, HttpRequest, HttpResponse, Person } from "../types.js";
import { graphqlOperations } from "../graphql.js";
import { isSuccess, judge, type Evidence, type Verdict } from "../judge/judge.js";
import { names } from "../judge/identity.js";
import { findProof } from "../judge/proof.js";
import { read } from "../judge/read.js";
import { requestKey, shapeOfRequest } from "../shape.js";
import type { Identity } from "./identity.js";
import { InvalidRun, type WhoIsWho } from "./who.js";

const PER_SHAPE = 3;
const STATIC_TYPES = /javascript|text\/css|font|image\/x-icon/;
/** A test sends at most six requests, so this keeps fewer than 50 between two identity checks. */
const TESTS_PER_CHECK = 8;

export interface ReadTest {
  key: string;
  shape: string;
  request: HttpRequest;
  page: string | undefined;
}

export interface ReadResult extends ReadTest {
  outcome: Verdict;
  asA: HttpResponse;
  asB: HttpResponse;
}

export interface Candidates {
  tests: ReadTest[];
  /** Requests of the same shape beyond the first few. */
  leftOut: number;
}

/** Chooses which of A's recorded requests to repeat: successful reads on hosts that may be tested. */
export function chooseReads(a: Identity, recorded: Exchange[], mayTest: (host: string) => boolean): Candidates {
  const best = new Map<string, Exchange>();
  for (const exchange of recorded) {
    const { request, response } = exchange;
    if (!isSuccess(response) && response.status !== 304) continue;
    if (!mayTest(new URL(request.url).host)) continue;
    const isRead = request.method === "GET" || (request.method === "POST" && !isRefresh(request));
    if (!isRead) continue;
    // Scripts, styles and fonts are the same for everyone, unless they hold A's details.
    if (STATIC_TYPES.test(response.headers["content-type"] ?? "") && findProof(a.person!, request, read(response)).length === 0) continue;
    const key = requestKey(request);
    const known = best.get(key);
    if (!known || tellsMore(exchange, known, a.person!)) best.set(key, exchange);
  }
  const tests = new Map([...best].map(([key, { request, page }]) => [key, { key, shape: shapeOfRequest(request), request, page }]));
  const perShape = new Map<string, number>();
  const all = [...tests.values()].sort((x, y) => (x.key < y.key ? -1 : 1));
  const chosen = all.filter(({ shape }) => {
    const count = (perShape.get(shape) ?? 0) + 1;
    perShape.set(shape, count);
    return count <= PER_SHAPE;
  });
  return { tests: chosen, leftOut: all.length - chosen.length };
}

/**
 * The same address is often asked for more than once. Next.js, for example, first loads a preview of a page without its
 * data, and repeating only that would miss a leak. So the version that shows the most about A is the one to repeat.
 */
function tellsMore(x: Exchange, y: Exchange, person: Person): boolean {
  const rank = ({ request, response, resourceType }: Exchange): number[] => [
    findProof(person, request, read(response)).length,
    /prefetch/.test(`${Object.keys(request.headers).join()} ${request.headers["purpose"]} ${request.headers["sec-purpose"]}`) ? 0 : 1,
    resourceType === "document" ? 1 : 0,
    response.body.length,
  ];
  const [first, second] = [rank(x), rank(y)];
  const at = first.findIndex((value, index) => value !== second[index]);
  return at >= 0 && first[at]! > second[at]!;
}

/** Repeating a session refresh could end the session, so those are never tests. Only GraphQL and listed reads are left. */
function isRefresh(request: HttpRequest): boolean {
  if (graphqlOperations(request) !== null) return false;
  return /refresh|\/tokens?(\/|$)|accounts:lookup/i.test(new URL(request.url).pathname) || /refresh_token/.test(`${request.url} ${request.body?.toString("utf8") ?? ""}`);
}

export interface ReadContext {
  a: Identity;
  b: Identity;
  visitor: Identity;
  who: WhoIsWho;
  reachedByB: ReadonlySet<string>;
  reachedByVisitor: ReadonlySet<string>;
  seenByOthers: ReadonlySet<string>;
  /** Signs both people in again from their open browsers, for example after a token ran out. */
  refresh: () => Promise<void>;
  parallel: number;
  onProgress?: (done: number, total: number) => void;
}

/** Runs all read tests in small groups, and only keeps a group's results when A and B were both still proven after it. */
export async function testReads(tests: ReadTest[], context: ReadContext): Promise<ReadResult[]> {
  const { who, onProgress } = context;
  const results: ReadResult[] = [];
  let size = TESTS_PER_CHECK;
  let failures = 0;
  while (results.length < tests.length) {
    await renewTokens(context);
    const batch = tests.slice(results.length, results.length + size);
    let done = results.length;
    const answers = await inParallel(batch, context.parallel, async (test) => {
      const result = await testOne(test, context);
      onProgress?.(++done, tests.length);
      return result;
    });
    if (await who.stillTrue()) {
      results.push(...answers);
      failures = 0;
      continue;
    }
    // A session ended somewhere in this group, so every "protected" in it is worthless. Sign in again from the
    // open browsers and repeat the group in smaller parts, in case tokens run out faster than a group takes.
    const signInAgain = async (): Promise<boolean> => (await context.refresh(), who.stillTrue());
    const again = (await signInAgain()) || (await signInAgain());
    if (!again || ++failures > 5) {
      throw new InvalidRun(
        `User A or user B stopped being signed in while testing${again ? "" : ", and their browser couldn't sign in again by itself"}.`,
        "Run `npx twousers login a` and `npx twousers login b`, then run again.",
      );
    }
    size = Math.max(1, Math.floor(size / 2));
  }
  return results;
}

/** Sign-in libraries only replace a token when it is nearly over. When little time is left, wait for the new one. */
export async function renewTokens({ a, b, refresh }: Pick<ReadContext, "a" | "b" | "refresh">): Promise<void> {
  const left = Math.min(a.tokenEnds(), b.tokenEnds()) - Date.now();
  if (left > 5000) return;
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, left) + 50));
  await refresh();
}

export async function testOne(test: ReadTest, context: ReadContext): Promise<ReadResult> {
  const { a, b, visitor } = context;
  const everyone = [a, b];
  const as = async (identity: Identity, request: HttpRequest): Promise<{ response: HttpResponse; problem?: string }> => {
    const prepared = identity.prepare(request, a, everyone);
    if (prepared.problem) return { response: { status: 0, headers: {}, body: Buffer.alloc(0) }, problem: prepared.problem };
    return { response: await identity.send(prepared.request) };
  };

  let { request } = test;
  let first = (await as(a, request)).response;
  if (mixedUp(first, request, a, b)) {
    // A got B's details: a shared cache already holds B's answer. Start again at a fresh address, so A fills it.
    request = withRandomValue(request);
    first = (await as(a, request)).response;
  }
  const second = (await as(a, request)).response;
  const { response: asB, problem } = await as(b, request);

  const evidence: Evidence = {
    request,
    a: [first, second],
    b: asB,
    reachedByB: context.reachedByB.has(test.key),
    reachedByVisitor: context.reachedByVisitor.has(test.key),
    seenByOthers: context.seenByOthers,
    ...(problem ? { problem } : {}),
  };
  for (;;) {
    const outcome = judge(evidence, a.person!, b.person!);
    if ("kind" in outcome) return { ...test, outcome, asA: second, asB };
    if (outcome.need === "signed-out") evidence.signedOut = (await as(visitor, request)).response;
    else evidence.freshAsB = (await as(b, withRandomValue(request))).response;
  }
}

function mixedUp(answer: HttpResponse, request: HttpRequest, a: Identity, b: Identity): boolean {
  return request.method === "GET" && !names(a.person!, request, answer) && names(b.person!, request, answer);
}

function withRandomValue(request: HttpRequest): HttpRequest {
  const url = new URL(request.url);
  url.searchParams.set("twousers", randomBytes(6).toString("hex"));
  return { ...request, url: url.href };
}

export async function inParallel<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
