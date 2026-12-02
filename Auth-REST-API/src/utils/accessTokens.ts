import { createHash, randomBytes } from 'crypto';

// Every personal access token starts with this, so the auth middleware can tell
// one from a session token (a UUID) without a database lookup, and so a leaked
// token is easy to recognise in logs or secret scanners.
export const ACCESS_TOKEN_PREFIX = 'tw_pat_';

// How many characters of a token are kept in clear for display ("tw_pat_Ab3dE9…").
const DISPLAY_PREFIX_LENGTH = ACCESS_TOKEN_PREFIX.length + 6;

export function isAccessToken(token: string): boolean {
  return token.startsWith(ACCESS_TOKEN_PREFIX);
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A new token: 32 random bytes, so it can't be guessed; the hash is what gets stored. */
export function generateAccessToken(): { token: string; tokenHash: string; prefix: string } {
  const token = ACCESS_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, tokenHash: hashAccessToken(token), prefix: token.slice(0, DISPLAY_PREFIX_LENGTH) };
}
