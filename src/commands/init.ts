import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkConfig, CONFIG_FILE } from "../config.js";
import { createProof, isLocalAddress, parseAppAddress, PROOF_PATH, SetupError } from "../ownership.js";
import { ignoreInGit, openFolder } from "../store.js";
import { confirm, say, type Context } from "./shared.js";

export interface InitAnswers {
  app?: string;
  aEmail?: string;
  aSecret?: string;
  bEmail?: string;
  bSecret?: string;
}

/** Asks a few questions and writes `twousers.config.json`. */
export async function init(context: Context, given: InitAnswers): Promise<number> {
  const { project, ask } = context;
  const path = join(project, CONFIG_FILE);
  if (existsSync(path)) {
    const replace = await confirm(context, `${CONFIG_FILE} already exists. Replace it?`);
    if (!replace) throw new SetupError(`${CONFIG_FILE} already exists, so I left it as it is.`, "Edit it by hand, or run `npx twousers init --yes` to replace it.");
  }
  say(context, "\nTwoUsers needs two test accounts in your app: user A, whose data must stay private, and user B.\nPlease use test accounts, not real customers.\n");

  const question = async (value: string | undefined, text: string, check: (answer: string) => string | null, optional = false): Promise<string> => {
    if (value !== undefined) {
      const problem = value === "" && optional ? null : check(value);
      if (problem) throw new SetupError(problem, "Correct it and run `npx twousers init` again.");
      return value;
    }
    for (;;) {
      const answer = await ask(`  ${text} `);
      if (answer === null) {
        if (optional) return "";
        throw new SetupError("Nobody is here to answer questions.", "Give the answers as options:\n\nnpx twousers init --app http://localhost:3000 --a-email a@example.com --a-secret \"text only A saved\" --b-email b@example.com --b-secret \"text only B saved\"");
      }
      if (answer === "" && optional) return "";
      const problem = check(answer);
      if (!problem) return answer;
      say(context, problem);
    }
  };
  const isAddress = (text: string): string | null => {
    try {
      parseAppAddress(text);
      return null;
    } catch (error) {
      return `${(error as Error).message} ${(error as SetupError).next}`;
    }
  };
  const isEmail = (text: string): string | null => (/^\S+@\S+$/.test(text) ? null : "That doesn't look like an email address.");
  const isSecret = (text: string): string | null => (text.length >= 6 ? null : "Please use at least 6 characters, so I can recognise it.");

  const app = await question(given.app, "Where does your app run? For example http://localhost:3000", isAddress);
  const aEmail = await question(given.aEmail, "Email of user A:", isEmail);
  const aSecret = await question(given.aSecret, "A short text that only user A has saved in the app, such as a line from a private note:", isSecret, true);
  const bEmail = await question(given.bEmail, "Email of user B:", (text) => isEmail(text) ?? (text.toLowerCase() === aEmail.toLowerCase() ? "User B must be a different account." : null));
  const bSecret = await question(given.bSecret, "A short text that only user B has saved in the app:", isSecret, true);

  const address = parseAppAddress(app);
  const local = isLocalAddress(app);
  // The same project keeps the same token, so it doesn't have to be put on the server again.
  const before = await readFile(path, "utf8").then((text) => JSON.parse(text) as { app?: string; proof?: string }, () => null);
  const proof = local ? undefined : before?.app === address.href && before.proof ? before.proof : createProof();
  const config = {
    app: address.href,
    users: { a: { email: aEmail, ...(aSecret ? { secret: aSecret } : {}) }, b: { email: bEmail, ...(bSecret ? { secret: bSecret } : {}) } },
    startPages: [],
    apiHosts: [],
    ...(proof ? { proof } : {}),
  };
  checkConfig(config);
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
  await openFolder(project);
  await ignoreInGit(project);

  say(context, `\nWrote ${CONFIG_FILE}.`);
  if (!aSecret) say(context, "You gave no secret text for user A. The test works better with one.");
  if (proof) {
    say(context, `\n${address.host} isn't on this computer, so first prove that you control it. Make your app answer\n\n  ${address.origin}${PROOF_PATH}\n\nwith exactly this text:\n\n  ${proof}`);
  }
  say(context, "\nNext:\n  npx twousers login a\n  npx twousers login b\n  npx twousers run\n");
  return 0;
}
