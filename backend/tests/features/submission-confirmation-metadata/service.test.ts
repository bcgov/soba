import { getSubmissionConfirmationMetadata } from '../../../src/features/submission-confirmation-metadata/service';
import * as formRepo from '../../../src/core/db/repos/formRepo';
import * as audienceRepo from '../../../src/core/db/repos/audienceSettingRepo';
import * as confirmationRepo from '../../../src/features/form-settings/confirmation/repo';
import type { ConfirmationSettings } from '@soba/lib';

jest.mock('../../../src/core/db/repos/formRepo');
jest.mock('../../../src/core/db/repos/audienceSettingRepo');
jest.mock('../../../src/features/form-settings/confirmation/repo');

describe('getSubmissionConfirmationMetadata service', () => {
  const workspaceId = 'ws-123';
  const formId = 'form-456';

  const mockForm = { id: formId, workspaceId, name: 'Test Form' };
  const mockPublicAudience = {
    own: { mode: 'public' as const },
    workspace: { mode: 'private' as const },
  };
  const mockPrivateAudience = {
    own: null,
    workspace: { mode: 'private' as const },
  };
  const mockPublicWorkspaceAudience = {
    own: null,
    workspace: { mode: 'public' as const },
  };
  const mockSettings: ConfirmationSettings = {
    allowSubmitterEmailCopy: true,
    showConfirmationId: true,
    allowSubmissionUrlSharing: false,
    hideSubmissionContentOnSuccess: false,
  };
  const mockSettingsRow = {
    own: mockSettings,
    workspace: mockSettings,
    inherit: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns metadata with isPublic=true for form-level public audience', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(mockSettingsRow);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result).toEqual({
      formId,
      isPublic: true,
      confirmationSettings: mockSettings,
    });
  });

  it('returns metadata with isPublic=false for private form and workspace', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPrivateAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(mockSettingsRow);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result).toEqual({
      formId,
      isPublic: false,
      confirmationSettings: mockSettings,
    });
  });

  it('returns isPublic=true when form inherits public workspace audience', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicWorkspaceAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(mockSettingsRow);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result?.isPublic).toBe(true);
  });

  it('returns null when form not found', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(null);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result).toBeNull();
    expect(audienceRepo.findFormAudience).not.toHaveBeenCalled();
  });

  it('returns null when audience setting not found', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(null);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result).toBeNull();
  });

  it('returns null when confirmation settings not found', async () => {
    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(null);

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result).toBeNull();
  });

  it('includes all confirmation settings in response', async () => {
    const customSettings: ConfirmationSettings = {
      allowSubmitterEmailCopy: false,
      showConfirmationId: false,
      allowSubmissionUrlSharing: true,
      hideSubmissionContentOnSuccess: true,
    };
    const customSettingsRow = {
      own: customSettings,
      workspace: customSettings,
      inherit: false,
    };

    (formRepo.getFormById as jest.Mock).mockResolvedValueOnce(mockForm);
    (audienceRepo.findFormAudience as jest.Mock).mockResolvedValueOnce(mockPublicAudience);
    (confirmationRepo.findConfirmationSettings as jest.Mock).mockResolvedValueOnce(
      customSettingsRow,
    );

    const result = await getSubmissionConfirmationMetadata(workspaceId, formId);

    expect(result?.confirmationSettings).toEqual(customSettings);
  });
});
