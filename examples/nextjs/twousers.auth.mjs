// Signs in without a person, for build servers. The passwords come from environment variables.
export async function signIn(page, user) {
  await page.goto("/login");
  await page.fill('[name="email"]', user.email);
  await page.fill('[name="password"]', user.who === "a" ? process.env.PASSWORD_A : process.env.PASSWORD_B);
  await page.click("button");
  await page.waitForURL((url) => !url.pathname.includes("login"));
}
