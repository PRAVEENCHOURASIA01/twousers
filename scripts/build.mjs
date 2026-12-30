// Compiles the TypeScript and copies the fonts next to the report code.
import { execFileSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(root, "dist"), { recursive: true, force: true });
execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", join(root, "tsconfig.json")], { stdio: "inherit" });
cpSync(join(root, "src/report/fonts"), join(root, "dist/report/fonts"), { recursive: true, filter: (path) => !path.endsWith("README.md") });
