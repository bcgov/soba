import type { NormalizedProfile, IdpAttributes } from '../core/auth/jwtClaims';
import type { SortLocale } from '@soba/lib';
import type { CredentialRecord } from '../core/db/repos/workspaceCredentialRepo';
import type { CoreRequestContext, CoreListScope } from '../core/middleware/requestContext';
import type { SubmitterSubmission } from '../core/db/repos/submitterSubmissionRepo';
import type {
  SubmitterFormListRow,
  SubmitterFormVersionRow,
} from '../core/db/repos/submitterFormRepo';

declare global {
  namespace Express {
    interface User {
      pluginCode: string;
      authPayload: Record<string, unknown>;
      subject: string;
      providerCode: string;
      profile: NormalizedProfile;
      idpAttributes: IdpAttributes;
      sobaAdmin?: boolean;
    }

    interface Request {
      /** Authenticated integration identity; resource permissions must be checked separately. */
      integrationCredential?: CredentialRecord;
      /** The gateway consumer named by a verified GW-JWT. */
      integrationClientId?: string;
      decodedJwt?: Record<string, unknown>;
      authPayload?: Record<string, unknown>;
      bceidType?: 'bceidbasic' | 'bceidbusiness';
      idpType?: string;
      idpPluginCode?: string;
      coreContext?: CoreRequestContext;
      listScope?: CoreListScope;
      /** The submission a submit route acts on, read once by loadSubmitterSubmission. */
      submitterSubmission?: SubmitterSubmission;
      /** Whether the request's submission access token was valid for its caller. */
      submissionAccessTokenValid?: boolean;
      /** The form a submit route acts on, read once by its form or form version load. */
      submitterForm?: SubmitterFormListRow;
      /** The form version a submit route reads, read once by loadSubmitterFormVersion. */
      submitterFormVersion?: SubmitterFormVersionRow;
      sortLocale?: SortLocale;
      actorId?: string;
      isSobaAdmin?: boolean;
    }
  }
}

export {};
