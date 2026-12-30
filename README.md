# TwoUsers

**Can user B see or change user A's private data?**

TwoUsers answers that for a web app you own. You sign in as two test users. It explores the app by itself as each of them, repeats A's requests as B, and shows every place where A's data came back to B, with proof.

```bash
npx twousers demo
```

That needs Node.js 22.12 or newer and no setup. It starts a small practice app on your computer, tests it in under a minute and opens a report with 8 leaks. Every leak looks like this:

![A finding. "Anyone signed in can read other people's notes", GET /api/notes/:id. Two columns, "What A sees" and "What B got", both show the same note with user A's secret text marked in blue.](docs/finding.png)

Blue is always A's data. Blue in B's column is a leak. See the [whole sample report](https://twousers.vercel.app/sample-report) on [twousers.vercel.app](https://twousers.vercel.app).

## Why this check

Most apps check that you are signed in. Many forget to check that the record you ask for is **yours**. Then changing `/api/notes/101` to `/api/notes/102` opens someone else's note. Security people call this IDOR or BOLA, and it is [first in the OWASP API Security Top 10](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/). It is easy to miss when an AI tool writes the code, because the app looks fine as long as you only use one account.

Asking "did B get a 200?" doesn't find it reliably. On the practice app, B gets a 200 for 38 of the 41 requests TwoUsers repeats. Only 12 of those are real leaks. TwoUsers reports those 12, grouped into 8 findings, and none of the other 26 as a leak. You can measure this yourself with `npm run eval:naive`.

## Use it on your own app

You need two **test accounts** in your app, A and B. Sign in as A once and save a short secret sentence somewhere private, such as a note or a profile field. That sentence is the best proof TwoUsers can find. Do the same for B with a different sentence.

**1. Answer a few questions.** This writes `twousers.config.json`.

```bash
npx twousers init
```

**2. Sign in as both people.** A real browser opens and you sign in by hand. Only the session is saved, never the password.

```bash
npx twousers login a
npx twousers login b
```

**3. Run it.** It explores, tests and writes a report to `.twousers/report.html`.

```bash
npx twousers run
```

**4. Fix what it found, then test that one thing again.**

```bash
npx twousers verify notes
```

Normally TwoUsers only reads. To test whether B can also **change** A's data, use `npx twousers run --test-writes`. It changes one text of A's records as B, reads the record again as A, and puts the original text back.

Your development server (`npm run dev`) works fine. If your app runs on another address than your own computer, `init` gives you a short text that your app must serve at `/.well-known/twousers.txt`. This proves that you control it, and it can't be skipped.

### Commands and options

| Command | What it does |
|---|---|
| `twousers demo` | Tests the practice app. Add `--fixed` to see it with every mistake corrected |
| `twousers init` | Asks for your app's address, two emails and two secret texts |
| `twousers login a`, `login b` | Opens a browser to sign in |
| `twousers run` | Explores, tests and writes the report |
| `twousers verify <id>` | Tests one finding again |
| `twousers fix <id>` | Shows the code behind a finding, and can ask an AI for a change |
| `twousers report` | Opens the last report |

| Option | |
|---|---|
| `--test-writes` | Also test whether B can change A's data |
| `--max-pages 80`, `--max-minutes 5` | How much to explore, for each user |
| `--headed` | Show the browser while it explores |
| `--json` | Print the result as JSON |
| `--strict` | Treat "please check" like a leak |

Exit codes: `0` no leaks found, `1` leaks found, `2` the run was invalid and gives no results, `3` setup problem.

<details>
<summary>Settings in <code>twousers.config.json</code></summary>

| Setting | Use it when |
|---|---|
| `startPages` | A page isn't linked anywhere, for example `["/reports/2026"]` |
| `apiHosts` | Your app gets data from another host or port, for example `["localhost:4000"]`. TwoUsers names the hosts it saw |
| `readOnlyPosts` | A `POST` address only reads, for example `["/api/search"]` |
| `skipWords` | Your app isn't in English, for example `["Abmelden", "Löschen"]` for buttons it must not press |
| `whoami` | Your app never shows an email or user id. Give an address that returns the signed-in person |
| `users.a.id`, `users.b.id` | TwoUsers can't find a user id by itself |
| `disposableData` | You want `--test-writes` on an app that isn't on your computer, and its data may change |
| `limits` | `{ "pages": 80, "minutes": 5, "requestsPerSecond": 5 }` |
| `ai` | You want `fix` to use another model or a model on your computer |

</details>

## In CI

A build server can't sign in by hand, so add a file called `twousers.auth.mjs` next to your config. The passwords come from environment variables:

```js
export async function signIn(page, user) {
  await page.goto("/login");
  await page.fill('[name="email"]', user.email);
  await page.fill('[name="password"]', user.who === "a" ? process.env.PASSWORD_A : process.env.PASSWORD_B);
  await page.click("button");
  await page.waitForURL((url) => !url.pathname.includes("login"));
}
```

`page` is a normal [Playwright](https://playwright.dev/docs/api/class-page) page. Then start your app in the workflow and run `npx twousers run`. The build fails when a leak is found. [`examples/nextjs`](examples/nextjs) is a complete Next.js project with this file, and [`twousers.yml`](examples/nextjs/twousers.yml) is a GitHub Actions workflow you can copy.

## What it doesn't test

Finding nothing doesn't mean there is nothing. Every report has a section that lists what was **not** tested. In general:

- **Only what it can reach.** It follows links and presses harmless buttons. It never submits forms, uploads files or uses WebSockets. Pages behind those can be missing. You can add them as `startPages`.
- **Only two people and a signed-out visitor.** Admin roles, teams and paid plans need their own tests.
- **Only one direction.** It repeats A's requests as B, not B's as A.
- **Not every change.** `--test-writes` tries `PATCH` and `PUT` on text fields. It never deletes, creates, pays, invites or sends anything.
- **Supabase only with a stand-in so far.** TwoUsers knows Supabase's addresses and explains findings in terms of Row Level Security. This was tested with the real `supabase-js` client against a small stand-in server. **Real Supabase hasn't been tested yet.**
- **Firebase in part.** Sessions in IndexedDB work. Firestore's live channel uses `POST` and can't be repeated as another person, so data that only travels through it isn't tested.
- **Google sign-in can refuse** a browser that is controlled by a program. Test accounts with an email and password work best.

## How it compares

All of these are good at something else. This is what their own documentation says, checked in December 2026.

| | You give it | Who explores | How it decides |
|---|---|---|---|
| **TwoUsers** | A running app and two test accounts | TwoUsers | A's own data is in B's answer. For changes, it reads the record again |
| [Autorize](https://github.com/Quitten/Autorize) for Burp Suite | Burp, and the cookie of the user with fewer rights | You, by browsing the app | Compares the answers. For unclear ones you add a fingerprint |
| [Access Control Testing](https://www.zaproxy.org/docs/desktop/addons/access-control-testing/) for ZAP | The users, and which pages each of them may open | You or ZAP's spider | Compares what each user reached with your rules |
| [access-control-testing](https://github.com/peerigon/access-control-testing) | An OpenAPI file with annotations, and the rules in code | Nobody, it uses the file | Compares the status codes with your rules |
| [Supabase advisors](https://supabase.com/docs/guides/observability/advisors) | A Supabase project | Nobody, it reads the database | Looks for risky patterns, such as a table without Row Level Security |
| [pgTAP tests](https://supabase.com/docs/guides/database/postgres/testing-row-level-security) for Supabase | Tests you write | Nobody | Your own assertions about each rule |

Choose **Autorize** if you test apps for a living and want to see and steer every request. Choose **ZAP** if you have many roles and know which page each may open. Choose an **OpenAPI tool** if your API is fully described. Use the **Supabase** tools as well if you use Supabase: they check the database itself, also the parts your app never asks for. TwoUsers is for the case where you have a running app, no security team and no description of what should be allowed.

## Help from an AI, if you want it

`npx twousers fix <id>` finds the code behind a finding without any AI. If you set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, or point `ai.baseUrl` at a model on your computer, it can also ask for a change.

- You see **every word** before it is sent, and nothing is sent without your yes.
- It contains the route, the kind of leak, the shape of the answer with all values removed, and the code of that route. Keys, passwords and email addresses are taken out of the code. Sessions and answers are never sent.
- The suggestion is saved as a diff in `.twousers/fixes/`. It is never applied for you.

By default it uses `claude-opus-5-6` or `gpt-6.3-astra`. You can set another one with `"ai": { "model": "..." }`. If your Anthropic organization uses zero data retention, choose `claude-opus-5-5`, because Claude Opus 5.6 [needs 30 days of retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention#model-specific-data-retention-requirements). When Claude declines a question about a security mistake, Anthropic's API may answer with another Claude model instead, and TwoUsers tells you which one answered.

AI never decides what is a leak. How often its suggestions really work can be measured with `npm run eval:fixes`. No number is published yet, because it hasn't been run with a real model.

## What leaves your computer

Requests to the app you are testing, and AI requests you approve. Nothing else: no telemetry, no account, no update check.

Sessions are kept in `.twousers/`, readable only by you and ignored by git. Cookies, tokens and passwords are never written to a report, a log or an AI request. The report does contain data of your two test users, so treat it like the test accounts themselves.

## Learn more

- [How it works](docs/HOW_IT_WORKS.md): exploring, proving who is who, and every check with an example
- [Learn the ideas behind it](docs/LEARN.md): cookies, tokens, IDOR, caching mistakes, Row Level Security and more, linked to the code
- [Reporting a problem, and using this responsibly](SECURITY.md)

## Working on TwoUsers

```bash
npm install
npx playwright-core install chromium
npm run build
npm test                # rules and functions, about 3 seconds
npm run test:e2e        # real browsers, about a minute
npm run test:rules      # removes each rule and checks that a test notices
npm run test:package    # installs the packed result and runs the demo
npm run test:nextjs     # the Next.js example
```

MIT license. Fonts are [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), both under the SIL Open Font License. The Anthropic SDK is bundled under the Apache License 2.0.
