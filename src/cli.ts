#!/usr/bin/env node
import { handleInterrupts } from "./interrupt.js";
import { main } from "./main.js";

handleInterrupts((text) => void process.stderr.write(text), (code) => process.exit(code));
process.exitCode = await main(process.argv.slice(2), process.cwd());
// An open prompt or socket must not keep the terminal busy after the work is done.
setTimeout(() => process.exit(), 300).unref();
