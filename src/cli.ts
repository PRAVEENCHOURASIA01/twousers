#!/usr/bin/env node
import { main } from "./main.js";

process.exitCode = await main(process.argv.slice(2), process.cwd());
// An open prompt or socket must not keep the terminal busy after the work is done.
setTimeout(() => process.exit(), 300).unref();
