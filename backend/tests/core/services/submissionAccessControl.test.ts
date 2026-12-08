import {
  authorizeSubmissionAccess,
  isAuthorizationFailure,
  extractSubmissionAccessToken,
  type SubmissionAccessContext,
} from '../../../src/core/services/submissionAccessControl';
import { getSubmissionAccessTokenService } from '../../../src/core/services/submissionAccessToken';
import { NotFoundError, UnauthorizedError, ForbiddenError } from '../../../src/core/errors';
import type { Request } from 'express';
import type { SubmitterSubmission } from '../../../src/core/db/repos/submitterSubmissionRepo';

// Mock the token service for testing
jest.mock('../../../src/core/services/submissionAccessToken', () => {
  const actual = jest.requireActual('../../../src/core/services/submissionAccessToken');
  return {
    ...actual,
    getSubmissionAccessTokenService: jest.fn(),
  };
});

describe('submissionAccessControl', () => {
  const mockSubmission = {
    id: 'sub-123',
    formId: 'form-123',
    workspaceId: 'ws-123',
    createdBy: 'user-123',
  };

  const baseContext: SubmissionAccessContext = {
    submission: mockSubmission as unknown as SubmitterSubmission,
    isDeleted: false,
    isFormPublic: false,
    allowSubmissionUrlSharing: false,
    isAuthenticated: false,
    hasFormLevelPermission: false,
    hasSubmissionLevelPermission: false,
    operation: 'read',
    submissionId: 'sub-123',
    formId: 'form-123',
  };

  // Step 2-3: Form-level permission check
  it('Step 2-3: Form-level permission check: allows access with form-level permission', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      hasFormLevelPermission: true,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  it('Step 2-3: Form-level permission check: allows access with form-level permission regardless of other settings', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      hasFormLevelPermission: true,
      isDeleted: true,
      isFormPublic: false,
      operation: 'update',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  // Step 4: Deleted submission check
  it('Step 4: Deleted submission check: returns 404 when submission is deleted and no form permission', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isDeleted: true,
      hasFormLevelPermission: false,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.statusCode).toBe(404);
    }
  });

  it('Step 4: Deleted submission check: allows access to deleted submission with form-level permission', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isDeleted: true,
      hasFormLevelPermission: true,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  // Step 5-6: Public read with URL sharing enabled
  it('Step 5-6: Public read with URL sharing enabled: allows read access when form is public and URL sharing enabled', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: true,
      operation: 'read',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  it('Step 5-6: Public read with URL sharing enabled: requires a public form for public read rule', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: false,
      allowSubmissionUrlSharing: true,
      operation: 'read',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
  });

  it('Step 5-6: Public read with URL sharing enabled: requires the read operation for public read rule', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: true,
      operation: 'update',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
  });

  it('Step 5-6: Public read with URL sharing enabled: requires a non-deleted submission for public read rule', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: true,
      isDeleted: true,
      operation: 'read',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(NotFoundError);
    }
  });

  // Step 5-6: Public read with URL sharing disabled (token required)
  it('Step 5-6: Public read with URL sharing disabled (token required): denies read when URL sharing disabled and no token', () => {
    jest.clearAllMocks();
    const mockTokenService = {
      validate: jest.fn(),
      generate: jest.fn(),
    };
    (getSubmissionAccessTokenService as jest.Mock).mockReturnValue(mockTokenService);

    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: false,
      operation: 'read',
      accessToken: undefined,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(UnauthorizedError);
      expect(result.statusCode).toBe(401);
    }
  });

  it('Step 5-6: Public read with URL sharing disabled (token required): denies read when URL sharing disabled and token is invalid', () => {
    jest.clearAllMocks();
    const mockTokenService = {
      validate: jest.fn().mockReturnValue(null),
      generate: jest.fn(),
    };
    (getSubmissionAccessTokenService as jest.Mock).mockReturnValue(mockTokenService);

    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: false,
      operation: 'read',
      accessToken: 'invalid-token',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    expect(mockTokenService.validate).toHaveBeenCalledWith('invalid-token');
  });

  it('Step 5-6: Public read with URL sharing disabled (token required): denies read when token is for a different submission', () => {
    jest.clearAllMocks();
    const mockTokenService = {
      validate: jest.fn().mockReturnValue('sub-456'),
      generate: jest.fn(),
    };
    (getSubmissionAccessTokenService as jest.Mock).mockReturnValue(mockTokenService);

    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: false,
      operation: 'read',
      accessToken: 'valid-but-wrong-token',
      submissionId: 'sub-123',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    expect(mockTokenService.validate).toHaveBeenCalledWith('valid-but-wrong-token');
  });

  it('Step 5-6: Public read with URL sharing disabled (token required): allows read when URL sharing disabled and token is valid for this submission', () => {
    jest.clearAllMocks();
    const mockTokenService = {
      validate: jest.fn().mockReturnValue('sub-123'),
      generate: jest.fn(),
    };
    (getSubmissionAccessTokenService as jest.Mock).mockReturnValue(mockTokenService);

    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isFormPublic: true,
      allowSubmissionUrlSharing: false,
      operation: 'read',
      accessToken: 'valid-token',
      submissionId: 'sub-123',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
    expect(mockTokenService.validate).toHaveBeenCalledWith('valid-token');
  });

  it('Step 5-6: Public read with URL sharing disabled (token required): denies non-read operations even with valid token', () => {
    jest.clearAllMocks();
    const mockTokenService = {
      validate: jest.fn().mockReturnValue('sub-123'),
      generate: jest.fn(),
    };
    (getSubmissionAccessTokenService as jest.Mock).mockReturnValue(mockTokenService);

    const operations: Array<'update' | 'delete' | 'review' | 'status' | 'file' | 'export'> = [
      'update',
      'delete',
      'review',
      'status',
      'file',
      'export',
    ];

    for (const operation of operations) {
      const ctx: SubmissionAccessContext = {
        ...baseContext,
        isFormPublic: true,
        allowSubmissionUrlSharing: false,
        operation,
        accessToken: 'valid-token',
        submissionId: 'sub-123',
      };
      const result = authorizeSubmissionAccess(ctx);
      expect(result.authorized).toBe(false);
      if (result.authorized === false) {
        expect(result.error).toBeInstanceOf(Error);
      }
    }
  });

  // Step 7: Submission-level permissions
  it('Step 7: Submission-level permissions: allows access with submission-level permission', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      hasSubmissionLevelPermission: true,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  it('Step 7: Submission-level permissions: allows access with submission-level permission for any operation', () => {
    const operations: SubmissionAccessContext['operation'][] = [
      'read',
      'update',
      'delete',
      'review',
      'status',
      'file',
      'export',
    ];

    for (const operation of operations) {
      const ctx: SubmissionAccessContext = {
        ...baseContext,
        hasSubmissionLevelPermission: true,
        operation,
      };
      const result = authorizeSubmissionAccess(ctx);
      expect(result.authorized).toBe(true);
    }
  });

  // Step 8: Final denial
  it('Step 8: Final denial: returns 401 for unauthenticated users when no authorization path matches', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: false,
      hasFormLevelPermission: false,
      hasSubmissionLevelPermission: false,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(UnauthorizedError);
      expect(result.statusCode).toBe(401);
    }
  });

  it('Step 8: Final denial: returns 403 for authenticated users when no authorization path matches', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: true,
      hasFormLevelPermission: false,
      hasSubmissionLevelPermission: false,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(result.statusCode).toBe(403);
    }
  });

  // extractSubmissionAccessToken
  it('extractSubmissionAccessToken: extracts token from X-Submission-Token header', () => {
    const req = {
      get: jest.fn().mockReturnValue('test-token-123'),
    } as unknown as Request;

    const token = extractSubmissionAccessToken(req);
    expect(token).toBe('test-token-123');
    expect(req.get).toHaveBeenCalledWith('X-Submission-Token');
  });

  it('extractSubmissionAccessToken: returns undefined when header is missing', () => {
    const req = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as Request;

    const token = extractSubmissionAccessToken(req);
    expect(token).toBeUndefined();
  });

  it('extractSubmissionAccessToken: returns undefined when header is empty', () => {
    const req = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as Request;

    const token = extractSubmissionAccessToken(req);
    expect(token).toBeUndefined();
  });

  it('extractSubmissionAccessToken: trims whitespace from token', () => {
    const req = {
      get: jest.fn().mockReturnValue('  test-token  '),
    } as unknown as Request;

    const token = extractSubmissionAccessToken(req);
    expect(token).toBe('test-token');
  });

  // Complete authorization flows
  it('Complete authorization flows: allows authenticated user with form permission to delete', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: true,
      hasFormLevelPermission: true,
      operation: 'delete',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  it('Complete authorization flows: denies unauthenticated user trying to update with no token', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: false,
      isFormPublic: true,
      operation: 'update',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.statusCode).toBe(401);
    }
  });

  it('Complete authorization flows: allows unauthenticated user to read public form with sharing enabled', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: false,
      isFormPublic: true,
      allowSubmissionUrlSharing: true,
      operation: 'read',
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(true);
  });

  it('Complete authorization flows: denies unauthenticated user trying to access deleted submission', () => {
    const ctx: SubmissionAccessContext = {
      ...baseContext,
      isAuthenticated: false,
      isDeleted: true,
    };
    const result = authorizeSubmissionAccess(ctx);
    expect(result.authorized).toBe(false);
    if (isAuthorizationFailure(result)) {
      expect(result.error).toBeInstanceOf(NotFoundError);
    }
  });
});
