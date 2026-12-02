import {
  generateSubmissionAccessTokenIfNeeded,
} from '../../../src/features/submission-confirmation-metadata/tokenGeneration';
import type { SubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';
import * as audienceRepo from '../../../src/core/db/repos/audienceSettingRepo';
import * as confirmationRepo from '../../../src/features/form-settings/confirmation/repo';
import * as tokenService from '../../../src/core/services/submissionAccessToken';

jest.mock('../../../src/core/db/repos/audienceSettingRepo');
jest.mock('../../../src/features/form-settings/confirmation/repo');
jest.mock('../../../src/core/services/submissionAccessToken');

describe('generateSubmissionAccessTokenIfNeeded', () => {
  const workspaceId = 'ws-123';
  const formId = 'form-456';
  const submissionId = 'sub-789';

  const mockPublicAudience = {
    own: { mode: 'public' as const },
    workspace: { mode: 'private' as const },
  };
  const mockPrivateAudience = {
    own: null,
    workspace: { mode: 'private' as const },
  };

  const baseMockSubmission: SubmitterSubmission = {
    id: submissionId,
    formId,
    workspaceId,
    submitterId: null,
    isDraft: false,
    isPending: false,
    submittedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };

  const mockSettingsSharingDisabled = {
    allowSubmitterEmailCopy: true,
    showConfirmationId: true,
    allowSubmissionUrlSharing: false,
    hideSubmissionContentOnSuccess: false,
  };

  const mockSettingsSharingEnabled = {
    allowSubmitterEmailCopy: true,
    showConfirmationId: true,
    allowSubmissionUrlSharing: true,
    hideSubmissionContentOnSuccess: false,
  };

  const mockToken = 'sub-789.1702345678000.abc123def456';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('generates token when all conditions are met', async () => {
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(
      mockSettingsSharingDisabled,
    );
    (tokenService.getSubmissionAccessTokenService as jest.Mock).mockReturnValueOnce({
      generateToken: jest.fn().mockReturnValueOnce(mockToken),
    });

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBe(mockToken);
  });

  it('returns undefined for authenticated submitter (userId provided)', async () => {
    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      'user-123',
    );

    expect(result).toBeUndefined();
    expect(audienceRepo.findFormAudience).not.toHaveBeenCalled();
  });

  it('returns undefined for draft submission', async () => {
    const draftSubmission = { ...baseMockSubmission, isDraft: true };

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      draftSubmission,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined for private form', async () => {
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPrivateAudience);

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined when URL sharing is enabled', async () => {
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(
      mockSettingsSharingEnabled,
    );

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined when audience lookup fails', async () => {
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(null);

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('returns undefined when confirmation settings lookup fails', async () => {
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(null);

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBeUndefined();
  });

  it('calls token service with correct submission ID', async () => {
    const mockGenerateToken = jest.fn().mockReturnValueOnce(mockToken);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(
      mockSettingsSharingDisabled,
    );
    const mockTokenService = {
      generateToken: mockGenerateToken,
    };
    (tokenService.getSubmissionAccessTokenService as jest.Mock).mockReturnValueOnce(
      mockTokenService as any,
    );

    const result = await generateSubmissionAccessTokenIfNeeded(
      workspaceId,
      formId,
      baseMockSubmission,
      null,
    );

    expect(result).toBe(mockToken);
    expect(mockGenerateToken).toHaveBeenCalledWith(submissionId);
  });
});
