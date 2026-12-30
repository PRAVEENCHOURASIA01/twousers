import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { startFakeAi } from "../helpers/fake-ai.js";

// The measurement itself has to be right before its number means anything. A stand-in AI gives known answers here.
const [leaky, fixed] = ["holes", "holes-fixed"].map((name) => readFileSync(`practice/leaky-notes/${name}.mjs`, "utf8"));

/** The handler for one route, cut from the leaky or the corrected file. */
function handler(source: string, route: string): string {
  const [, method, path, field] = /^(\w+) ([^? ]+)\S* ?(\w+)?/.exec(route)!;
  const start = source.indexOf(field ? `  app.graphql("${field}"` : `  app.${method!.toLowerCase()}("${path!.replace(":name", ":name")}"`);
  return source.slice(start, source.indexOf("\n  });\n", start) + 7);
}
const routeIn = (question: string) => /^Route: (.+)$/m.exec(question)![1]!;

async function evaluate(answer: (question: string) => object): Promise<string> {
  const ai = await startFakeAi(answer);
  try {
    return await new Promise((resolve, reject) =>
      execFile(process.execPath, ["scripts/eval-fixes.mjs"], { env: { ...process.env, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", TWOUSERS_AI_BASE_URL: `${ai.url}/v1`, TWOUSERS_AI_MODEL: "stand-in" } }, (error, out, err) => (error ? reject(new Error(`${out}\n${err}`)) : resolve(out))),
    );
  } finally {
    ai.close();
  }
}

describe.concurrent("measuring AI fixes", () => {
  it("counts correct changes as fixed", async () => {
    const out = await evaluate((question) => ({ explanation: "x", edits: [{ file: "holes.mjs", before: handler(leaky!, routeIn(question)), after: handler(fixed!, routeIn(question)) }] }));
    expect(out).toMatch(/8 of 8 fixed\. Model: stand-in-served\. Date: \d{4}-\d\d-\d\d\./);
  });
  it("doesn't count a change that locks the owner out", async () => {
    const out = await evaluate((question) => {
      const before = handler(leaky!, routeIn(question));
      const after = before.includes("app.graphql") ? before.replace("return data.history[args.id] ?? [];", 'throw new Error("Not found");') : before.replace(/\{\n/, '{\n    return res.json(403, { error: "No" });\n');
      return { explanation: "x", edits: [{ file: "holes.mjs", before, after }] };
    });
    expect(out).toContain("0 of 8 fixed");
    expect(out.match(/can no longer use it/g)).toHaveLength(8);
  });
  it("doesn't count changes that change nothing, don't fit or don't run", async () => {
    const out = await evaluate((question) => {
      const route = routeIn(question);
      const before = handler(leaky!, route);
      if (route === "GET /api/notes/:id") return { explanation: "x", edits: [{ file: "holes.mjs", before, after: `// owner check goes here\n${before}` }] };
      if (route.endsWith("/print")) return { explanation: "x", edits: [{ file: "holes.mjs", before, after: "  app.get(((" }] };
      return { explanation: "x", edits: [{ file: "holes.mjs", before: "not in the file", after: "" }] };
    });
    expect(out).toContain("0 of 8 fixed");
    expect(out).toContain("the leak is still there");
    expect(out).toContain("the changed code doesn't start");
    expect(out).toContain("isn't in the file");
  });
});
