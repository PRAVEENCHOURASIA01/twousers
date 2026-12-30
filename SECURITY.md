# Security

## Use it responsibly

Only test apps that you own, or that you have **written permission** to test. Testing someone else's app without permission is illegal in many countries, even when nothing breaks.

TwoUsers helps you stay within that:

- It works directly only with apps on your own computer. Any other address must first serve a random text that only someone who controls the app can put there. There is no option to skip this.
- Use test accounts, never real customers. The report contains data of the two users you test with.
- `--test-writes` changes records and puts them back. Use it only where that is acceptable.

## Report a problem in TwoUsers

Please don't open a public issue for a security problem. Use **[Report a vulnerability](https://github.com/PRAVEENCHOURASIA01/twousers/security/advisories/new)** on GitHub, which only the maintainer can read. Say what happens, how to repeat it, and which version you used. You should get an answer within a week.

These are especially important:

- a cookie, token or password that ends up in a report, a log, the terminal or an AI request
- a request that changes something and still leaves the browser while exploring
- a way to test an app without proving control over it
- text from a tested app that runs as code in the report
- a run that says "no leaks found" although user B wasn't really signed in

Fixes are made for the newest version.

`practice/` and `examples/nextjs/` are insecure on purpose. Problems in them are intended, except when one could affect the computer they run on.
