import { describe, it, expect } from 'vitest';
import {
  extractAndStripToken,
  hasSubmissionToken,
  type SubmissionWriteResponseWithToken,
} from '@/src/features/submission-confirmation/services/tokenExtraction';
import type { SubmissionRevisionInfo } from '@/src/types/submissions';

// Test helper for creating a mock revision
const createMockRevision = (
  overrides?: Partial<SubmissionRevisionInfo>,
): SubmissionRevisionInfo => ({
  id: overrides?.id || 'rev-1',
  revisionNo: overrides?.revisionNo || 1,
  status: overrides?.status || 'current',
  reason: overrides?.reason || '',
});

describe('tokenExtraction', () => {
  describe('extractAndStripToken', () => {
    it('extracts token and expiry from response', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123.456.abc',
        expiresAt: 1234567890,
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      expect(result.token.token).toBe('token-123.456.abc');
      expect(result.token.expiresAtMs).toBe(1234567890);
    });

    it('removes token fields from cleaned response', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123',
        expiresAt: 1234567890,
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      expect(result.cleanedResponse.submissionAccessToken).toBeUndefined();
      expect(result.cleanedResponse.expiresAt).toBeUndefined();
      expect(result.cleanedResponse.revision).toBeDefined();
      expect(result.cleanedResponse.workflowState).toBe('submitted');
    });

    it('handles response without token', () => {
      const response: SubmissionWriteResponseWithToken = {
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      expect(result.token.token).toBeNull();
      expect(result.token.expiresAtMs).toBeNull();
      expect(result.cleanedResponse.revision).toBeDefined();
    });

    it('handles response with token but no expiry', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123',
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      // Token without expiry is considered invalid
      expect(result.token.token).toBeNull();
      expect(result.token.expiresAtMs).toBeNull();
    });

    it('handles response with expiry but no token', () => {
      const response: SubmissionWriteResponseWithToken = {
        expiresAt: 1234567890,
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      // Expiry without token is considered invalid
      expect(result.token.token).toBeNull();
      expect(result.token.expiresAtMs).toBeNull();
    });

    it('preserves additional response fields', () => {
      const response: SubmissionWriteResponseWithToken & { customField?: string } = {
        submissionAccessToken: 'token-123',
        expiresAt: 1234567890,
        customField: 'custom-value',
        revision: createMockRevision(),
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      };

      const result = extractAndStripToken(response);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((result.cleanedResponse as any).customField).toBe('custom-value');
    });
  });

  describe('hasSubmissionToken', () => {
    it('returns true when token and expiry are present', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123',
        expiresAt: 1234567890,
      };

      const result = hasSubmissionToken(response);

      expect(result).toBe(true);
    });

    it('returns false when token is missing', () => {
      const response: SubmissionWriteResponseWithToken = {
        expiresAt: 1234567890,
      };

      const result = hasSubmissionToken(response);

      expect(result).toBe(false);
    });

    it('returns false when expiry is missing', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123',
      };

      const result = hasSubmissionToken(response);

      expect(result).toBe(false);
    });

    it('returns false when neither token nor expiry present', () => {
      const response: SubmissionWriteResponseWithToken = {};

      const result = hasSubmissionToken(response);

      expect(result).toBe(false);
    });

    it('returns false when token is undefined or falsy', () => {
      const response1: SubmissionWriteResponseWithToken = {
        submissionAccessToken: '',
        expiresAt: 1234567890,
      };

      const response2: SubmissionWriteResponseWithToken = {
        submissionAccessToken: null as unknown as string,
        expiresAt: 1234567890,
      };

      expect(hasSubmissionToken(response1)).toBe(false);
      expect(hasSubmissionToken(response2)).toBe(false);
    });

    it('returns false when expiry is 0 or falsy', () => {
      const response: SubmissionWriteResponseWithToken = {
        submissionAccessToken: 'token-123',
        expiresAt: 0,
      };

      const result = hasSubmissionToken(response);

      expect(result).toBe(false);
    });
  });
});
