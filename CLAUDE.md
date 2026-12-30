# TwoUsers: rules for anyone (or anything) working on this code

TwoUsers answers one question about a web app you own: **"Can user B see or change user A's private data?"**
It explores the app as two test users, repeats A's requests as B, and shows where A's data came back to B, with proof.

The moment to protect: `npx twousers demo` → about a minute → a report with 8 leaks, A's secret note sitting in B's column.

If the session restarts, read this file and `PLAN.md` (and `TWOUSERS_MASTER_PROMPT.md` if it is present), then carry on from the first empty box.

## How to work
- Make decisions and keep going. Stop only for a missing login, or for anything that touches files, repos or accounts outside this project.
- Tick a box in `PLAN.md` only after its check passes. Commit after every phase.
- Use current stable package versions; check the registry and official docs.
- Report honestly. Never weaken a test, change an expected result, or special-case the practice app to get a pass.

## Rules that can't be broken
1. **Only apps the person controls.** `localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, `*.test` work directly. Anything else must serve the token from `twousers init` at `/.well-known/twousers.txt`, checked at the start of every run. No flag skips this. (`src/ownership.ts`)
2. **Read-only by default, enforced on the network.** Requests that could change something are stopped before leaving the browser. Skipping risky buttons is only the second layer. (`src/explore/guard.ts`)
3. **Never say "secure" or "safe".** Say what was tested, what was found, what was not tested.
4. **A broken test is never a pass.** If A and B can't be proven to be two different signed-in people, the run is invalid and reports no results.
5. **Real responses decide leaks. AI never does.**
6. **Nothing leaves the machine** except requests to the tested app and AI requests the person approves. No telemetry.
7. **Sessions are secrets.** Kept in `.twousers/` (owner-only, git-ignored). Never print cookies, tokens or auth headers anywhere. (`src/redact.ts`)

## Commands and exit codes
`demo`, `init`, `login a|b`, `run [--test-writes]`, `verify <id>`, `fix <id>`, `report`.
`0` no leaks found · `1` leaks found · `2` invalid run · `3` setup problem. "Please check" fails a run only with `--strict`.

## Exploring (`src/explore/`)
- Three separate contexts: A, B and a signed-out visitor N, all with the same rules. Breadth first, at most 3 addresses per shape, 80 pages, 5 minutes, 5 requests a second. Say when a limit was reached.
- `rhythm.ts` learns how long this app needs before a page is finished. `openSignedIn` in `session.ts` checks that a restored session really arrived.
- The guard allows GET/HEAD/OPTIONS, GraphQL queries (every operation checked), session refreshes and `readOnlyPosts`. Everything else is stopped and recorded.
- Skip links and buttons about signing out, deleting, paying, sending, inviting, cancelling, revoking, resetting. No forms, dialogs dismissed, no service workers, no other sites.
- Other API hosts need approval in the config. Third parties are never repeated.

## Judging (`src/judge/`, pure functions, no browser, no network)
Prove who is who first (before testing, every 50 requests, at the end). Then, in exactly this order:
1. A's own repeat fails → Couldn't test
2. B gets a redirect or error → Protected
3. The visitor reached it while exploring → Public
4. The address carries its own signature → Signed link
5. Proof (A's secret, email, or id in an owner field; never anything already in the request) → Leak / Leak (shared cache) / Shared / Please check
6. Values only A had seen → Please check
7. Otherwise → Nothing leaked

## Testing changes (`--test-writes`)
Only local apps, or a proven host with `"disposableData": true`. Only PATCH/PUT the guard stopped. Send as B with a marker, **read back as A**, put the original back and confirm it. Never DELETE, payments, invitations, messages, passwords, emails or permissions.

## Design
Colour shows whose data it is: A is always blue (`#1D56C9` on `#E3ECFD`), B is always orange (`#A8480A` on `#FCEBDD`). Never use either for anything else. Colour is never the only signal. Plain English first, security terms in small text after.

## Checks
`npm run typecheck` · `npm test` · `npm run test:e2e` · `npm run test:rules` · `npm run test:package` · `npm run test:nextjs` (also with `-- --dev`)

Commit only after they pass. `npm run site` rebuilds the site and the README picture from a real demo run. The docs are checked against the code by `test/unit/docs.test.ts`.
