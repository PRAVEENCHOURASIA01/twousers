import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkConfig } from "../../src/config.js";

// Documentation that points at code goes out of date silently. These checks make it fail loudly instead.
const DOCS = ["README.md", "SECURITY.md", "docs/HOW_IT_WORKS.md", "docs/LEARN.md", "examples/nextjs/README.md", "practice/leaky-notes/README.md"];
const links = DOCS.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\[([^\]]+)\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(([, text, target]) => ({ file, text: text!, target: target! }))).filter(({ target }) => !/^https?:/.test(target));

describe("the documentation", () => {
  it.each(links)("$file: $target exists", ({ file, target }) => {
    expect(existsSync(join(dirname(file), target))).toBe(true);
  });
  it.each(links.filter(({ text, target }) => /^`\w+`$/.test(text) && target.endsWith(".ts")))("$file: $text is in $target", ({ file, text, target }) => {
    expect(readFileSync(join(dirname(file), target), "utf8")).toMatch(new RegExp(`\\b${text.slice(1, -1)}\\b`));
  });
  it("names only functions and values that exist, also when they aren't links themselves", () => {
    const named: [string, string][] = [
      ["tokenEnds", "src/replay/identity.ts"], ["proofOfOwnership", "src/judge/judge.ts"], ["withRandomValue", "src/replay/reads.ts"], ["rowLevelSecurity", "src/report/words.ts"], ["guardPage", "src/explore/recorder.ts"],
      ["OWNER_FIELDS", "src/judge/proof.ts"], ["PER_SHAPE", "src/replay/reads.ts"], ["TRAPS", "test/e2e/required-results.test.ts"], ["pattern", "src/explore/skip.ts"], ["queue", "src/explore/explorer.ts"],
    ];
    for (const [name, file] of named) expect(readFileSync(file, "utf8")).toMatch(new RegExp(`\\b${name}\\b`));
  });
  it("shows the same options and settings as the tool", () => {
    const readme = readFileSync("README.md", "utf8");
    const main = readFileSync("src/main.ts", "utf8");
    for (const [option] of readme.matchAll(/(?<=[`\s])--[a-z-]+(?=[`\s])/g)) if (!/^--(shard|dev)$/.test(option)) expect(main).toContain(option.slice(2));
    const users = { a: { email: "a@x.y" }, b: { email: "b@x.y" } };
    const settings = [...readme.matchAll(/^\| `(\w+)` \| /gm)].map(([, name]) => name!).filter((name) => name !== "users");
    const known = Object.keys(checkConfig({ app: "http://localhost", users, whoami: "/me", proof: "x" }));
    for (const name of settings) expect(known).toContain(name);
  });
  it("never claims that an app is secure or safe", () => {
    for (const file of DOCS) expect(readFileSync(file, "utf8")).not.toMatch(/\b(is|are|your app is|makes? .{0,20}) (secure|safe)\b/i);
  });
});
