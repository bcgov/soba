import { ApiErrorCodes } from '@soba/lib';
import { ForbiddenError } from '../../errors';
import { turnstileSpentTokens } from '../schema';
import type { Tx } from '../client';
/** A Turnstile token Cloudflare accepted, ready to be spent by the open it was sent with. */
export interface TurnstileProof {
  /** HMAC of the token; the raw token is never stored. */
  tokenId: string;
  /** When the token stops being valid at Cloudflare. */
  expiresAt: Date;
}
/** Records the token as spent in the caller's transaction; refuses one already spent. */
export const spendTurnstileToken = async (tx: Tx, proof: TurnstileProof): Promise<void> => {
  const rows = await tx
    .insert(turnstileSpentTokens)
    .values({ id: proof.tokenId, expiresAt: proof.expiresAt })
    .onConflictDoNothing({ target: turnstileSpentTokens.id })
    .returning({ id: turnstileSpentTokens.id });
  if (rows.length === 0) {
    throw new ForbiddenError('Verify again before submitting', ApiErrorCodes.turnstile_required);
  }
};
