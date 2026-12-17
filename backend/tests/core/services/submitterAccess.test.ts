jest.mock('../../../src/core/db/repos/formSubmitAccessRepo', () => ({
  hasFormSubmitAccess: jest.fn(),
}));
jest.mock('../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  findSubmitterSubmission: jest.fn(),
}));
jest.mock('../../../src/core/services/publicUser', () => ({
  getPublicUser: jest.fn(),
}));
jest.mock('../../../src/core/services/submissionAccessToken', () => ({
  validate: jest.fn(),
}));
jest.mock('../../../src/features/form-settings/confirmation/availability', () => ({
  isConfirmationScreenAvailable: jest.fn(),
}));

import { hasFormSubmitAccess } from '../../../src/core/db/repos/formSubmitAccessRepo';
import { findSubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';
import { getPublicUser } from '../../../src/core/services/publicUser';
import { validate } from '../../../src/core/services/submissionAccessToken';
import { isConfirmationScreenAvailable } from '../../../src/features/form-settings/confirmation/availability';
import {
  checkSubmissionReadAccess,
  isSubmitterAllowed,
  SubmitterOperation,
  type SubmitterOperationCode,
} from '../../../src/core/services/submitterAccess';
import { Permissions } from '../../../src/core/db/codes';
import { storedSubmission } from '../api/submit/storedSubmission';

const mockFormPermission = jest.mocked(hasFormSubmitAccess);
const mockRead = jest.mocked(findSubmitterSubmission);
const mockPublicUser = jest.mocked(getPublicUser);
const mockValidate = jest.mocked(validate);
const mockConfirmationAvailable = jest.mocked(isConfirmationScreenAvailable);

const caller = { actorId: 'u1', idpCode: 'idir' };
const target = { workspaceId: 'ws1', formId: 'f1', submissionId: 's1' };
const { read, download, write, upload, deleteFile, render } = SubmitterOperation;
const NO_PERMISSIONS = { form: { permissions: [] } };
const UPDATE = { form: { permissions: [Permissions.submission_update] } };
const CREATE_ONLY = { form: { permissions: [Permissions.submission_create] } };

beforeEach(() => {
  mockFormPermission.mockReset();
  mockRead.mockReset();
  mockPublicUser.mockReset().mockResolvedValue({ id: 'public-user', displayLabel: null });
  mockValidate.mockReset().mockReturnValue(false);
  mockConfirmationAvailable.mockReset().mockResolvedValue(true);
});

describe('isSubmitterAllowed', () => {
  it('separates participant access from confirmation settings and allows print without answer display', async () => {
    const owner = storedSubmission({
      workflowState: 'submitted',
      form: { showSubmissionAnswers: false, allowSubmitterPrint: false },
    });
    await expect(
      checkSubmissionReadAccess(owner, caller, { operation: 'data' }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      checkSubmissionReadAccess(owner, caller, { operation: 'render' }),
    ).resolves.toMatchObject({ allowed: true });

    mockValidate.mockReturnValue(true);
    await expect(
      checkSubmissionReadAccess(owner, caller, { operation: 'data', token: 'valid' }),
    ).resolves.toMatchObject({ allowed: false });
    await expect(
      checkSubmissionReadAccess(owner, caller, { operation: 'render', token: 'valid' }),
    ).resolves.toMatchObject({ allowed: false });
    owner.form.allowSubmitterPrint = true;
    await expect(
      checkSubmissionReadAccess(owner, caller, { operation: 'render', token: 'valid' }),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('uses the submitted-read rule for anonymous read and render', async () => {
    const publicCaller = { actorId: 'public-user', idpCode: 'public' };
    mockRead.mockResolvedValue(
      storedSubmission({
        workflowState: 'submitted',
        submittedBy: 'public-user',
        role: null,
      }),
    );

    await expect(isSubmitterAllowed(read, target, publicCaller)).resolves.toBe(false);
    await expect(isSubmitterAllowed(render, target, publicCaller)).resolves.toBe(false);
  });

  it('allows a shared anonymous submission through render only when answer and print rules pass', async () => {
    const visitor = { actorId: 'u2', idpCode: 'idir' };
    mockRead.mockResolvedValue(
      storedSubmission({
        workflowState: 'submitted',
        submittedBy: 'public-user',
        role: null,
        form: {
          allowSubmissionUrlSharing: true,
          showSubmissionAnswers: true,
          allowSubmitterPrint: true,
          audienceMode: 'public',
        },
      }),
    );

    await expect(isSubmitterAllowed(read, target, visitor)).resolves.toBe(true);
    await expect(isSubmitterAllowed(render, target, visitor)).resolves.toBe(true);
    expect(mockConfirmationAvailable).toHaveBeenCalledWith({ workspaceId: 'ws1', formId: 'f1' });
  });

  it('refuses a submitted read when a supplied token is invalid', async () => {
    const loaded = storedSubmission({ workflowState: 'submitted', role: 'owner' });
    await expect(
      checkSubmissionReadAccess(loaded, caller, {
        operation: 'confirmation',
        token: 'invalid',
      }),
    ).resolves.toEqual({ allowed: false, status: 404, tokenValid: false });
  });

  it('opens by the form submit permission, with no submission read', async () => {
    mockFormPermission.mockResolvedValue(true);
    const formTarget = { workspaceId: 'ws1', formId: 'f1' };
    await expect(isSubmitterAllowed(SubmitterOperation.open, formTarget, caller)).resolves.toBe(
      true,
    );
    expect(mockFormPermission).toHaveBeenCalledWith(
      formTarget,
      caller,
      Permissions.submission_create,
    );
    expect(mockRead).not.toHaveBeenCalled();
  });

  // [operation, stored read overrides, allowed]
  const matrix: [SubmitterOperationCode, Parameters<typeof storedSubmission>[0], boolean][] = [
    [read, {}, true],
    [read, { role: null }, false],
    [download, {}, true],
    [download, { role: null }, false],
    [write, {}, true],
    [write, NO_PERMISSIONS, false],
    [write, { role: null }, false],
    [upload, {}, true],
    [upload, { workflowState: 'opened' }, true],
    [upload, { workflowState: 'submitted' }, false],
    [upload, NO_PERMISSIONS, false],
    [deleteFile, {}, true],
    [deleteFile, { role: null }, false],
    [deleteFile, { role: null, workflowState: 'submitted', ...UPDATE }, true],
    [deleteFile, { workflowState: 'submitted' }, false],
    [render, {}, true],
    [render, NO_PERMISSIONS, false],
    [write, CREATE_ONLY, true],
    [render, CREATE_ONLY, false],
    [render, { role: null }, false],
    [SubmitterOperation.delete, {}, true],
    [SubmitterOperation.delete, { workflowState: 'submitted' }, true],
    [SubmitterOperation.delete, { role: 'collaborator' }, false],
    // Refused for the caller or the form's setting only; the copy itself refuses a draft.
    [SubmitterOperation.emailCopy, { form: { allowSubmitterEmailCopy: true } }, true],
    [
      SubmitterOperation.emailCopy,
      { workflowState: 'draft', form: { allowSubmitterEmailCopy: true } },
      true,
    ],
    [SubmitterOperation.emailCopy, { form: { allowSubmitterEmailCopy: false } }, false],
    [SubmitterOperation.emailCopy, { role: null, form: { allowSubmitterEmailCopy: true } }, false],
  ];

  it.each(matrix)('%s over the stored read %j is allowed=%s', async (op, overrides, ok) => {
    mockRead.mockResolvedValue(storedSubmission(overrides));
    await expect(isSubmitterAllowed(op, target, caller)).resolves.toBe(ok);
    expect(mockRead).toHaveBeenCalledWith({ submissionId: 's1', actorId: 'u1', idpCode: 'idir' });
  });

  it('refuses the public user a delete, file download, or closed write, while allowing a revising write', async () => {
    const publicCaller = { actorId: 'public-user', idpCode: 'public' };
    mockRead.mockResolvedValue(storedSubmission());
    await expect(isSubmitterAllowed(SubmitterOperation.delete, target, publicCaller)).resolves.toBe(
      false,
    );
    await expect(isSubmitterAllowed(download, target, publicCaller)).resolves.toBe(false);

    mockRead.mockResolvedValue(
      storedSubmission({
        workflowState: 'submitted',
        form: { audienceMode: 'public', permissions: [] },
      }),
    );
    await expect(isSubmitterAllowed(write, target, publicCaller)).resolves.toBe(false);

    mockRead.mockResolvedValue(
      storedSubmission({
        workflowState: 'revising',
        form: { audienceMode: 'public', permissions: [] },
      }),
    );
    await expect(isSubmitterAllowed(write, target, publicCaller)).resolves.toBe(true);
  });

  it('refuses an operation on a submission that is not live', async () => {
    mockRead.mockResolvedValue(null);
    await expect(isSubmitterAllowed(read, target, caller)).resolves.toBe(false);
  });

  it('refuses an operation without an actor or a submission, with no read', async () => {
    await expect(isSubmitterAllowed(read, target, { actorId: null })).resolves.toBe(false);
    await expect(
      isSubmitterAllowed(read, { workspaceId: 'ws1', formId: 'f1' }, caller),
    ).resolves.toBe(false);
    expect(mockRead).not.toHaveBeenCalled();
  });
});
