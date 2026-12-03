import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTokenAwareSubmit } from '@/src/features/submission-confirmation/hooks/useTokenAwareSubmit';
import * as tokenStorage from '@/src/features/submission-confirmation/services/tokenStorage';
import type { SubmissionWriteResponse } from '@/src/types/submissions';
import type { WriteOutcome } from '@/src/shared/api/dataContracts';

vi.mock('@/src/features/submission-confirmation/services/tokenStorage', () => ({
  storeToken: vi.fn(),
}));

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
      (tokenStorage.storeToken as any).mockReturnValue(true);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
        submissionAccessToken: 'token-123.456.abc',
        expiresAt: Date.now() + 900000, // 15 minutes
      } as any;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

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
      (tokenStorage.storeToken as any).mockReturnValue(true);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
        submissionAccessToken: 'token-123',
        expiresAt: Date.now() + 900000,
      } as any;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.outcome.status).toBe('applied');
      expect((processed.outcome as any).value.submissionAccessToken).toBeUndefined();
      expect((processed.outcome as any).value.expiresAt).toBeUndefined();
      expect((processed.outcome as any).value.revision).toBeDefined();
    });

    it('handles token storage failure gracefully', () => {
      (tokenStorage.storeToken as any).mockReturnValue(false);
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
        submissionAccessToken: 'token-123',
        expiresAt: Date.now() + 900000,
      } as any;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

      let processed: any;
      act(() => {
        processed = result.current.processSubmitResponse(outcome);
      });

      expect(processed.tokenStored).toBe(false);
      expect(processed.tokenError).toBe('Failed to store token (storage unavailable)');
    });

    it('handles response without token', () => {
      const { result } = renderHook(() => useTokenAwareSubmit(submissionId));

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
      };

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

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

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'pending' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
      };

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'held',
        reason: 'review_required',
      };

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

      const response: SubmissionWriteResponse = {
        revision: { id: 'rev-1', status: 'current' },
        workflowState: 'submitted' as any,
        headRevisionId: 'rev-1',
        submissionAccessToken: 'token-123',
      } as any;

      const outcome: WriteOutcome<SubmissionWriteResponse> = {
        status: 'applied',
        value: response,
      };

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
