/** Cloudflare's published test secrets: always pass, always fail, already spent. */
export const TURNSTILE_TEST_SECRETS: ReadonlySet<string> = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);
export const isTestSecret = (secret: string): boolean => TURNSTILE_TEST_SECRETS.has(secret);
