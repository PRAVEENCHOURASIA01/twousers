import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseAppAddress, SetupError } from "./ownership.js";

export const CONFIG_FILE = "twousers.config.json";

export interface UserConfig {
  email: string;
  /** A short text that only this person has saved in the app. */
  secret?: string;
  /** Only needed when TwoUsers can't find the user id by itself. */
  id?: string;
}

export interface Config {
  app: string;
  users: { a: UserConfig; b: UserConfig };
  startPages: string[];
  /** An address that returns the signed-in person, for apps that never show an email or id. */
  whoami?: string;
  /** Other hosts of the same app, such as an API on another port. Only these are repeated. */
  apiHosts: string[];
  /** POST addresses that only read. */
  readOnlyPosts: string[];
  /** Extra words for links and buttons to leave alone, for apps in other languages. */
  skipWords: string[];
  /** Must be true to test changes on an app that isn't local. */
  disposableData: boolean;
  /** The text the app must serve at /.well-known/twousers.txt when it isn't local. */
  proof?: string;
  limits: { pages: number; minutes: number; requestsPerSecond: number };
  ai: { provider?: "anthropic" | "openai"; model?: string; baseUrl?: string };
}

export const DEFAULT_LIMITS = { pages: 80, minutes: 5, requestsPerSecond: 5 };

type Loose = Record<string, unknown>;

/** Checks a config and fills in the defaults. Every problem says which setting is wrong. */
export function checkConfig(value: unknown): Config {
  const problem = (message: string): never => {
    throw new SetupError(`${CONFIG_FILE}: ${message}`, "Fix it by hand, or run `npx twousers init` to write a new one.");
  };
  if (value === null || typeof value !== "object") return problem("it must hold an object.");
  const input = value as Loose;
  if (typeof input["app"] !== "string") return problem('"app" must be the address of your app.');
  parseAppAddress(input["app"]);

  const users = (input["users"] ?? {}) as Loose;
  const user = (who: "a" | "b"): UserConfig => {
    const entry = (users[who] ?? {}) as Loose;
    if (typeof entry["email"] !== "string" || !entry["email"].includes("@")) return problem(`"users.${who}.email" must be the email of user ${who.toUpperCase()}.`);
    const secret = typeof entry["secret"] === "string" ? entry["secret"].trim() : "";
    if (secret && secret.length < 6) return problem(`"users.${who}.secret" is too short to be recognised. Use at least 6 characters.`);
    const id = entry["id"] === undefined ? "" : String(entry["id"]);
    return { email: entry["email"].trim(), ...(secret ? { secret } : {}), ...(id ? { id } : {}) };
  };
  const list = (name: string): string[] => {
    const items = input[name] ?? [];
    return Array.isArray(items) && items.every((item) => typeof item === "string") ? items : problem(`"${name}" must be a list of texts.`);
  };
  const limits = { ...DEFAULT_LIMITS, ...((input["limits"] ?? {}) as Partial<typeof DEFAULT_LIMITS>) };
  for (const [name, limit] of Object.entries(limits)) if (typeof limit !== "number" || !(limit > 0)) problem(`"limits.${name}" must be a number above 0.`);

  const [a, b] = [user("a"), user("b")];
  if (a.secret && a.secret === b.secret) problem("the secret texts of user A and user B must be different.");
  const text = (name: string): string | undefined => (typeof input[name] === "string" && input[name] !== "" ? input[name] : undefined);
  return {
    app: input["app"],
    users: { a, b },
    startPages: list("startPages"),
    apiHosts: list("apiHosts").map((host) => host.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase()),
    readOnlyPosts: list("readOnlyPosts"),
    skipWords: list("skipWords"),
    disposableData: input["disposableData"] === true,
    limits,
    ai: (input["ai"] ?? {}) as Config["ai"],
    ...(text("whoami") ? { whoami: text("whoami")! } : {}),
    ...(text("proof") ? { proof: text("proof")! } : {}),
  };
}

export async function loadConfig(folder: string): Promise<Config> {
  let text: string;
  try {
    text = await readFile(join(folder, CONFIG_FILE), "utf8");
  } catch {
    throw new SetupError(`There is no ${CONFIG_FILE} in this folder.`, "Run `npx twousers init` first, or `npx twousers demo` to try it on a practice app.");
  }
  try {
    return checkConfig(JSON.parse(text));
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError(`${CONFIG_FILE} isn't valid JSON. ${(error as Error).message}`, "Fix it by hand, or run `npx twousers init` to write a new one.");
  }
}
