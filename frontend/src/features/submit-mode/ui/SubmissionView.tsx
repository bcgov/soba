'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { InlineAlert, Link } from '@bcgov/design-system-react-components';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { useDictionary } from '@/app/[lang]/Providers';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { withFilesUploadOnly } from '@/src/features/formio-v5/filesUploadOnly';
import {
  readSubmissionToken,
  type SubmissionAccessToken,
} from '@/src/features/confirmation-screen/tokenStorage';
import { SubmissionDetail } from '@/src/features/submissions/ui/SubmissionDetail';
import { SubmissionLoadAlert } from '@/src/features/submissions/ui/SubmissionLoadAlert';
import { useSubmitSubmission } from '@/src/features/submit-mode/data/useSubmitSubmission';
import { useSubmitterPrint } from '@/src/features/templates/data/useSubmissionPrint';
import { printBaseName } from '@/src/features/templates/printFileName';
import { PrintSubmissionButton } from '@/src/features/templates/ui/PrintSubmissionButton';
import { EmailReceiptButton } from '@/src/features/submitter-email-copy/ui/EmailReceiptButton';
import { getLocaleFromPath } from '@/src/shared/util/locale';
import { SubmissionWorkflowState, SubmitterReviewLabels } from '@/src/types/submissions';

/** A submitter's view of one submission; `success` is the confirmation shown right after submit. */
export function SubmissionView({ success = false }: Readonly<{ success?: boolean }>) {
  const params = useParams();
  const dict = useDictionary();
  const router = useRouter();
  const locale = getLocaleFromPath(usePathname());
  const { authenticated } = useKeycloak();

  const submissionIdRaw = params?.submissionId;
  const submissionId =
    typeof submissionIdRaw === 'string' ? decodeURIComponent(submissionIdRaw) : '';

  const [tokenResult, setTokenResult] = useState<{
    submissionId: string;
    token: SubmissionAccessToken | null;
  } | null>(null);
  useEffect(() => {
    if (success) {
      // Read browser storage after hydration so the initial markup matches the server.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTokenResult({ submissionId, token: readSubmissionToken(submissionId) });
    }
  }, [submissionId, success]);
  const tokenPending = success && tokenResult?.submissionId !== submissionId;
  const submissionToken = success && !tokenPending ? tokenResult?.token : null;
  const { data, isLoading, error } = useSubmitSubmission(
    submissionId,
    success,
    submissionToken?.token,
  );
  const canPrint =
    !!data && ((!success && data.submission.isOwnSubmission) || data.submission.canPrint);
  const isOwnSubmission = data?.submission.isOwnSubmission ?? false;
  const showAnswers =
    !!data && ((!success && isOwnSubmission) || data.submission.showSubmissionAnswers);
  const canContinue =
    data?.submission.canContinue &&
    data.submission.reviewLabel === SubmitterReviewLabels.revisionRequested;
  const print = useSubmitterPrint(submissionId, {
    opened: canPrint,
    surface: success ? 'success' : 'view',
    submissionToken: submissionToken?.token,
  });

  const rawSchema = data?.schema ?? null;
  const schema = useMemo(
    () => (rawSchema && !isOwnSubmission ? withFilesUploadOnly(rawSchema) : rawSchema),
    [rawSchema, isOwnSubmission],
  );

  const renderContent = () => {
    // A failed background revalidation keeps the submission already on screen.
    if (data) {
      // The form may hide the Confirmation ID on its confirmation screen only.
      const showConfirmationId = !success || data.submission.showConfirmationId;
      const detail = (
        <SubmissionDetail
          submission={data.submission}
          schema={schema}
          content={data.content}
          reviewLabel={data.submission.reviewLabel}
          showConfirmationId={showConfirmationId}
          showAnswers={showAnswers}
        />
      );
      // One row of buttons from the left: what the page leads with, the email receipt where the
      // confirmation screen offers it, then Print.
      const actions = (leading: React.ReactNode) => (
        <div className="mb-3 d-flex flex-wrap align-items-center gap-2 d-print-none">
          {leading}
          {success && data.submission.canEmailCopy && (
            <EmailReceiptButton
              submissionId={submissionId}
              submissionToken={submissionToken ?? undefined}
            />
          )}
          {canPrint && (
            <PrintSubmissionButton
              print={print}
              baseName={printBaseName(data.submission)}
              submissionToken={submissionToken ?? undefined}
            />
          )}
        </div>
      );
      if (!success) {
        return (
          <>
            {actions(
              canContinue ? (
                <Link
                  data-testid="submission-view-continue"
                  onPress={() => router.push(`/${locale}/submit/${submissionId}`)}
                >
                  {dict.mySubmissions.continue}
                </Link>
              ) : null,
            )}
            {detail}
          </>
        );
      }
      if (data.submission.workflowState !== SubmissionWorkflowState.submitted) {
        return (
          <InlineAlert
            variant="info"
            role="status"
            title={dict.submission.success.notSubmitted}
            data-testid="submission-success-not-submitted"
          />
        );
      }
      return (
        <div data-testid="submission-success">
          <div className="mb-3">
            <InlineAlert
              variant="success"
              role="status"
              title={dict.submission.success.message}
              description={
                showConfirmationId ? dict.submission.success.keepConfirmation : undefined
              }
            />
          </div>
          {/* Signed in only; the bare URL opens the list unfiltered. */}
          {actions(
            authenticated ? (
              <Link
                isButton
                buttonVariant="secondary"
                size="small"
                data-testid="submission-success-my-submissions"
                onPress={() => router.push(`/${locale}/my-submissions`)}
              >
                {dict.mySubmissions.viewAll}
              </Link>
            ) : null,
          )}
          {detail}
        </div>
      );
    }
    if (error) return <SubmissionLoadAlert error={error} />;
    if (isLoading) return <CenteredProgress label={dict.general.loading} />;
    return <SubmissionLoadAlert error={{ kind: 'notFound', cause: null }} />;
  };

  let content: React.ReactNode;
  if (tokenPending) content = <CenteredProgress label={dict.general.loading} />;
  else if (success && !submissionToken) {
    content = <SubmissionLoadAlert error={{ kind: 'notFound', cause: null }} />;
  } else content = renderContent();

  return (
    <div className="mt-3" data-testid="submission-view">
      {content}
    </div>
  );
}
