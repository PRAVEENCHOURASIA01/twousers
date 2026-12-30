import { join } from "node:path";
import { loadConfig } from "../config.js";
import { buildRequest, gatherCode } from "../fix/request.js";
import { applyEdits, parseSuggestion, unifiedDiff } from "../fix/patch.js";
import { AiError, chooseProvider, type ProviderChoice } from "../fix/providers.js";
import { readProject, type Target } from "../fix/find-code.js";
import { Scrubber } from "../fix/scrub.js";
import { graphqlOperations } from "../graphql.js";
import { SetupError } from "../ownership.js";
import { Redactor } from "../redact.js";
import { clean, paint } from "../report/terminal.js";
import { secretsInSession } from "../secrets.js";
import { loadRun, loadSessionFile, openFolder, writePrivate, type SavedTest } from "../store.js";
import { confirm, say, type Context } from "./shared.js";

/** Explains one finding, finds its code, and only if the person agrees asks an AI for a change. It never applies anything. */
export async function fix(context: Context, id: string | undefined): Promise<number> {
  const { project, screen } = context;
  const last = await loadRun(project);
  const known = [...last.report.findings, ...last.report.pleaseCheck];
  const finding = known.find((item) => item.id === id);
  if (!finding || !id) {
    const list = known.map((item) => `  ${item.id.padEnd(24)} ${item.title}`).join("\n");
    throw new SetupError(id ? `The last run has no finding called "${id}".` : "Say which finding to fix.", known.length ? `These are the findings of the last run:\n\n${list}` : "The last run had no findings.");
  }
  const { bold, grey } = paint(screen);
  say(context, `\n${bold(finding.title)}\n${grey(finding.route)}\n\n${finding.why}\n${bold("How to fix it:")} ${finding.fix}\n`);

  const files = await readProject(project);
  const { found, excerpts } = gatherCode(files, targetOf(last.tests[id]![0]!));
  if (found.length === 0) {
    say(context, `I couldn't find the code for this route in ${project}. Run this command in the folder that holds your app's code.\n`);
    return 0;
  }
  say(context, `${bold("The code")}\n${found.map(({ file, line, why }) => `  ${file}:${line}  ${grey(why)}`).join("\n")}\n`);

  const config = await loadConfig(project);
  const provider = await chooseProvider(config.ai, process.env);
  if (!provider) {
    say(context, `${grey("Optional: an AI can suggest the change. Set ANTHROPIC_API_KEY or OPENAI_API_KEY to your own key, or set \"ai\" in twousers.config.json to use a model on this computer. You will see everything before it is sent.")}\n`);
    say(context, `Apply the change, then run \`npx twousers verify ${id}\`.\n`);
    return 0;
  }

  const sessions = await Promise.all((["a", "b"] as const).map((who) => loadSessionFile(project, who).catch(() => null)));
  const secrets = new Set(sessions.flatMap((session) => [...secretsInSession(session)]));
  const scrubber = new Scrubber(secrets);
  const request = buildRequest(finding, last.answerShapes[id] ?? "", files, excerpts, scrubber);
  await askToSend(context, request, provider, scrubber.removed);

  say(context, `Asking ${provider.model}...`);
  const { text, model } = await provider.ask(request);
  const suggestion = parseSuggestion(text);
  if (!suggestion) throw new AiError("The AI's answer didn't have the form I asked for.", "Run the command again, or try another model.");
  const edits = suggestion.edits.map(({ file, before, after }) => ({ file, before: scrubber.restore(before), after: scrubber.restore(after) }));
  const { files: changed, refused } = applyEdits(edits, request.files);
  const diff = [...changed].map(([file, after]) => unifiedDiff(file, request.files.get(file)!, after)).join("");

  const folder = await openFolder(project, "fixes");
  const [notesPath, diffPath] = [join(folder, `${id}.md`), join(folder, `${id}.diff`)];
  await writePrivate(notesPath, `# ${finding.title}\n\n\`${finding.route}\`\n\nSuggested by ${model}. Not applied. Read it before you use it.\n\n${suggestion.explanation}\n`);
  // What is printed is cleaned again, because the diff shows the real code around the change.
  const visible = new Redactor(secrets);
  say(context, `\n${bold("Suggestion")} ${grey(`from ${model}, not checked and not applied`)}\n\n${clean(suggestion.explanation)}\n`);
  for (const reason of refused) say(context, `I left out one part of the suggestion. ${clean(reason)}`);
  if (diff === "") {
    say(context, "The AI didn't suggest a change to the code it saw.\n");
    return 0;
  }
  await writePrivate(diffPath, diff);
  say(context, `${colourDiff(clean(visible.text(diff)), bold, grey)}\n`);
  say(context, `Saved in .twousers/fixes/${id}.diff. If you agree with it: git apply .twousers/fixes/${id}.diff`);
  say(context, `\nApply the change, then run \`npx twousers verify ${id}\`.\n`);
  return 0;
}

export function targetOf({ request }: SavedTest): Target {
  const field = graphqlOperations({ ...request, body: request.body === null ? null : Buffer.from(request.body, "base64") })?.[0]?.fields[0];
  return { method: request.method, url: request.url, ...(field ? { graphqlField: field } : {}) };
}

/** Shows every word that would be sent, and sends nothing without a yes. */
async function askToSend(context: Context, request: { system: string; user: string }, provider: ProviderChoice, removed: number): Promise<void> {
  const { bold, grey } = paint(context.screen);
  const line = grey("-".repeat(Math.min(72, context.screen.columns - 4)));
  say(context, `${bold("This is everything that would be sent")}\n${line}\n${clean(request.system)}\n\n${clean(request.user)}\n${line}`);
  if (removed > 0) say(context, `I took out ${removed} ${removed === 1 ? "value that looks" : "values that look"} like a key, a password or an email address.`);
  const using = provider.keyName ? `, using your key from ${provider.keyName}` : "";
  const yes = await confirm(context, `Send this to ${provider.model} at ${provider.host}${using}?`);
  if (yes === null) throw new SetupError("Nobody is here to agree to sending code to an AI.", "Add --yes if the text above may be sent.");
  if (!yes) throw new SetupError("Nothing was sent.", "The explanation and the code above are enough to fix it by hand.");
}

function colourDiff(diff: string, bold: (text: string) => string, grey: (text: string) => string): string {
  // Blue and orange mean whose data it is, so a diff uses weight instead of colour.
  return diff.split("\n").map((line) => (/^(\+\+\+|---|@@)/.test(line) ? grey(line) : /^[+-]/.test(line) ? bold(line) : line)).join("\n");
}
