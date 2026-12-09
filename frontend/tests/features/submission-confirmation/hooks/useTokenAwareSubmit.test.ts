import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTokenAwareSubmit } from '@/src/features/submission-confirmation/hooks/useTokenAwareSubmit';
import * as tokenStorage from '@/src/features/submission-confirmation/services/tokenStorage';
import type { SubmissionWriteResponse, SubmissionRevisionInfo } from '@/src/types/submissions';
import type { WriteOutcome } from '@/src/shared/api/dataContracts';

vi.mock('@/src/features/submission-confirmation/services/tokenStorage', () => ({
  storeToken: vi.fn(),
}));

// Test helper for creating a valid SubmissionWriteResponse with optional overrides
function createMockSubmissionWriteResponse(
  overrides?: Partial<SubmissionWriteResponse>,
): SubmissionWriteResponse {
  const baseRevision: SubmissionRevisionInfo = {
    id: 'rev-1',
    revisionNo: 1,
    status: 'current',
    reason: '',
  };

  return {
    revision: overrides?.revision || baseRevision,
    headRevisionId: overrides?.headRevisionId || 'rev-1',
    workflowState: overrides?.workflowState || 'submitted',
    submissionAccessToken: overrides?.submissionAccessToken || 'token-123.456.abc',
    expiresAt: overrides?.expiresAt || Date.now() + 900000,
  } as SubmissionWriteResponse;
}

describe('useTokenAwareSubmit', () => {
  const submissionId = 'sub-123';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('processSubmitResponse', () => {
    it('processes applied outcome and stores token', () => {
      (tokenStorage.storeToken as unknown as ReturnType<typeof vi.fn>).mockReturnValue(true);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response = createMockSubmissionWriteResponse();

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.tokenStored).toBe(true);
      expect(tokenStorage.storeToken).toHaveBeenCalledWith(
        submissionId,
        'token-123.456.abc',
        response.expiresAt,
      );
    });

    it('returns cleaned response without token field', () => {
      (tokenStorage.storeToken as unknown as ReturnType<typeof vi.fn>).mockReturnValue(true);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response = createMockSubmissionWriteResponse({ submissionAccessToken: 'token-123' });

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.outcome.status).toBe('applied');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((processed.outcome as any).value.submissionAccessToken).toBeUndefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((processed.outcome as any).value.expiresAt).toBeUndefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((processed.outcome as any).value.revision).toBeDefined();
    });

    it('handles token storage failure gracefully', () => {
      (tokenStorage.storeToken as unknown as ReturnType<typeof vi.fn>).mockReturnValue(false);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response = createMockSubmissionWriteResponse();

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.tokenStored).toBe(false);
      expect(processed.tokenError).toBe('Failed to store token (storage unavailable)');
    });

    it('handles response without token', () => {
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      // Create response without token - using type assertion since we're testing a partial response
      const response = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
      } as unknown as SubmissionWriteResponse;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.tokenStored).toBe(false);
      expect(processed.tokenError).toBeUndefined();
      expect(tokenStorage.storeToken).not.toHaveBeenCalled();
    });

    it('handles held outcome without token storage attempt', () => {
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'held',
        reason: 'review_required',
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.outcome.status).toBe('held');
      expect(processed.tokenStored).toBe(false);
      expect(tokenStorage.storeToken).not.toHaveBeenCalled();
    });

    it('handles queued outcome without token storage attempt', () => {
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'queued',
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.outcome.status).toBe('queued');
      expect(processed.tokenStored).toBe(false);
      expect(tokenStorage.storeToken).not.toHaveBeenCalled();
    });

    it('handles response with token but missing expiry', () => {
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      // Create response with token but no expiry
      const response = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted',
        headRevisionId: 'rev-1',
        submissionAccessToken: 'token-123',
      } as unknown as SubmissionWriteResponse;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      // Token without expiry is not stored
      expect(processed.tokenStored).toBe(false);
      expect(tokenStorage.storeToken).not.toHaveBeenCalled();
    });
  });
});
