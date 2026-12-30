# Leaky Notes

A small notes app that is **insecure on purpose**. TwoUsers uses it for `npx twousers demo` and for its own tests. It only listens on `127.0.0.1`. Never put it on the internet.

- `node server.mjs` starts it with 8 planted mistakes (`holes.mjs`).
- `FIXED=1 node server.mjs` starts it with every mistake corrected (`holes-fixed.mjs`).
- `diff holes.mjs holes-fixed.mjs` shows each fix.
