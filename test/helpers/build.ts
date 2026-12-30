import { execFileSync } from "node:child_process";

/** Browser tests run the built command line, exactly as people do. */
export default function build(): void {
  if (process.env["TWOUSERS_SKIP_BUILD"]) return;
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "inherit" });
}
