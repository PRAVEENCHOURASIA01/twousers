import type { Browser, BrowserContextOptions } from "playwright-core";
import type { Config } from "./config.js";
import type { Exchange, Person } from "./types.js";
import type { Session } from "./session.js";
import { explore, type Exploration } from "./explore/explorer.js";
import { isThirdParty } from "./hosts.js";
import { findIds, idFromToken } from "./judge/identity.js";
import { hasText } from "./judge/proof.js";
import { read } from "./judge/read.js";
import { isSuccess } from "./judge/judge.js";
import { valuesSeen } from "./judge/seen.js";
import { Limiter } from "./limiter.js";
import { parseAppAddress, requireControl, SetupError, isLocalAddress } from "./ownership.js";
import { send } from "./replay/client.js";
import { CookieJar } from "./replay/cookies.js";
import { Identity, isAuthHeader } from "./replay/identity.js";
import { chooseReads, testReads, type ReadContext, type ReadResult } from "./replay/reads.js";
import { InvalidRun, WhoIsWho } from "./replay/who.js";
import { chooseWrites, notPutBack, testChanges, type WriteResult } from "./replay/writes.js";
import { addSecret, secretsInSession } from "./secrets.js";
import { requestKey } from "./shape.js";

export interface RunOptions {
  config: Config;
  sessions: { a: Session; b: Session };
  /** Opens a browser for each person. The demo shows A and B side by side and keeps the visitor hidden. */
  browsers: Record<"a" | "b" | "n", Browser>;
  testWrites: boolean;
  /** How many tests run at the same time. */
  parallel?: number;
  onProgress?: (progress: Progress) => void;
  contextOptions?: BrowserContextOptions;
  /** Lets tests end a session at the worst moment. */
  beforeTesting?: () => Promise<void> | void;
}

export type Progress =
  | { stage: "exploring"; pages: Record<"a" | "b" | "n", number> }
  | { stage: "checking-people" }
  | { stage: "testing"; done: number; total: number }
  | { stage: "testing-changes"; done: number; total: number };

/** Everything a run found, with the full answers still in memory. The report only keeps the parts it shows. */
export interface RunOutcome {
  app: string;
  people: { a: Person; b: Person };
  explorations: Explorations;
  reads: ReadResult[];
  writes: WriteResult[];
  /** Read tests not run because enough requests of the same shape were tested. */
  leftOut: number;
  /** Changes that were seen but left alone on purpose. */
  changesLeftAlone: string[];
  testedWrites: boolean;
  sawSecret: { a: boolean; b: boolean };
  /** Hosts the app calls for data that aren't approved in the config. */
  unapprovedHosts: string[];
  thirdParties: string[];
  secrets: Set<string>;
  started: Date;
  seconds: number;
  reachedByB: ReadonlySet<string>;
  reachedByVisitor: ReadonlySet<string>;
  seenByOthers: ReadonlySet<string>;
  /** Pages that show who is signed in, so `verify` can prove it again quickly. */
  whoPages: { a: string[]; b: string[] };
}

/** Explores the app as A, B and a signed-out visitor, proves who is who, then repeats A's requests as B. */
export async function run(options: RunOptions): Promise<RunOutcome> {
  const { config, sessions, browsers, testWrites, parallel = 4, onProgress } = options;
  const started = new Date();
  const app = parseAppAddress(config.app);
  const limiter = new Limiter(config.limits.requestsPerSecond);
  await requireControl(config.app, config.proof, async (url) => (await send({ method: "GET", url, headers: {}, body: null })).response);
  if (testWrites) requireDisposable(config);
  if (config.users.a.email.toLowerCase() === config.users.b.email.toLowerCase()) {
    throw new InvalidRun("User A and user B have the same email in the config.", "TwoUsers needs two different accounts. Create a second test user in your app and run `npx twousers init` again.");
  }

  // 1. Explore as all three at the same time, each in a separate browser context.
  const pages = { a: 0, b: 0, n: 0 };
  const deadline = Date.now() + config.limits.minutes * 60_000;
  const exploreAs = (who: "a" | "b" | "n"): Promise<Exploration> =>
    explore(browsers[who], {
      who, app, deadline, limiter,
      session: who === "n" ? null : sessions[who],
      startPages: config.startPages, readOnlyPosts: config.readOnlyPosts, skipWords: config.skipWords, maxPages: config.limits.pages,
      ...(options.contextOptions ? { contextOptions: options.contextOptions } : {}),
      onPage: (count) => {
        pages[who] = count;
        onProgress?.({ stage: "exploring", pages: { ...pages } });
      },
    });
  const settled = await Promise.allSettled([exploreAs("a"), exploreAs("b"), exploreAs("n")]);
  const failed = settled.find((result) => result.status === "rejected");
  const done = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  try {
    if (failed) throw failed.reason;
    const [a, b, n] = done as [Exploration, Exploration, Exploration];
    if (a.pages.length === 0) throw notRunning(app.origin);
    return await test({ a, b, n });
  } finally {
    await Promise.allSettled(done.map(({ page }) => page.context().close()));
  }

  async function test(explorations: Explorations): Promise<RunOutcome> {
    const { a, b, n } = explorations;
    const connected = await connect({
      config, sessions, explorations, limiter,
      beforeProof: async () => {
        await options.beforeTesting?.();
        onProgress?.({ stage: "checking-people" });
      },
    });
    const { asA, asB, visitor, who, persons, secrets, mayTest, unapprovedHosts } = connected;

    // 2. Repeat A's reads as B.
    const reached = (list: Exchange[]): Set<string> => new Set(list.filter(({ response }) => isSuccess(response)).map(({ request }) => requestKey(request)));
    const context: ReadContext = {
      a: asA, b: asB, visitor, who, parallel,
      reachedByB: reached(b.recorder.exchanges),
      reachedByVisitor: reached(n.recorder.exchanges),
      seenByOthers: valuesSeen([...b.recorder.exchanges, ...n.recorder.exchanges]),
      refresh: connected.refresh,
      onProgress: (count, total) => onProgress?.({ stage: "testing", done: count, total }),
    };
    const candidates = chooseReads(asA, a.recorder.exchanges, mayTest);
    const reads = await testReads(candidates.tests, context);

    // 3. Only when asked: try A's changes as B, one at a time.
    const changes = chooseWrites(a.recorder.stopped, mayTest);
    const total = changes.tests.length;
    const writes = testWrites ? await testChanges(changes.tests, { a: asA, b: asB, who, recordedByA: a.recorder.exchanges, refresh: connected.refresh, onProgress: (count) => onProgress?.({ stage: "testing-changes", done: count, total }) }) : [];
    await connected.confirm().catch((error: unknown) => {
      // An invalid run has no report, but a record that is still changed must be mentioned anyway.
      const changed = writes.filter(({ restored }) => !restored).map(notPutBack).join(" ");
      throw error instanceof InvalidRun && changed ? new InvalidRun(`${error.message} ${changed}`, error.next) : error;
    });

    const whoPage = (identity: Identity, list: Exchange[]): string[] => {
      const proof = who.proofOf(identity);
      const page = proof && list.find(({ request }) => requestKey(request) === requestKey(proof))?.page;
      return page ? [page] : [];
    };
    const sees = (list: Exchange[], person: Person): boolean => !!person.secret && list.some(({ response }) => isSuccess(response) && hasText(read(response), person.secret!));
    return {
      app: app.origin,
      people: persons,
      explorations, reads, writes,
      leftOut: candidates.leftOut,
      changesLeftAlone: testWrites ? changes.leftAlone : [...new Set([...changes.leftAlone, ...changes.tests.map(({ shape }) => shape)])].sort(),
      testedWrites: testWrites,
      sawSecret: { a: sees(a.recorder.exchanges, persons.a), b: sees(b.recorder.exchanges, persons.b) },
      unapprovedHosts,
      thirdParties: [...a.recorder.dataHosts.keys()].filter(isThirdParty).sort(),
      secrets: new Set([...secrets.a, ...secrets.b, ...secrets.n]),
      started,
      seconds: (Date.now() - started.getTime()) / 1000,
      reachedByB: context.reachedByB, reachedByVisitor: context.reachedByVisitor, seenByOthers: context.seenByOthers,
      whoPages: { a: whoPage(asA, a.recorder.exchanges), b: whoPage(asB, b.recorder.exchanges) },
    };
  }
}

type Explorations = Record<"a" | "b" | "n", Exploration>;

export interface Connected {
  asA: Identity;
  asB: Identity;
  visitor: Identity;
  who: WhoIsWho;
  persons: Record<"a" | "b", Person>;
  secrets: Record<"a" | "b" | "n", Set<string>>;
  mayTest: (host: string) => boolean;
  unapprovedHosts: string[];
  /** Lets A's and B's open browsers renew their sessions, and takes over the new cookies and tokens. */
  refresh: () => Promise<void>;
  /** Throws when A and B can no longer be proven. Must run after the last test. */
  confirm: () => Promise<void>;
}

/** Takes over the sessions of the open browsers and proves who is who. Nothing is tested before this succeeds. */
export async function connect(options: { config: Config; sessions: RunOptions["sessions"]; explorations: Explorations; limiter: Limiter; beforeProof?: () => Promise<void> }): Promise<Connected> {
  const { config, sessions, explorations, limiter } = options;
  const { a, b, n } = explorations;
  const app = parseAppAddress(config.app);
  const secrets = { a: secretsInSession(sessions.a), b: secretsInSession(sessions.b), n: new Set<string>() };
  const jars = { a: new CookieJar(), b: new CookieJar(), n: new CookieJar() };
  const takeOver = async (who: "a" | "b" | "n"): Promise<void> => {
    jars[who].replaceAll(await explorations[who].page.context().cookies());
    for (const value of jars[who].values()) addSecret(secrets[who], value);
    for (const headers of explorations[who].recorder.sentHeaders.values()) {
      for (const [name, values] of headers) if (isAuthHeader(name, "", new Set())) for (const value of values) addSecret(secrets[who], value);
    }
  };
  await Promise.all([takeOver("a"), takeOver("b"), takeOver("n")]);

  const persons = findPeople(config, { a: a.recorder.exchanges, b: b.recorder.exchanges }, secrets);
  const identity = (who: "a" | "b" | "n"): Identity =>
    new Identity({ who, person: who === "n" ? null : persons[who], jar: jars[who], sent: explorations[who].recorder.sentHeaders, secrets: secrets[who], limiter });
  const [asA, asB, visitor] = [identity("a"), identity("b"), identity("n")];

  // Files that downloaded instead of opening are fetched directly, as the person who found the link.
  for (const [who, exploration] of [[asA, a], [asB, b], [visitor, n]] as const) {
    for (const request of exploration.downloads) exploration.recorder.add({ request, response: await who.send(request), resourceType: "download" });
  }

  await options.beforeProof?.();
  const approved = new Set([app.host, ...config.apiHosts]);
  const mayTest = (host: string): boolean => approved.has(host) && !isThirdParty(host);
  const usable = (list: Exchange[]): Exchange[] => list.filter(({ request }) => mayTest(new URL(request.url).host));
  const unapprovedHosts = [...a.recorder.dataHosts.keys()].filter((host) => !approved.has(host) && !isThirdParty(host)).sort();
  const whoami = config.whoami ? new URL(config.whoami, app.origin) : undefined;
  if (whoami && !mayTest(whoami.host)) throw new SetupError(`"whoami" points at ${whoami.host}, which isn't part of your app.`, `Use an address of ${app.host}, or add ${whoami.host} to "apiHosts" in twousers.config.json if it is your own API.`);
  const who = new WhoIsWho({
    a: asA, b: asB, visitor,
    recordedByA: usable(a.recorder.exchanges), recordedByB: usable(b.recorder.exchanges),
    whoami: whoami?.href,
  });
  const refresh = async (): Promise<void> => {
    await Promise.all([[a, "a", asA] as const, [b, "b", asB] as const].map(async ([{ page, pages, recorder }, name, identity]) => {
      const ended = identity.tokenEnds();
      recorder.rhythm.begin(Date.now(), "click");
      await page.goto(pages[0] ?? app.href, { waitUntil: "domcontentloaded" }).catch(() => {});
      // As soon as the page has used a new token there is nothing to wait for. Short-lived tokens leave no time to waste.
      let settled = false;
      const renewed = async (): Promise<void> => {
        while (!settled && !(identity.tokenEnds() !== Infinity && identity.tokenEnds() > Math.max(ended, Date.now()))) await new Promise((resolve) => setTimeout(resolve, 25));
      };
      await Promise.race([recorder.settle().finally(() => (settled = true)), renewed()]);
      await takeOver(name);
    }));
  };
  try {
    // One person may have finished exploring long before the other, so a short-lived token can be over by now.
    if (Math.min(asA.tokenEnds(), asB.tokenEnds()) < Date.now() + 5000) await refresh();
    await who.establish().catch(async (error: unknown) => {
      if (!(error instanceof InvalidRun)) throw error;
      await refresh();
      await who.establish();
    });
  } catch (error) {
    if (error instanceof InvalidRun && unapprovedHosts.length > 0) {
      throw new InvalidRun(error.message, `Your app gets its data from ${unapprovedHosts.join(", ")}. If that is your own API, add it to "apiHosts" in twousers.config.json and run again.`);
    }
    throw error;
  }
  const confirm = async (): Promise<void> => {
    if (await who.stillTrue()) return;
    await refresh();
    if (await who.stillTrue()) return;
    throw new InvalidRun("At the end of the run, user A or user B was no longer signed in.", "Run `npx twousers login a` and `npx twousers login b`, then run again.");
  };
  return { asA, asB, visitor, who, persons, secrets, mayTest, unapprovedHosts, refresh, confirm };
}

export const notRunning = (address: string): SetupError => new SetupError(`${address} didn't open.`, "Start your app first, then try again.");

/** Changing data is only allowed on this machine, or where the owner says the data may be thrown away. */
export function requireDisposable(config: Config): void {
  if (isLocalAddress(config.app) || config.disposableData) return;
  throw new SetupError("Testing changes would edit real records, and this app isn't on your machine.", 'Point TwoUsers at a test copy whose data may change, and set "disposableData": true in twousers.config.json.');
}

/** Works out each person's user id from the config, their own profile answer or their session token. */
function findPeople(config: Config, recorded: Record<"a" | "b", Exchange[]>, secrets: Record<"a" | "b", Set<string>>): Record<"a" | "b", Person> {
  const person = (who: "a" | "b"): Person => {
    const { email, secret, id } = config.users[who];
    const base: Person = { email, ids: id ? [id] : [], ...(secret ? { secret } : {}) };
    if (id) return base;
    const fromTokens = [...secrets[who]].map(idFromToken).filter((found) => found !== null && (found.email === null || found.email.toLowerCase() === email.toLowerCase()));
    return { ...base, ids: [...new Set([...findIds(base, recorded[who]), ...fromTokens.map((found) => found!.id)])] };
  };
  const [a, b] = [person("a"), person("b")];
  // An id that seems to belong to both can't tell them apart.
  const both = new Set(a.ids.filter((id) => b.ids.includes(id)));
  return { a: { ...a, ids: a.ids.filter((id) => !both.has(id)) }, b: { ...b, ids: b.ids.filter((id) => !both.has(id)) } };
}

