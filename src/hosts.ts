/** Services an app talks to that belong to someone else. Requests to them are never repeated, even if the config lists them. */
const THIRD_PARTIES = [
  "google-analytics.com", "analytics.google.com", "googletagmanager.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com",
  "segment.io", "segment.com", "mixpanel.com", "amplitude.com", "posthog.com", "plausible.io", "usefathom.com", "hotjar.com", "hotjar.io", "clarity.ms",
  "fullstory.com", "logrocket.io", "logrocket.com", "sentry.io", "bugsnag.com", "datadoghq.com", "newrelic.com", "nr-data.net", "vercel-insights.com", "vercel-scripts.com",
  "stripe.com", "stripe.network", "paypal.com", "razorpay.com", "braintreegateway.com", "braintree-api.com", "adyen.com", "squareup.com", "paddle.com", "lemonsqueezy.com",
  "facebook.com", "facebook.net", "twitter.com", "x.com", "linkedin.com", "tiktok.com", "intercom.io", "intercomcdn.com", "crisp.chat", "zendesk.com", "hubspot.com",
  "recaptcha.net", "hcaptcha.com", "challenges.cloudflare.com", "cloudflareinsights.com", "launchdarkly.com", "optimizely.com", "statsig.com", "maps.googleapis.com", "fonts.googleapis.com",
];

export function isThirdParty(host: string): boolean {
  const name = host.replace(/:\d+$/, "").toLowerCase();
  return THIRD_PARTIES.some((party) => name === party || name.endsWith(`.${party}`));
}
