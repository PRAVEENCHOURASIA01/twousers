import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAi {
  url: string;
  /** Everything the tool sent, headers included. */
  received: { path: string; headers: Record<string, string | string[] | undefined>; body: string }[];
  close(): void;
}

/** A stand-in for an AI service. It speaks OpenAI's chat format and Anthropic's streamed Messages format. */
export async function startFakeAi(answer: (question: string) => object | string, options: { refuseSchema?: boolean; stopReason?: string } = {}): Promise<FakeAi> {
  const received: FakeAi["received"] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    received.push({ path: request.url!, headers: request.headers, body });
    const asked = JSON.parse(body) as { model: string; system?: string; response_format?: unknown; messages: { content: string }[] };
    if (options.refuseSchema && asked.response_format) return response.writeHead(400).end("{}");
    const given = answer(asked.messages.at(-1)!.content);
    const text = typeof given === "string" ? given : JSON.stringify(given);
    if (request.url === "/v1/chat/completions") {
      return response.setHeader("content-type", "application/json").end(JSON.stringify({ model: `${asked.model}-served`, choices: [{ finish_reason: "stop", message: { role: "assistant", content: text } }] }));
    }
    response.setHeader("content-type", "text/event-stream");
    const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const usage = { input_tokens: 1, output_tokens: 1 };
    send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: options.stopReason ?? "end_turn", stop_sequence: null }, usage });
    send("message_stop", {});
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received, close: () => (server.close(), server.closeAllConnections()) };
}
