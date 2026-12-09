import { DEFAULT_EMAIL_LANGUAGE } from '../../core/integrations/notification/email/language';
import type { RenderedEmail } from '../../core/integrations/notification/email/layout';
import {
  defineSubmissionEmail,
  renderSubmissionEmail,
  type SubmissionEmailVars,
} from '../../core/integrations/notification/email/submissionEmail';
import { formsMySubmissionsUrl, formsSubmissionUrl } from '../../core/appLinks';

const SUBMITTED_EN = ({ form }: SubmissionEmailVars) => `${form} submitted`;
const SUBMITTED_FR = ({ form }: SubmissionEmailVars) => `Formulaire soumis : ${form}`;

export const EMAIL_COPY = defineSubmissionEmail({
  en: {
    subject: SUBMITTED_EN,
    title: SUBMITTED_EN,
    sentence: ({ form }) => `Thank you for your ${form} submission.`,
    linksIntro: 'You can view your submission details by visiting the following links:',
    linkText: 'View this submission',
    secondLinkText: 'View your past submissions (sign in required)',
  },
  fr: {
    subject: SUBMITTED_FR,
    title: SUBMITTED_FR,
    sentence: ({ form }) => `Merci pour votre soumission pour ${form}.`,
    linksIntro:
      'Vous pouvez consulter les détails de votre soumission en visitant les liens suivants :',
    linkText: 'Voir cette soumission',
    secondLinkText: 'Voir vos soumissions antérieures (connexion requise)',
  },
});

/** What the copy says about the submission. Nothing the submitter typed is in it. */
export interface EmailCopyFacts {
  submissionId: string;
  formName: string;
  confirmationCode: string;
  /**
   * False for anonymous/public users. Important: all anonymous users on a form map to the same
   * shared public user account. Any anonymous user who receives a submission link (via email
   * or other means) can open the answers with that link, since they all share the same identity.
   */
  signedIn: boolean;
  /** The form's audience is public. */
  publicForm: boolean;
}

/**
 * The copy, in each language: the Confirmation ID and the form. A signed-in requester gets a
 * link to the submission which needs their sign-in, or on a public form, an anonymous requester
 * also gets the link (since anyone with the link can open it on a public form). A signed-in
 * requester on a non-public form also gets a link to their past submissions. Never its answers.
 *
 * IMPORTANT: For public forms, anonymous users share a public identity, so submission links sent
 * via email are accessible to anyone with that link (not unique per submitter).
 */
export const buildEmailCopy = (
  facts: EmailCopyFacts,
  formsAppUrl: string | undefined,
): RenderedEmail =>
  renderSubmissionEmail(
    EMAIL_COPY,
    {
      formName: facts.formName,
      confirmationCode: facts.confirmationCode,
      link: (language) =>
        facts.signedIn || facts.publicForm
          ? formsSubmissionUrl(formsAppUrl, language, 'submission', facts.submissionId)
          : null,
      secondLink:
        facts.signedIn && !facts.publicForm
          ? (language) => formsMySubmissionsUrl(formsAppUrl, language)
          : undefined,
    },
    DEFAULT_EMAIL_LANGUAGE,
  );
