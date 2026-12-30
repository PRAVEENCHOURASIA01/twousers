// Compiles the TypeScript, copies the fonts, and bundles the Anthropic SDK into the one file that uses it.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", join(root, "tsconfig.json")], { stdio: "inherit" });
cpSync(join(root, "src/report/fonts"), join(dist, "report/fonts"), { recursive: true, filter: (path) => !path.endsWith("README.md") });
await bundleAnthropic();

/**
 * As a normal dependency the SDK would more than triple the size of `npx twousers demo`, for a feature most people
 * never use. Only the parts that `fix` needs are copied in, unchanged and readable, with their licenses.
 */
async function bundleAnthropic() {
  const own = new Set(["./providers.js", "./patch.js"]);
  // The SDK's webhook helper needs a package that ships without a license text. TwoUsers never uses webhooks, so it stays out.
  const withoutWebhooks = {
    name: "without-webhooks",
    resolveId: (id) => (id === "standardwebhooks" ? "\0no-webhooks" : null),
    load: (id) => (id === "\0no-webhooks" ? "export class Webhook { constructor() { throw new Error('Webhooks are not part of TwoUsers.'); } }" : null),
  };
  const bundle = await rolldown({ input: join(dist, "fix/anthropic.js"), platform: "node", external: (id) => isBuiltin(id) || own.has(id), plugins: [withoutWebhooks] });
  const { output } = await bundle.write({ dir: join(dist, "fix"), format: "esm", entryFileNames: "anthropic.js", chunkFileNames: "anthropic-sdk/[name].js" });
  await bundle.close();

  const packages = new Set(output.flatMap((chunk) => Object.keys(chunk.modules ?? {})).map((path) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path.replaceAll("\\", "/"))?.[1]).filter(Boolean));
  const notices = [...packages].sort().map((name) => {
    const folder = join(root, "node_modules", name);
    const { version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const file = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
    if (!file) throw new Error(`${name} has no license file, so it can't be bundled.`);
    const notice = existsSync(join(folder, "NOTICE")) ? `\n${readFileSync(join(folder, "NOTICE"), "utf8")}` : "";
    return `${name} ${version} (${license})\n\n${readFileSync(join(folder, file), "utf8")}${notice}`;
  });
  writeFileSync(join(dist, "fix/anthropic-sdk/LICENSES.txt"), notices.join(`\n${"=".repeat(80)}\n\n`));
}
