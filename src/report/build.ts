import type { Result } from "../findings.js";
import { sortResults } from "../findings.js";
import { isSuccess } from "../judge/judge.js";
import { ownersIn } from "../judge/proof.js";
import { read } from "../judge/read.js";
import { Redactor } from "../redact.js";
import { notPutBack } from "../replay/writes.js";
import type { RunOutcome } from "../run.js";
import { shapeOfRequest } from "../shape.js";
import { VERSION } from "../version.js";
import { marksOf, snippet, type Segment } from "./snippet.js";
import { RESULT_WORDS, wordsFor } from "./words.js";

export interface Finding {
  /** Short and stable, so `npx twousers verify <id>` keeps working after a fix. */
  id: string;
  kind: "read" | "change" | "shared-cache" | "please-check";
  noSignIn: boolean;
  title: string;
  /** The shape, such as `GET /api/notes/:id`. */
  route: string;
  examples: string[];
  why: string;
  fix: string;
  terms: string;
  /** Something seen while exploring that speaks against this being a leak. It never changes the result. */
  doubt: string | null;
  /** The two columns. */
  a: { heading: string; segments: Segment[] };
  b: { heading: string; segments: Segment[] };
}

export interface NotTested {
  title: string;
  detail: string;
  items: string[];
}

/** Everything the report shows, already cleaned of secrets. This is also exactly what the JSON file holds. */
export interface Report {
  tool: "twousers";
  version: string;
  /** True for the practice app that comes with TwoUsers. */
  practice: boolean;
  app: string;
  started: string;
  seconds: number;
  users: { a: string; b: string };
  answer: string;
  /** Problems that make the result weaker, shown at the top. */
  warnings: string[];
  pages: { a: number; b: number; visitor: number };
  requestsTested: number;
  findings: Finding[];
  pleaseCheck: Finding[];
  notTested: NotTested[];
  everythingElse: { route: string; result: string; count: number }[];
}

export function buildReport(outcome: RunOutcome, { practice = false } = {}): Report {
  const { people, explorations, reads, writes } = outcome;
  const redactor = new Redactor(outcome.secrets, [people.a, people.b].flatMap(({ email, secret, ids }) => [email, secret ?? "", ...ids]));
  const sorted = sortResults(outcome);
  const ids = new Set<string>();
  const finding = (examples: Result[]): Finding => describe(examples, outcome, redactor, ids);
  const report: Report = {
    tool: "twousers",
    version: VERSION,
    practice,
    app: outcome.app,
    started: outcome.started.toISOString(),
    seconds: Math.round(outcome.seconds),
    users: { a: people.a.email, b: people.b.email },
    answer: answerFor(sorted.leaks.length, sorted.pleaseCheck.length),
    warnings: warningsFor(outcome),
    pages: { a: explorations.a.pages.length, b: explorations.b.pages.length, visitor: explorations.n.pages.length },
    requestsTested: reads.length + writes.length,
    findings: sorted.leaks.map(({ examples }) => finding(examples)),
    pleaseCheck: sorted.pleaseCheck.map(({ examples }) => finding(examples)),
    notTested: notTested(outcome),
    everythingElse: sorted.rest.map(({ shape, examples }) => {
      const { outcome: result } = examples[0]!;
      const isChange = "field" in examples[0]!;
      const text = result.kind === "could-not-test" ? `Couldn't test. ${result.reason}` : isChange ? "User B's change didn't reach user A's record" : RESULT_WORDS[result.kind]!;
      return { route: shape, result: text, count: examples.length };
    }),
  };
  return redactor.deep(report);
}

function answerFor(leaks: number, checks: number): string {
  if (leaks > 0) return `User B could reach user A's data in ${leaks} ${leaks === 1 ? "place" : "places"}.`;
  const more = checks > 0 ? ` ${checks} ${checks === 1 ? "place needs" : "places need"} a look from you.` : "";
  return `I found no place where user B could reach user A's data.${more}`;
}

function warningsFor(outcome: RunOutcome): string[] {
  const { people, sawSecret, reads, writes } = outcome;
  const warnings: string[] = [];
  warnings.push(...writes.filter(({ restored }) => !restored).map(notPutBack));
  if (!people.a.secret) warnings.push("No secret text was given for user A, so this test is weak. Save a short secret in a private note or profile field, add it to twousers.config.json and run again.");
  else if (!sawSecret.a) warnings.push("I never saw A's secret text, so this test is weak. Save it in a private note or profile field and run again.");
  const { pages, views } = outcome.explorations.a;
  if (pages.length === 1 && views === 0) warnings.push('I only found one page as user A, so this test is weak. Add more addresses to "startPages" in twousers.config.json and run again.');
  for (const { request, outcome: result } of reads) {
    if (result.kind === "public" && result.showsSecret) warnings.push(`A signed-out visitor reaches ${new URL(request.url).pathname} by following links, and it shows user A's secret text. If that isn't meant to be public, it is a leak.`);
  }
  return warnings;
}

/** A page of someone's public profile or forum post also names its owner. Say so when similar pages are open to others. */
function doubtAbout(main: Result, { explorations: { b, n }, people }: RunOutcome): string | null {
  if ("field" in main || main.outcome.kind !== "leak" || main.outcome.sharedCache || main.outcome.proof.some(({ kind }) => kind === "secret")) return null;
  const sameKind = (exploration: typeof b) => exploration.recorder.exchanges.filter(({ request, response }) => isSuccess(response) && shapeOfRequest(request) === main.shape);
  if (sameKind(n).length > 0) return "A signed-out visitor reaches other addresses of this kind by following links. If they are all meant to be public, this isn't a leak.";
  const othersRecords = sameKind(b).some(({ response }) => ownersIn(read(response)).some((owner) => !people.b.ids.includes(owner)));
  return othersRecords ? "User B also opens other people's records of this kind in normal use. If everyone signed in may see them, this isn't a leak." : null;
}

function describe(examples: Result[], outcomeOfRun: RunOutcome, redactor: Redactor, used: Set<string>): Finding {
  const { people } = outcomeOfRun;
  const main = examples[0]!;
  const { outcome } = main;
  const base = {
    doubt: doubtAbout(main, outcomeOfRun),
    id: uniqueId(main.shape, used),
    route: main.shape,
    examples: [...new Set(examples.map(({ request }) => redactor.address(request.url)))],
    ...wordsFor(main),
  };
  if ("field" in main) {
    return {
      ...base,
      kind: "change",
      noSignIn: false,
      a: { heading: "What A saved", segments: [{ text: `${main.field}: ` }, { text: main.original ?? "", owner: "a" }] },
      b: { heading: "What B changed it to", segments: [{ text: `${main.field}: ` }, { text: main.marker ?? "", owner: "b" }] },
    };
  }
  const proof = outcome.kind === "leak" || outcome.kind === "please-check" ? outcome.proof : [];
  const values = outcome.kind === "please-check" ? outcome.values.filter((value) => !value.startsWith("file ")).slice(0, 8) : [];
  const marks = { a: marksOf(people.a, proof, values), b: marksOf(people.b) };
  return {
    ...base,
    kind: outcome.kind === "please-check" ? "please-check" : outcome.kind === "leak" && outcome.sharedCache ? "shared-cache" : "read",
    noSignIn: outcome.kind === "leak" && outcome.noSignIn,
    a: { heading: "What A sees", segments: snippet(redactor.text(read(main.asA).display), marks) },
    b: { heading: "What B got", segments: snippet(redactor.text(read(main.asB).display), marks) },
  };
}

/** `GET /api/notes/:id/title` becomes `notes-title`, `PATCH ...` becomes `change-notes-title`. */
function uniqueId(shape: string, used: Set<string>): string {
  const [method = "GET", path = "", ...rest] = shape.split(" ");
  const parts = path.split(/[?#]/)[0]!.split("/").filter((part) => part && !part.startsWith(":") && !/^(api|v\d+|rest|graphql|storage|object)$/i.test(part));
  const words = [...(method === "PATCH" || method === "PUT" ? ["change"] : []), ...parts, ...rest].join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "home";
  let id = words;
  for (let n = 2; used.has(id); n++) id = `${words}-${n}`;
  used.add(id);
  return id;
}

/** Never hidden: what this run did not look at. */
function notTested(outcome: RunOutcome): NotTested[] {
  const { explorations, testedWrites, changesLeftAlone, unapprovedHosts, thirdParties, leftOut, reads, writes } = outcome;
  const all = Object.entries(explorations) as ["a" | "b" | "n", RunOutcome["explorations"]["a"]][];
  const nameOf = { a: "user A", b: "user B", n: "the signed-out visitor" };
  const list: NotTested[] = [];
  const add = (title: string, detail: string, items: string[] = []): void => void list.push({ title, detail, items: [...new Set(items)].sort() });

  const stopped = all.flatMap(([, { recorder }]) => recorder.stopped.map(({ request, reason }) => `${shapeOfRequest(request)}: ${reason}`));
  if (stopped.length > 0) add("Requests I stopped", "These could have changed something, so they never left the browser while exploring.", stopped);
  if (!testedWrites) add("Changes", "I only tested reading. Whether user B can change user A's data is tested with `npx twousers run --test-writes`.", changesLeftAlone);
  else if (changesLeftAlone.length > 0) add("Changes I left alone", "Deleting, creating, and anything about payments, invitations, messages, passwords, emails or permissions is never tried.", changesLeftAlone);

  const limits = all.flatMap(([who, { limits: reached }]) => reached.map((limit) => `${nameOf[who]}: ${limit}`));
  if (limits.length > 0) add("Limits I reached", "Part of the app wasn't opened. Raise the limits with --max-pages and --max-minutes.", limits);
  if (leftOut > 0) add("More records of the same kind", `${leftOut} more ${leftOut === 1 ? "request has" : "requests have"} the same shape as ones I tested. I test up to 3 of each.`);
  if (unapprovedHosts.length > 0) add("Other hosts your app uses", 'I didn\'t repeat requests to these. If one is your own API, add it to "apiHosts" in twousers.config.json.', unapprovedHosts);
  if (thirdParties.length > 0) add("Other companies' services", "I never repeat requests to these.", thirdParties);

  const untested = [...reads, ...writes].filter(({ outcome: { kind } }) => kind === "could-not-test");
  if (untested.length > 0) add("Requests I couldn't test", "The test itself failed, so nothing can be said about these.", untested.map(({ shape, outcome: result }) => `${shape}: ${"reason" in result ? result.reason : ""}`));

  const forms = new Set(all.flatMap(([, exploration]) => exploration.forms));
  add("Forms", forms.size > 0 ? `I saw ${forms.size} ${forms.size === 1 ? "form" : "forms"} and submitted none.` : "I never submit forms. I didn't see any.");
  const uploads = Math.max(...all.map(([, exploration]) => exploration.uploads));
  add("File uploads", uploads > 0 ? "I saw a place to upload files and didn't use it." : "I never upload files. I didn't see a place to do it.");
  const sockets = all.flatMap(([, { recorder }]) => [...recorder.sockets]);
  add("WebSockets", sockets.length > 0 ? "Your app opens live connections. I blocked them, so nothing sent over them was tested." : "I block live connections. I didn't see any.", sockets);
  const skipped = all.flatMap(([, exploration]) => exploration.skipped.map(({ text, address }) => text || address || "a control without a name"));
  if (skipped.length > 0) add("Links and buttons I left alone", "Their names suggest signing out, deleting, paying, sending or similar.", skipped);
  add("Other people and roles", "I only used these two users and a signed-out visitor. Admins, teams, paid plans and invited guests weren't tested.");
  add("The other direction", "I repeated user A's requests as user B, not user B's as user A.");
  add("Anything I didn't find", "I only test what I reached by exploring. Pages behind a form, a long setup or an unusual control can be missing. Add them to \"startPages\" in twousers.config.json.");
  return list;
}
