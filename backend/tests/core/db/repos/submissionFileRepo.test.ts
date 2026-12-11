import { ApiErrorCodes, SubmissionWorkflowState } from '@soba/lib';
import { assertTakesUploads } from '../../../../src/core/db/repos/submissionFileRepo';

const refusalOf = (submission: { workflowState: string } | undefined): unknown => {
  try {
    assertTakesUploads(submission);
    return null;
  } catch (err) {
    return err;
  }
};

describe('assertTakesUploads', () => {
  it.each([
    SubmissionWorkflowState.opened,
    SubmissionWorkflowState.draft,
    SubmissionWorkflowState.revising,
  ])('takes a file for a submission in %s', (workflowState) => {
    expect(refusalOf({ workflowState })).toBeNull();
  });

  it.each([SubmissionWorkflowState.submitted, 'archived'])(
    'refuses a file for a submission in %s with 409 upload_closed',
    (workflowState) => {
      expect(refusalOf({ workflowState })).toMatchObject({
        statusCode: 409,
        code: ApiErrorCodes.upload_closed,
      });
    },
  );

  it('refuses a file for a deleted or missing submission with 404 submission_not_found', () => {
    expect(refusalOf(undefined)).toMatchObject({
      statusCode: 404,
      code: ApiErrorCodes.submission_not_found,
    });
  });
});
