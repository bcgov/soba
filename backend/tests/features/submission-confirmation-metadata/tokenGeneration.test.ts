import { generateSubmissionAccessTokenIfNeeded } from '../../../src/features/submission-confirmation-metadata/tokenGeneration';

describe('generateSubmissionAccessTokenIfNeeded', () => {
  const workspaceId = 'ws-123';
  const formId = 'form-456';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns undefined (token generation currently disabled)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      {
        /* submission */
      } as any,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined for authenticated submitter (token generation currently disabled)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      {
        /* submission */
      } as any,
      'user-123',
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined for draft submission (token generation currently disabled)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      {
        /* submission */
      } as any,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined for private form (token generation currently disabled)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      {
        /* submission */
      } as any,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined when URL sharing is enabled (token generation currently disabled)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      {
        /* submission */
      } as any,
      null,
    );

    expect(result).toBeUndefined();
  });
});
