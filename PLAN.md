# Plan

Tick a box only after its check passes.

- [x] **0. Setup:** tool check, `CLAUDE.md`, `PLAN.md`, project skeleton in strict TypeScript.
- [x] **1. Practice app:** all 8 leaks and all traps, with tests proving each behaves as described, in both leaky and fixed modes.
- [x] **2. Judge:** every rule and its tests, using saved requests and no browser.
- [x] **3. Explorer:** network guard first, then exploring. No sign-out or delete ever reaches the app.
- [x] **4. Full run:** every row of "Required results" passes.
- [x] **5. Writes, bearer tokens, IndexedDB and parallel testing.**
- [x] **6. Commands and report.**
- [x] **7. AI fix** and its measurement.
- [x] **8. Demo site.**
- [x] **9. Quality:** every test in section 11 of the brief.
- [x] **10. Docs:** README, HOW_IT_WORKS, LEARN, SECURITY, LICENSE.
- [x] **11. Publish:** GitHub, Vercel, npm, release workflow, checked from the outside.
- [x] **12. Final review:** reread the whole brief line by line, fix anything missing or weak.

## Notes
- Phase 7: there is no AI key on this machine, so the fix score was not measured with a real model. The measurement itself is tested with known answers. Run `ANTHROPIC_API_KEY=... npm run eval:fixes` to get the number.
- Docker is not installed here, so Supabase was tested with a stand-in server and the real `supabase-js` client, not with real Supabase.
- Phase 11: `twousers@0.1.0` was published on 30 December 2026. Run from npm in empty folders with an empty cache, `npx twousers@latest demo` found the 8 leaks (exit code 1) and `--fixed` found none (exit code 0). The file on npm has the same checksum as the one built here.
- The release workflow has never run. It needs the trusted publisher entered once on npmjs.com: user `PRAVEENCHOURASIA01`, repository `twousers`, workflow `release.yml`, no environment, staged publishing only. Enter it right before the next release, because the setting expires if it isn't used soon.
