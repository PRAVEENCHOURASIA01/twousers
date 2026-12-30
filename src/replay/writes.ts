import { randomBytes } from "node:crypto";
import type { Exchange, HttpRequest, HttpResponse } from "../types.js";
import type { Stopped } from "../explore/recorder.js";
import { isSuccess } from "../judge/judge.js";
import { read } from "../judge/read.js";
import { judgeWrite, type WriteEvidence, type WriteVerdict } from "../judge/writes.js";
import { requestKey, shapeOfRequest, shapeOfUrl } from "../shape.js";
import { words } from "../explore/skip.js";
import { uninterrupted } from "../interrupt.js";
import type { Identity } from "./identity.js";
import { renewTokens } from "./reads.js";
import { InvalidRun, type WhoIsWho } from "./who.js";

const PER_SHAPE = 3;
/** Section 6: never test changes about money, invitations, messages, passwords, emails or permissions. */
const NEVER = /(?<!\p{L})(pay|payments?|billing|cards?|invoices?|checkout|subscriptions?|plans?|price|amount|invites?|invitations?|messages?|chats?|e ?mails?|send|notify|notifications?|passwords?|passcode|pin|otp|mfa|roles?|permissions?|admin|access|scopes?|grants?|members?|shares?|tokens?|secrets?|keys?|webhooks?|phone)(?!\p{L})/u;
const TEXT_FIELDS = ["title", "name", "text", "body", "content", "description", "note", "notes", "bio", "about", "summary", "label", "subject", "comment", "caption"];

export interface WriteTest {
  key: string;
  shape: string;
  request: HttpRequest;
  page: string;
}

export interface WriteResult extends WriteTest {
  outcome: WriteVerdict;
  field: string | null;
  original: string | null;
  marker: string | null;
  /** How the app answered user B. On its own this proves nothing. */
  statusForB: number | null;
  /** False when something was changed and the original value could not be put back. */
  restored: boolean;
}

export interface WriteCandidates {
  tests: WriteTest[];
  /** Changes left alone on purpose, by shape. */
  leftAlone: string[];
}

/** Chooses which stopped requests may be tried as B: only PATCH and PUT, and never the sensitive kinds. */
export function chooseWrites(stopped: Stopped[], mayTest: (host: string) => boolean): WriteCandidates {
  const tests = new Map<string, WriteTest>();
  const leftAlone = new Set<string>();
  const perShape = new Map<string, number>();
  for (const { request, page, reason } of stopped) {
    if (!mayTest(new URL(request.url).host)) continue;
    const shape = `${request.method} ${shapeOfUrl(request.url)}`;
    const allowed = (request.method === "PATCH" || request.method === "PUT") && reason === `${request.method} requests can change data`;
    if (!allowed || NEVER.test(words(new URL(request.url).pathname)) || NEVER.test(bodyKeys(request).map(words).join(" / "))) {
      leftAlone.add(shapeOfRequest(request));
      continue;
    }
    const key = `${request.method} ${request.url}`;
    const count = perShape.get(shape) ?? 0;
    if (tests.has(key) || count >= PER_SHAPE) continue;
    perShape.set(shape, count + 1);
    tests.set(key, { key, shape, request, page });
  }
  return { tests: [...tests.values()].sort((x, y) => (x.key < y.key ? -1 : 1)), leftAlone: [...leftAlone].sort() };
}

type Body = Record<string, unknown>;

function parseBody(request: HttpRequest): { value: Body; form: boolean } | null {
  const text = request.body?.toString("utf8") ?? "";
  if ((request.headers["content-type"] ?? "").includes("x-www-form-urlencoded")) return { value: Object.fromEntries(new URLSearchParams(text)), form: true };
  try {
    const value = JSON.parse(text) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value) ? { value: value as Body, form: false } : null;
  } catch {
    return null;
  }
}

const bodyKeys = (request: HttpRequest): string[] => Object.keys(parseBody(request)?.value ?? {});

/** The one text field to change. Known text names first, then anything that reads like a sentence. */
function chooseField(body: Body): string | null {
  const texts = Object.entries(body).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  const known = TEXT_FIELDS.find((name) => texts.some(([key]) => key.toLowerCase() === name));
  if (known) return texts.find(([key]) => key.toLowerCase() === known)![0];
  return texts.find(([, value]) => /\p{L}+\s+\p{L}+/u.test(value))?.[0] ?? null;
}

function withField(request: HttpRequest, field: string, value: string): HttpRequest {
  const { value: body, form } = parseBody(request)!;
  const changed = { ...body, [field]: value };
  return { ...request, body: Buffer.from(form ? new URLSearchParams(changed as Record<string, string>).toString() : JSON.stringify(changed)) };
}

export interface WriteContext {
  a: Identity;
  b: Identity;
  /** What A saw while exploring, used to find where a change can be read back. */
  recordedByA: Exchange[];
  /** Renews both sessions from their open browsers. */
  refresh: () => Promise<void>;
}

/** What a person must be told when a record isn't as it was. */
export const notPutBack = ({ field, request, original }: WriteResult): string => `I changed "${field}" at ${new URL(request.url).pathname} and could not put it back. It was "${original}". Please correct it by hand.`;

/**
 * Tries the changes one after another. A change that was seen is proven. But "refused" only counts when both people were
 * still signed in afterwards, because an ended session is refused as well. Then the sessions are renewed and it is tried again.
 */
export async function testChanges(tests: WriteTest[], context: WriteContext & { who: Pick<WhoIsWho, "stillTrue">; onProgress?: (done: number) => void }): Promise<WriteResult[]> {
  const results: WriteResult[] = [];
  for (const test of tests) {
    context.onProgress?.(results.length);
    for (let attempt = 1; ; attempt++) {
      await renewTokens(context);
      const result = await uninterrupted(() => testWrite(test, context));
      if (result.outcome.kind === "write-leak" || !result.restored || (await context.who.stillTrue())) {
        results.push(result);
        break;
      }
      if (attempt === 3) throw new InvalidRun("User A or user B stopped being signed in while testing changes.", "Run `npx twousers login a` and `npx twousers login b`, then run again.");
      await context.refresh();
    }
  }
  return results;
}

/** Tries one change as B, reads the record again as A, and puts the original value back. */
export async function testWrite(test: WriteTest, { a, b, recordedByA, refresh }: WriteContext): Promise<WriteResult> {
  const everyone = [a, b];
  const sendAs = async (identity: Identity, request: HttpRequest): Promise<HttpResponse | null> => {
    const prepared = identity.prepare(request, a, everyone);
    return prepared.problem ? null : identity.send(prepared.request);
  };
  const field = chooseField(parseBody(test.request)?.value ?? {});
  const result = (evidence: WriteEvidence, rest: Partial<WriteResult> = {}): WriteResult => ({ ...test, field, original: null, marker: null, restored: true, statusForB: evidence.asB?.status ?? null, ...rest, outcome: judgeWrite(evidence) });
  if (!field) return result({ canReadBack: false, problem: "The change has no plain text field to mark." });

  // Where does A see this field? Ask those addresses again now, so the original value is up to date.
  const places = readBackPlaces(test, field, recordedByA);
  const readAs = async (identity: Identity): Promise<HttpResponse[]> => {
    const answers = await Promise.all(places.map(({ request }) => sendAs(identity, request)));
    return answers.filter((answer): answer is HttpResponse => answer !== null && isSuccess(answer));
  };
  const original = currentValue(await readAs(a), field, test);
  if (original === null) return result({ canReadBack: false });

  const shows = (answers: HttpResponse[], text: string): boolean => answers.some((answer) => read(answer).text.includes(text));
  const valueForB = currentValue(await readAs(b), field, test);
  const marker = `twousers ${randomBytes(5).toString("hex")}`;
  const evidence: WriteEvidence = { canReadBack: true };
  let restored = true;
  const putBack = async (identity: Identity, value: string, text: string): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await refresh(); // the session may have ended since the change was made
      await sendAs(identity, withField(test.request, field, value));
      const now = await readAs(identity);
      if (now.length > 0 && !shows(now, text) && currentValue(now, field, test) === value) return true;
    }
    return false;
  };

  evidence.ownWrite = (await sendAs(a, withField(test.request, field, original)))!;
  if (!isSuccess(evidence.ownWrite)) return result(evidence, { original });

  const asB = await sendAs(b, withField(test.request, field, marker));
  if (!asB) return result({ ...evidence, problem: "I never saw user B's own token for this host, so the change can't be sent as them." }, { original });
  evidence.asB = asB;

  evidence.markerFoundAfterB = shows(await readAs(a), marker);
  if (evidence.markerFoundAfterB) {
    restored = await putBack(a, original, marker);
  } else {
    // The change may have landed on B's own record instead, for example with PATCH /api/profile.
    if (shows(await readAs(b), marker)) restored = valueForB !== null && (await putBack(b, valueForB, marker));
    if (isSuccess(asB)) {
      const control = `twousers ${randomBytes(5).toString("hex")}`;
      await sendAs(a, withField(test.request, field, control));
      evidence.markerFoundAfterA = shows(await readAs(a), control);
      restored = (await putBack(a, original, control)) && restored;
    }
  }
  return result(evidence, { original, marker, restored });
}

/** A's own reads that show the field: the same address first, then the record it belongs to, then the same page. */
function readBackPlaces({ request, page }: WriteTest, field: string, recorded: Exchange[]): Exchange[] {
  const target = new URL(request.url);
  const seen = new Set<string>();
  const rank = (exchange: Exchange): number => {
    const url = new URL(exchange.request.url);
    if (url.origin === target.origin && url.pathname === target.pathname) return 0;
    if (url.origin === target.origin && target.pathname.startsWith(`${url.pathname}/`) && url.pathname.length > 1) return 1;
    return exchange.page === page && exchange.request.method === "GET" ? 2 : 9;
  };
  return recorded
    .filter((exchange) => {
      const key = requestKey(exchange.request);
      if (exchange.request.method !== "GET" || !isSuccess(exchange.response) || seen.has(key) || rank(exchange) === 9) return false;
      seen.add(key);
      return read(exchange.response).fields.some(({ name }) => name === field) || holdsSentValue(exchange.response, request, field);
    })
    .sort((x, y) => rank(x) - rank(y) || (requestKey(x.request) < requestKey(y.request) ? -1 : 1))
    .slice(0, 3);
}

function holdsSentValue(response: HttpResponse, request: HttpRequest, field: string): boolean {
  const sent = parseBody(request)?.value[field];
  return typeof sent === "string" && sent.trim().length >= 3 && read(response).text.includes(sent.trim());
}

/** The value the field has now. The page usually sent the current value itself. Otherwise it must be the only one shown. */
function currentValue(answers: HttpResponse[], field: string, { request }: WriteTest): string | null {
  for (const answer of answers) {
    const values = new Set(read(answer).fields.filter(({ name }) => name === field).map(({ value }) => value));
    if (values.size === 1) return [...values][0]!;
    const sent = parseBody(request)?.value[field];
    if (typeof sent === "string" && (values.has(sent) || (values.size === 0 && holdsSentValue(answer, request, field)))) return sent;
  }
  return null;
}
