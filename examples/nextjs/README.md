# Example: a Next.js app with 3 mistakes

A small App Router app that is **insecure on purpose**, to show TwoUsers on a real framework. Don't put it on the internet.

```bash
npm install
npm run build
npm start
```

In a second terminal, in this folder:

```bash
PASSWORD_A=practice-ananya PASSWORD_B=practice-bilal npx twousers run
```

`twousers.config.json` and `twousers.auth.mjs` are already here, so there is nothing to set up. You should see 3 leaks:

| Route | The mistake |
|---|---|
| `GET /notes/:id` | The page checks that you are signed in, not that the note is yours |
| `GET /api/receipts/:id` | Works without signing in |
| `GET /export/:id` | Trusts the user id in the address |

Two routes look similar but are fine: `GET /api/profile` returns your own data, and `GET /api/drafts/:id` answers 404 for someone else's draft.

`npx twousers fix notes` finds the file behind a finding. `twousers.yml` is a GitHub Actions workflow that does all of this on every push.
