'use client';

import { useParams, usePathname, useRouter } from 'next/navigation';
import { InlineAlert, Link } from '@bcgov/design-system-react-components';
import { CenteredProgress } from '@/app/ui/base/CenteredProgress';
import { useDictionary } from '@/app/[lang]/Providers';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { SubmissionDetail } from '@/src/features/submissions/ui/SubmissionDetail';
import { SubmissionLoadAlert } from '@/src/features/submissions/ui/SubmissionLoadAlert';
import { useSubmitSubmission } from '@/src/features/submit-mode/data/useSubmitSubmission';
import { useShouldRenderSubmissionDetails } from '@/src/features/submit-mode/data/useShouldRenderSubmissionDetails';
import { useSubmitterPrint } from '@/src/features/templates/data/useSubmissionPrint';
import { printBaseName } from '@/src/features/templates/printFileName';
import { PrintSubmissionButton } from '@/src/features/templates/ui/PrintSubmissionButton';
import { EmailReceiptButton } from '@/src/features/submitter-email-copy/ui/EmailReceiptButton';
import { getLocaleFromPath } from '@/src/shared/util/locale';
import { isUnauthorized } from '@/src/shared/api/dataError';
import { SubmissionWorkflowState, SubmitterReviewLabels } from '@/src/types/submissions';

interface RenderContentParams {
  data: ReturnType<typeof useSubmitSubmission>['data'];
  detail: React.ReactNode;
  actions: (leading: React.ReactNode) => React.ReactNode;
  submissionId: string;
  locale: string;
  router: ReturnType<typeof useRouter>;
  dict: ReturnType<typeof useDictionary>;
}

interface RenderSuccessContentParams extends RenderContentParams {
  shouldRenderDetails: boolean;
  authenticated: boolean;
}

const renderNonSuccessContent = ({
  data,
  detail,
  actions,
  submissionId,
  locale,
  router,
  dict,
}: RenderContentParams) => {
  const continueLink =
    data?.submission.canContinue &&
    data?.submission.reviewLabel === SubmitterReviewLabels.revisionRequested ? (
      <Link
        data-testid="submission-view-continue"
        onPress={() => router.push(`/${locale}/submit/${submissionId}`)}
      >
        {dict.mySubmissions.continue}
      </Link>
    ) : null;

  return (
    <>
      {actions(continueLink)}
      {detail}
    </>
  );
};

const renderSuccessContent = ({
  data,
  detail,
  actions,
  shouldRenderDetails,
  authenticated,
  submissionId,
  locale,
  router,
  dict,
}: RenderSuccessContentParams) => {
  if (data?.submission.workflowState !== SubmissionWorkflowState.submitted) {
    return (
      <InlineAlert
        variant="info"
        role="status"
        title={dict.submission.success.notSubmitted}
        data-testid="submission-success-not-submitted"
      />
    );
  }

  const mySubmissionsLink = authenticated ? (
    <Link
      isButton
      buttonVariant="secondary"
      size="small"
      data-testid="submission-success-my-submissions"
      onPress={() => router.push(`/${locale}/my-submissions`)}
    >
      {dict.mySubmissions.viewAll}
    </Link>
  ) : null;

  return (
    <div data-testid="submission-success">
      <div className="mb-3">
        <InlineAlert
          variant="success"
          role="status"
          title={dict.submission.success.message}
          description={
            data?.submission.showConfirmationId
              ? dict.submission.success.keepConfirmation
              : undefined
          }
        />
      </div>
      {actions(mySubmissionsLink)}
      {shouldRenderDetails && detail}
    </div>
  );
};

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

  const { data, isLoading, error } = useSubmitSubmission(submissionId);
  const print = useSubmitterPrint(submissionId);

  // Check if we should render submission details (only relevant on success page)
  const shouldRenderDetails = useShouldRenderSubmissionDetails(
    success ? (data?.submission.hideSubmissionContentOnSuccess ?? false) : false,
  );

  const renderContent = () => {
    if (data) {
      const showConfirmationId = !success || data.submission.showConfirmationId;
      const detail = (
        <SubmissionDetail
          submission={data.submission}
          schema={data.schema}
          content={data.content}
          reviewLabel={data.submission.reviewLabel}
          showConfirmationId={showConfirmationId}
        />
      );

      const showPrint = !success || shouldRenderDetails;
      const actions = (leading: React.ReactNode) => (
        <div className="mb-3 d-flex flex-wrap align-items-center gap-2 d-print-none">
          {leading}
          {success && data.submission.canEmailCopy && (
            <EmailReceiptButton submissionId={submissionId} />
          )}
          {showPrint && (
            <PrintSubmissionButton print={print} baseName={printBaseName(data.submission)} />
          )}
        </div>
      );

      if (!success) {
        return renderNonSuccessContent({
          data,
          detail,
          actions,
          submissionId,
          locale,
          router,
          dict,
        });
      }

      return renderSuccessContent({
        data,
        detail,
        actions,
        shouldRenderDetails,
        authenticated,
        submissionId,
        locale,
        router,
        dict,
      });
    }
    if (error) {
      // On the confirmation screen, 401 or 403 is an expected state (token unavailable/expired or lacking permission)
      // Show a user-friendly message instead of redirecting to login or showing an error
      const isAccessDenied = error.kind === 'forbidden' || isUnauthorized(error.cause);
      if (success && isAccessDenied) {
        return (
          <div data-testid="submission-success-static">
            <div className="mb-3">
              <InlineAlert
                variant="success"
                role="status"
                title={dict.submission.success.message}
              />
            </div>
            <InlineAlert
              variant="info"
              role="status"
              title={dict.submission.loadError}
              description="Your submission was successfully received."
              data-testid="submission-confirmation-data-unavailable"
            />
          </div>
        );
      }
      return <SubmissionLoadAlert error={error} />;
    }
    if (isLoading) return <CenteredProgress label={dict.general.loading} />;
    return <SubmissionLoadAlert error={{ kind: 'notFound', cause: null }} />;
  };

  return (
    <div className="mt-3" data-testid="submission-view">
      {renderContent()}
    </div>
  );
}
