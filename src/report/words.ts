import type { Result } from "../findings.js";
import { read } from "../judge/read.js";
import { words as splitWords } from "../explore/skip.js";

export interface Words {
  title: string;
  why: string;
  fix: string;
  /** Names a security person would search for. Shown small, after the plain text. */
  terms: string;
}

const NOT_A_THING = /^(api|v\d+|rest|graphql|storage|object|private|public|authenticated|app|data|index|get|list|:.*)$/i;
const UNCOUNTABLE = /(history|data|info|content|media|news|feed|inbox|status|activity|settings|details|billing|progress)$/i;
const ACCOUNT = /^(me|profile|account|user|session|whoami|current user|viewer|self)$/i;

/** "/api/notes/:id" is about notes, "/api/notes/:id/title" about the title of notes. */
export function thing(shape: string): { noun: string; part: string | null } {
  const field = /^POST \S+ (\w+)/.exec(shape)?.[1];
  if (field) return { noun: plural(splitWords(field)), part: null };
  const path = shape.replace(/^\w+ /, "").split(/[?#]/)[0]!;
  if (/^\/storage\/v1\//.test(path)) return { noun: "files", part: null };
  const segments = path.split("/").filter(Boolean);
  const lastId = segments.findLastIndex((segment) => segment.startsWith(":"));
  const named = (list: string[]) => list.filter((segment) => !NOT_A_THING.test(segment)).at(-1);
  const after = lastId >= 0 ? named(segments.slice(lastId + 1)) : undefined;
  const before = named(lastId >= 0 ? segments.slice(0, lastId) : segments);
  if (after && before) return { noun: plural(splitWords(before)), part: splitWords(after) };
  return { noun: plural(splitWords(before ?? after ?? "data")), part: null };
}

function plural(text: string): string {
  if (ACCOUNT.test(text)) return "account details";
  if (UNCOUNTABLE.test(text) || /s$/.test(text)) return text;
  return /[^aeiou]y$/.test(text) ? `${text.slice(0, -1)}ies` : `${text}s`;
}

const TABLE = /\/rest\/v1\/(\w+)/;

export function wordsFor(result: Result): Words {
  const { shape, outcome } = result;
  const { noun, part } = thing(shape);
  const others = noun === "account details" ? "another person's account details" : `other people's ${noun}`;
  const table = TABLE.exec(shape)?.[1];
  const inStorage = /\/storage\/v1\//.test(shape);
  const inSupabaseGraphql = /\/graphql\/v1/.test(shape);
  const supabase = table !== undefined || inStorage || inSupabaseGraphql;
  const idParam = /[?&](\w*(?:user|owner|account|customer|member|profile|author)\w*)=/i.exec(shape)?.[1];
  const graphqlField = /^POST \S+ (\w+)/.exec(shape)?.[1];

  if (outcome.kind === "write-leak") {
    const field = "field" in result && result.field ? result.field : "record";
    return {
      title: `Anyone signed in can change the ${splitWords(field)} of ${others}`,
      why: "The app makes the change without checking who owns the record, so any user can overwrite what someone else wrote.",
      fix: supabase ? rowLevelSecurity(table, "update") : "Before saving, look the record up by its id and the signed-in user's id together. If nothing matches, answer 404 and change nothing.",
      terms: "IDOR, BOLA, broken access control on update, CWE-639",
    };
  }
  if (outcome.kind === "please-check") {
    return {
      title: outcome.proof.length > 0 ? `User B can see user A's details in ${noun}` : `User B received ${noun} that only user A had seen`,
      why: outcome.proof.length > 0 ? "User B also gets this page in normal use, so it may be meant to be shared. Only you can tell." : "This may be shared content that user B simply hadn't opened yet. If it is private to user A, it is a leak.",
      fix: `Decide whether every signed-in person should see this. If not, check the owner before answering.`,
      terms: "",
    };
  }
  const sharedCache = outcome.kind === "leak" && outcome.sharedCache;
  const noSignIn = outcome.kind === "leak" && outcome.noSignIn;
  if (sharedCache) {
    return {
      title: noun === "account details" ? "One person's account details are shown to the next person" : `A shared cache gives one person's ${noun} to the next person`,
      why: "The app keeps one copy of this answer per address and gives it to everyone, so whoever asks first has their details shown to the rest.",
      fix: "Don't cache answers that depend on who is asking. Send `Cache-Control: private, no-store`, or make the user's id part of the cache key.",
      terms: "shared cache leak, user missing from the cache key, CWE-524",
    };
  }
  const isPage = "asB" in result && read(result.asB).kind === "html";
  const isFile = inStorage || ("asB" in result && read(result.asB).kind === "file");
  const what = part ? (isPage ? `open the ${part} page of ${others}` : `read the ${part} of ${others}`) : `${isFile ? "download" : "read"} ${others}`;
  if (noSignIn) {
    return {
      title: `Anyone can ${what}, even without signing in`,
      why: "The app never asks who is calling, so anyone who has or guesses the address gets the record.",
      fix: supabase ? rowLevelSecurity(table, "select") : "Require a signed-in user first. Then look the record up by its id and that user's id together, and answer 404 if nothing matches.",
      terms: "missing authentication, CWE-306, and IDOR or BOLA, CWE-639",
    };
  }
  return {
    title: `Anyone signed in can ${what}`,
    why: supabase
      ? "The database gives this row to anyone who is signed in, because no Row Level Security rule limits it to its owner."
      : graphqlField
        ? `The GraphQL field \`${graphqlField}\` returns a record by its id without checking its owner. Every field needs that check, not only the page that uses it.`
        : idParam
          ? `The app trusts the \`${idParam}\` in the address, so changing it opens someone else's ${noun}.`
          : "The app checks that someone is signed in, but not that the record belongs to them.",
    fix: supabase
      ? rowLevelSecurity(table, "select")
      : idParam
        ? `Ignore \`${idParam}\` from the address. Take the user's id from the session on the server.`
        : "Look the record up by its id and the signed-in user's id together. If nothing matches, answer 404.",
    terms: "IDOR, BOLA, broken object level authorization, CWE-639",
  };
}

function rowLevelSecurity(table: string | undefined, action: "select" | "update"): string {
  if (!table) return "Add a Supabase storage or table policy that only lets the owner through, for example `(storage.foldername(name))[1] = auth.uid()::text`.";
  return `Turn on Row Level Security for the table \`${table}\` and add a policy for ${action} that compares the owner with \`auth.uid()\`, for example \`using (auth.uid() = user_id)\`.`;
}

/** One line for each kind of result that isn't a finding. */
export const RESULT_WORDS: Record<string, string> = {
  protected: "User B was refused",
  public: "Public: a signed-out visitor reaches it by following links",
  "signed-link": "The link carries its own signature, so anyone who has the link can open it",
  shared: "Shared: user A and user B are both in it",
  "nothing-leaked": "User B got an answer, but none of user A's data was in it",
  "could-not-test": "Couldn't test",
};
