/** Query names that carry a signature or access token, as used by S3, CloudFront, Google Cloud, Azure, Supabase and Firebase. */
const SIGNATURE_PARAMS = new Set([
  "x-amz-signature", "x-goog-signature", "signature", "sig", "token", "access_token", "accesstoken", "auth_token", "jwt",
  "share_token", "sharetoken", "signed", "hmac", "download_token", "x-amz-security-token", "x-amz-credential", "x-goog-credential",
]);

/** True for query names that usually carry a signature or token, whatever the value. */
export const isSignatureName = (name: string): boolean => SIGNATURE_PARAMS.has(name.toLowerCase());

/** Names of query values in this address that work like a password: anyone who has the link can open it. */
export function signatureParams(address: string): string[] {
  return [...new URL(address).searchParams]
    .filter(([name, value]) => isSignatureName(name) && value.length >= 16)
    .map(([name]) => name);
}

export function isSignedLink(address: string): boolean {
  return signatureParams(address).length > 0;
}
