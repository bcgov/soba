'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@bcgov/design-system-react-components';
import { useDictionary } from '@/app/[lang]/Providers';
import { useDataErrorNotice } from '@/src/shared/api/useDataErrorNotice';
import { saveBlob } from '@/src/shared/util/saveBlob';
import { PrintChoice, type PrintStatusCode } from '@/src/types/templates';
import type { SubmissionPrint } from '../data/useSubmissionPrint';
import { printFailureMessages } from '../printError';
import { printFileName, withPrintMark } from '../printFileName';
import { printMarkOf } from '../printMark';
import { StaffPrintDialog } from './StaffPrintDialog';
import {
  isSubmissionTokenExpired,
  type SubmissionAccessToken,
} from '@/src/features/confirmation-screen/tokenStorage';

type PrintSubmissionButtonProps = {
  print: SubmissionPrint;
  /** The download's name, without an extension. */
  baseName: string;
  /** What the answers printed are; the download's name carries the mark for those not submitted. */
  status?: PrintStatusCode;
  submissionToken?: SubmissionAccessToken;
};

/**
 * Prints a submission the way its print choice says: the browser's print, a PDF of the stored
 * template, or the staff options.
 */
export function PrintSubmissionButton({
  print,
  baseName: unmarkedName,
  status,
  submissionToken,
}: Readonly<PrintSubmissionButtonProps>) {
  const dict = useDictionary();
  const baseName = withPrintMark(
    unmarkedName,
    status ? printMarkOf(status, dict.form.templates.print) : null,
  );
  const notifyError = useDataErrorNotice();
  const [rendering, setRendering] = useState(false);
  // Set within the press, so a second press before the re-render renders nothing.
  const renderingRef = useRef(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const browserPrintPending = useRef(false);

  // Print only once the options have closed so they are not in the printout.
  useEffect(() => {
    if (!browserPrintPending.current || optionsOpen) return;
    browserPrintPending.current = false;
    window.print();
  }, [optionsOpen]);

  const printTemplate = async () => {
    if (renderingRef.current) return;
    renderingRef.current = true;
    setRendering(true);
    try {
      const rendered = await print.printTemplate({ convertTo: 'pdf', reportName: baseName });
      saveBlob(rendered, printFileName(baseName, rendered));
    } catch (cause: unknown) {
      notifyError(
        cause,
        submissionToken && isSubmissionTokenExpired(submissionToken)
          ? { failed: dict.submission.success.expired, notFound: dict.submission.success.expired }
          : printFailureMessages(cause, dict.apiErrors, dict.form.templates.print.failed),
      );
    } finally {
      renderingRef.current = false;
      setRendering(false);
    }
  };

  const onPress = () => {
    if (submissionToken && isSubmissionTokenExpired(submissionToken)) {
      notifyError(new Error('Submission confirmation expired'), {
        failed: dict.submission.success.expired,
      });
      return;
    }
    if (print.choice === PrintChoice.browser) {
      // Within the click, never after an await.
      window.print();
    } else if (print.choice === PrintChoice.template) {
      void printTemplate();
    } else if (print.choice === PrintChoice.options) {
      setOptionsOpen(true);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="small"
        isPending={print.choice === null || rendering}
        onPress={onPress}
        data-testid="print-submission-button"
      >
        {dict.form.templates.print.button}
      </Button>
      {optionsOpen && print.staff ? (
        <StaffPrintDialog
          staff={print.staff}
          printTemplate={print.printTemplate}
          baseName={baseName}
          onBrowserPrint={() => {
            browserPrintPending.current = true;
            setOptionsOpen(false);
          }}
          onClose={() => setOptionsOpen(false)}
        />
      ) : null}
    </>
  );
}
