#!/usr/bin/env node
// Everything else is loaded after this check, because an older Node.js would stop with an error nobody understands.
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  process.stderr.write(`\n  TwoUsers needs Node.js 22.12 or newer, and this is ${process.versions.node}.\n\n  Get a newer version from https://nodejs.org, then run the command again.\n\n`);
  process.exit(3);
}

const { handleInterrupts } = await import("./interrupt.js");
const { main } = await import("./main.js");
handleInterrupts((text) => void process.stderr.write(text), (code) => process.exit(code));
process.exitCode = await main(process.argv.slice(2), process.cwd());
// An open prompt or socket must not keep the terminal busy after the work is done.
setTimeout(() => process.exit(), 300).unref();

export {};
