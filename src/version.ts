import { readFileSync } from "node:fs";

/** The version from package.json, so it is written in one place only. */
export const VERSION: string = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
