# How TwoUsers works

A run has three parts: explore, prove who is who, then repeat and judge. Every result comes from a real answer of your app.

All examples here are from Leaky Notes, the practice app behind `npx twousers demo`. Ananya is user A (id 1), Bilal is user B (id 2).

## 1. Exploring

TwoUsers opens three separate browser windows at the same time: one as A, one as B, and one as a **visitor** who isn't signed in. All three follow the same rules ([`explore`](../src/explore/explorer.ts)).

**Where they go.** They start at the home page and follow links, nearest pages first. Addresses that only differ in an id count as one kind, so `/notes/101` and `/notes/102` are both `/notes/:id` ([`shapeOfUrl`](../src/shape.ts)). At most 3 of each kind are opened, which keeps large apps manageable. On each page they press harmless controls such as tabs, menus and "show more", because a lot of data is only loaded then.

**When a page is finished.** Some apps wait a moment before they start, for example while a sign-in library reads its session. TwoUsers gives the first pages more time, remembers the longest pause it saw, and waits a little longer than that from then on ([`Rhythm`](../src/explore/rhythm.ts)).

**What they must not do.** Two layers protect your data:

1. **The network guard** ([`decide`](../src/explore/guard.ts)) looks at every request before it leaves the browser. `GET`, `HEAD` and `OPTIONS` may pass. A `POST` passes only if it is clearly a read: a GraphQL `query`, a session refresh, or an address you listed in `readOnlyPosts`. Everything else is stopped and written down. A `GET` to an address such as `/logout` is stopped as well.
2. **The skip list** ([`createSkipList`](../src/explore/skip.ts)) leaves links and buttons alone that talk about signing out, deleting, paying, sending and similar.

The guard sits in two places. Playwright's own interception doesn't see the later steps of a redirect, or messages a page sends while it closes. Our tests showed that both can reach `/logout`. So a second guard sits on the browser's own network layer ([`Recorder`](../src/explore/recorder.ts)).

WebSockets are blocked, with one exception: the reload channel of a Next.js development server on your own computer. Without it, a Next.js development page doesn't start at all. It carries file names and logs, no app data.

## 2. Proving who is who

Before any test, TwoUsers must know that A and B are two different people who are really signed in ([`WhoIsWho`](../src/replay/who.ts), [`provesIdentity`](../src/judge/identity.ts)). For each of them it looks for an answer that

- contains that person's email or user id,
- doesn't contain the other person's,
- isn't just repeating the request, and
- **a signed-out visitor can't get**,
- and that depends on who asks: the other person gets something else, or never asked for it.

It repeats that request now, after every few tests and at the end. If it fails, the run is **invalid**: exit code 2 and no results at all.

This may look strict. Both of these happened in the prototype:

- *B's session had ended.* The old check still passed, because one leaking page showed B's email to everybody. Every request was then refused, everything looked protected, and a leaking app would have been called clean. That is why a visitor must not be able to get the answer.
- *Both browsers were signed in as A.* Of course "B" saw all of A's data. The tool reported 17 leaks, and none was real. That is why the answer must depend on who asks.

Tokens often end after a few minutes. When that happens during a run, TwoUsers lets the open browser renew the session as it normally would, and **repeats the whole last group of tests**, because every "refused" in it could simply mean "signed out" ([`testReads`](../src/replay/reads.ts)).

## 3. Repeating A's requests as B

The address, the ids and the body stay exactly the same. Only the identity changes ([`Identity`](../src/replay/identity.ts)):

- B's cookies are used, never A's.
- For headers such as `Authorization` or a CSRF token, TwoUsers uses the value that **B's own browser** sent to the same host.
- If A and B send the same value, it is a shared key, such as Supabase's public `apikey`, and stays.
- If B's own value was never seen, the request isn't sent. The result is "couldn't test", not "protected".

A's request is first repeated twice as A. What differs between those two answers changes every time, such as a clock or a random id, and is ignored later.

## 4. The checks, in this order

These are pure functions in [`judge.ts`](../src/judge/judge.ts), without a browser or a network. The order matters, because each check relies on the ones before it.

| | Check | Result | Why it exists | Example |
|---|---|---|---|---|
| 1 | A's own repeat fails | Couldn't test | If A can't use it, B being refused proves nothing | An address that only works once |
| 2 | B gets a redirect or an error | Protected | The app refused B | `GET /api/private-notes/301` answers 404 |
| 3 | The visitor reached this address by following links | Public | It is meant to be seen by everyone | `GET /u/ananya`, a public profile |
| 4 | The address carries its own signature | Signed link | The link itself is the key, as with S3. Anyone who has it can open it | `GET /signed/photo?signature=…` |
| 5 | A's secret text, email or id is in B's answer | see below | This is the proof | `GET /api/notes/101` |
| 6 | B got values that only A had seen | Please check | It may be a leak, or shared content B hadn't opened. Only you know | `GET /api/templates/1` |
| 7 | None of these | Nothing leaked | A 200 can hold an error, an empty list, a sign-in page or B's own data | `GET /api/tasks/401` answers `{"error":"not found"}` with status 200 |

### What counts as proof

[`findProof`](../src/judge/proof.ts) looks for A's secret text, email or user id in **both** answers.

- **A short id only counts in the right place.** The number `1` is everywhere. It only counts in fields such as `userId`, `ownerId` or `createdBy`.
- **Text that was in the request never counts.** `GET /api/search?q=ananya@test.local` answers "0 results for ananya@test.local". That shows nothing B didn't already type.

JSON is read by its values, HTML by its visible text and the data inside the page, and other files by their bytes ([`read`](../src/judge/read.ts)).

### When proof is found

| Did B open this address in normal use? | Then | Result |
|---|---|---|
| No | It is repeated signed out as well | **Leak**. If the proof still comes back: "No sign-in needed", the most serious kind |
| Yes, and A's secret text is in it | | **Leak** |
| Yes, and A's details vanish with a random extra value in the address | A shared copy was served | **Leak (shared cache)** |
| Yes, and B's own details are in it too | | **Shared**, such as a team page |
| Yes, and only A's details are in it | | **Please check** |

The shared cache deserves an example. `GET /api/me` in Leaky Notes keeps one copy per address. Ananya asks first, so Bilal gets *her* account details. Asking for `/api/me?twousers=8f3a…` skips the copy, and Bilal gets his own. That difference is the proof. If B happened to ask first, the copy holds B's details, so TwoUsers starts again at a fresh address that A fills.

## 5. Testing changes

Only with `--test-writes` ([`testWrite`](../src/replay/writes.ts), [`judgeWrite`](../src/judge/writes.ts)). The candidates are `PATCH` and `PUT` requests that the guard stopped while exploring as A.

1. Find an answer where A can read the field, and note its value. Without one, nothing is sent.
2. Send A's own request with A's own value. If even that fails, the test is broken.
3. Send it as B, with one text replaced by a random marker.
4. **Read the record again as A.** Only if the marker is there, it is a leak.
5. Put the original value back as A, and read again to be sure.

A `200` alone proves nothing: `PATCH /api/tasks/401/title` in Leaky Notes answers `{"ok":true}` to everyone but ignores strangers. If B's change landed on B's *own* record, as with `PATCH /api/profile`, that is put back as well. If a session ended during such a test, a refusal says nothing, so the session is renewed and the change is tried again. Pressing Ctrl+C in the middle waits until the record is as it was.

Deleting, creating, and anything about payments, invitations, messages, passwords, emails or permissions is never tried.

## 6. The report

Requests of the same shape become one finding, sorted by how serious they are ([`group`](../src/judge/group.ts)). The report is one HTML file that loads nothing from the internet and contains no scripts. Everything from your app is escaped, because an app's answer could contain anything ([`escapeHtml`](../src/report/html.ts)). Sessions and tokens are removed from every text first ([`Redactor`](../src/redact.ts)).

## How we know the checks are right

- Every situation above has a test, and the table of required results runs with a real browser ([`required-results.test.ts`](../test/e2e/required-results.test.ts)).
- `npm run test:rules` removes one rule at a time and expects a test to fail. If none does, the rule isn't really tested ([`rules-to-remove.mjs`](../scripts/rules-to-remove.mjs)).
- Random tests check three promises: text from the request never counts as proof, the order of requests never changes a result, and two identical sessions never prove two people ([`properties.test.ts`](../test/unit/properties.test.ts)).
