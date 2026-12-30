import type { Browser } from "playwright-core";
import type { PracticeUser } from "../../practice/leaky-notes/server.mjs";
import { explore, type Exploration, type ExploreOptions } from "../../src/explore/explorer.js";
import { Limiter } from "../../src/limiter.js";
import { saveSession, type Session } from "../../src/session.js";

/** Signs in to a practice app through its real sign-in page. */
export async function signIn(browser: Browser, url: string, user: Pick<PracticeUser, "email" | "password">): Promise<Session> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${url}/login`);
  await page.fill('[name="email"]', user.email);
  await page.fill('[name="password"]', user.password);
  await page.click("button");
  await page.waitForURL((address) => !address.pathname.includes("login"));
  await page.waitForLoadState("networkidle");
  const session = await saveSession(context);
  await context.close();
  return session;
}

export function exploreAs(browser: Browser, url: string, session: Session | null, options: Partial<ExploreOptions> = {}): Promise<Exploration> {
  return explore(browser, {
    who: session ? "a" : "n",
    app: new URL(url),
    startPages: [],
    readOnlyPosts: [],
    skipWords: [],
    maxPages: 80,
    deadline: Date.now() + 60_000,
    limiter: new Limiter(200),
    session,
    ...options,
  });
}
