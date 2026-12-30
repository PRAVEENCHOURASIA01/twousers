import Anthropic from "@anthropic-ai/sdk";
import { SUGGESTION_SCHEMA } from "./patch.js";
import { AiError, type Provider } from "./providers.js";

// The build bundles the official SDK into this file, so people who never use `fix` don't have to install it.

/** Asks Claude with the person's own key. It gets no tools, only the question that was shown and approved. */
export function anthropicProvider(apiKey: string, model: string): Provider {
  // The SDK normally reports the operating system, processor and Node version. People only agreed to send the question.
  const nothingAboutThisComputer = { "x-stainless-os": null, "x-stainless-arch": null, "x-stainless-runtime": null, "x-stainless-runtime-version": null };
  const client = new Anthropic({ apiKey, authToken: null, defaultHeaders: nothingAboutThisComputer });
  return {
    model,
    host: new URL(client.baseURL).host,
    async ask({ system, user }) {
      try {
        const message = await client.beta.messages
          .stream({
            model,
            max_tokens: 32_000,
            system,
            messages: [{ role: "user", content: user }],
            output_config: { format: { type: "json_schema", schema: SUGGESTION_SCHEMA } },
            // Questions about security mistakes are sometimes declined. Then the API asks another Claude model instead.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          })
          .finalMessage();
        // Checked before the answer is read, because it can be empty or cut short.
        if (message.stop_reason === "refusal") throw new AiError("The model declined to answer this question.", "Correct it by hand with the explanation above, or try another model.");
        if (message.stop_reason !== "end_turn") throw new AiError(`The answer wasn't complete (${message.stop_reason}).`, "Run the command again.");
        return { text: message.content.findLast((block) => block.type === "text")?.text ?? "", model: message.model };
      } catch (error) {
        if (error instanceof AiError) throw error;
        if (error instanceof Anthropic.AuthenticationError) throw new AiError("Anthropic didn't accept the key.", "Check ANTHROPIC_API_KEY.");
        if (error instanceof Anthropic.NotFoundError) throw new AiError(`Anthropic doesn't know the model "${model}".`, 'Set another one under "ai": { "model": ... } in twousers.config.json.');
        if (error instanceof Anthropic.RateLimitError) throw new AiError("Anthropic says there were too many requests.", "Wait a minute, then run the command again.");
        if (error instanceof Anthropic.APIConnectionError) throw new AiError("I couldn't reach Anthropic.", "Check your internet connection, then run the command again.");
        if (error instanceof Anthropic.APIError) throw new AiError(`Anthropic answered with an error: ${error.message}`, "Run the command again, or try another model.");
        throw new AiError("The answer couldn't be read.", "Run the command again.");
      }
    },
  };
}
