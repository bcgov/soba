import { db, type Tx } from '../../../../src/core/db/client';
import { openSubmission } from '../../../../src/core/db/repos/submissionRepo';
import { submissions, turnstileSpentTokens } from '../../../../src/core/db/schema';
import { spendTurnstileToken } from '../../../../src/core/db/repos/turnstileSpentTokenRepo';

it.each([true, false])('spends a token only if the insert succeeded (%s)', async (inserted) => {
  const proof = { tokenId: 'digest', expiresAt: new Date() };
  const tx = {
    insert: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    onConflictDoNothing: jest.fn().mockReturnThis(),
    returning: jest.fn().mockResolvedValue(inserted ? [{ id: proof.tokenId }] : []),
  };
  const result = spendTurnstileToken(tx as unknown as Tx, proof);
  if (inserted) await expect(result).resolves.toBeUndefined();
  else await expect(result).rejects.toMatchObject({ statusCode: 403, code: 'turnstile_required' });
  expect(tx.values).toHaveBeenCalledWith({ id: proof.tokenId, expiresAt: proof.expiresAt });
});

it('aborts a newly inserted submission before its first revision when the proof was spent', async () => {
  const tx = {
    insert: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    onConflictDoNothing: jest.fn().mockReturnThis(),
    returning: jest
      .fn()
      .mockResolvedValueOnce([{ id: 'new' }])
      .mockResolvedValueOnce([]),
  };
  const transaction = jest
    .spyOn(db, 'transaction')
    .mockImplementation(async (run) => run(tx as unknown as Tx));
  try {
    await expect(
      openSubmission({
        id: 'new',
        workspaceId: 'workspace',
        formId: 'form',
        formVersionId: 'version',
        actorId: 'public',
        actorDisplayLabel: null,
        confirmationCode: 'confirmation',
        turnstileProof: { tokenId: 'digest', expiresAt: new Date() },
      }),
    ).rejects.toMatchObject({ code: 'turnstile_required' });
    expect(tx.insert.mock.calls).toEqual([[submissions], [turnstileSpentTokens]]);
  } finally {
    transaction.mockRestore();
  }
});
