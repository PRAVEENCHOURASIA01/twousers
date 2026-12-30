import type { Config } from "../config.js";
import { isLocalAddress, SetupError } from "../ownership.js";
import { SUGGESTION_SCHEMA } from "./patch.js";

export class AiError extends SetupError {}

export interface Provider {
  model: string;
  /** Where the question goes. Shown before anything is sent. */
  host: string;
  ask(question: { system: string; user: string }): Promise<{ text: string; model: string }>;
}

export interface ProviderChoice extends Provider {
  /** The environment variable that holds the key, or null when none is needed. */
  keyName: string | null;
}

/** Checked in December 2026. Each can be changed in the config. */
const DEFAULT_MODELS = { anthropic: "claude-opus-5-6", openai: "gpt-6.3-astra" };
const OPENAI = "https://api.openai.com/v1";

/**
 * Picks the provider from the config and the person's own key in an environment variable.
 * Returns null when there is no key, because everything else must work without one.
 */
export async function chooseProvider(ai: Config["ai"], env: Record<string, string | undefined>): Promise<ProviderChoice | null> {
  const baseUrl = env["TWOUSERS_AI_BASE_URL"] ?? ai.baseUrl;
  const model = env["TWOUSERS_AI_MODEL"] ?? ai.model;
  const provider = baseUrl ? "openai" : (ai.provider ?? (env["ANTHROPIC_API_KEY"] ? "anthropic" : "openai"));

  if (provider === "anthropic") {
    const key = env["ANTHROPIC_API_KEY"];
    if (!key) return null;
    const { anthropicProvider } = await import("./anthropic.js");
    return { ...anthropicProvider(key, model ?? DEFAULT_MODELS.anthropic), keyName: "ANTHROPIC_API_KEY" };
  }
  const key = env["OPENAI_API_KEY"];
  if (!key && !baseUrl) return null;
  if (baseUrl && !model) throw new SetupError(`No model is set for ${baseUrl}.`, 'Add it to twousers.config.json, for example "ai": { "baseUrl": "http://localhost:11434/v1", "model": "the model you installed" }.');
  return { ...openAiCompatible(baseUrl ?? OPENAI, key, model ?? DEFAULT_MODELS.openai), keyName: key ? "OPENAI_API_KEY" : null };
}

/** Works with OpenAI and with every server that copies its chat API, such as Ollama, LM Studio and vLLM. */
function openAiCompatible(baseUrl: string, key: string | undefined, model: string): Provider {
  const url = new URL(`${baseUrl.replace(/\/$/, "")}/chat/completions`);
  if (url.protocol !== "https:" && !isLocalAddress(url.origin)) throw new SetupError(`${baseUrl} isn't encrypted.`, "Use an address that starts with https://, or a model on this computer.");
  const post = async (body: object): Promise<{ status: number; text: string }> => {
    try {
      const response = await fetch(url, {
        method: "POST",
        redirect: "error", // the key must not follow a redirect to another host
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300_000),
      });
      return { status: response.status, text: await response.text() };
    } catch {
      throw new AiError(`I couldn't reach ${url.host}.`, "Check that the address is right and the model server is running.");
    }
  };
  return {
    model,
    host: url.host,
    async ask({ system, user }) {
      const question = { model, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
      let answer = await post({ ...question, response_format: { type: "json_schema", json_schema: { name: "suggestion", strict: true, schema: SUGGESTION_SCHEMA } } });
      // Some local servers don't know this setting. The question itself also asks for JSON.
      if (answer.status === 400 || answer.status === 422) answer = await post(question);
      if (answer.status === 401 || answer.status === 403) throw new AiError(`${url.host} didn't accept the key.`, "Check OPENAI_API_KEY.");
      if (answer.status === 404) throw new AiError(`${url.host} doesn't know the model "${model}".`, 'Set another one under "ai": { "model": ... } in twousers.config.json.');
      if (answer.status !== 200) throw new AiError(`${url.host} answered with status ${answer.status}.`, "Wait a minute, then run the command again.");
      let parsed: { model?: string; choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] };
      try {
        parsed = JSON.parse(answer.text) as typeof parsed;
      } catch {
        throw new AiError(`${url.host} sent an answer that isn't JSON.`, "Check that the address ends with /v1.");
      }
      const choice = parsed.choices?.[0];
      if (choice?.message?.refusal) throw new AiError("The model declined to answer this question.", "Correct it by hand with the explanation above, or try another model.");
      if (choice?.finish_reason === "length") throw new AiError("The answer was cut short.", "Try a model with room for longer answers.");
      return { text: choice?.message?.content ?? "", model: parsed.model ?? model };
    },
  };
}
