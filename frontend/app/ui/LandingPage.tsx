'use client';
import { useDictionary } from '../[lang]/Providers';
import { LoginButton } from './LoginButton';
import { Heading, InlineAlert, Link } from '@bcgov/design-system-react-components';
import { useKeycloak } from '@/lib/hooks/useKeycloak';
import { TEAMS_LINK } from '@/src/shared/constants';

/** AppAccessGuard keeps signed-in visitors here only when neither design nor submit mode is on. */
export default function LandingPage() {
  const dict = useDictionary();
  const { authenticated } = useKeycloak();

  return (
    <div>
      {authenticated ? (
        <InlineAlert
          variant="info"
          description={dict.general.formsUnavailable}
          data-testid="forms-unavailable"
        />
      ) : (
        <>
          <p>{dict.general.description}</p>
          <Heading level={2} isUnstyled className="mt-5">
            {dict.general.access} {dict.general.acronym}
          </Heading>
          <div className="mt-5">
            <LoginButton
              label={dict.general.login}
              data-testid="mainarea-login-button"
              variant="primary"
            />
          </div>
        </>
      )}
      <Heading level={2} isUnstyled className="mt-5">
        {dict.general.needHelp}
      </Heading>
      <div className="mt-5">
        {dict.general.teamsChannel}:&nbsp;
        <Link href={TEAMS_LINK} target="_blank" rel="noopener noreferrer">
          {dict.general.teamsChannelLink}
        </Link>
      </div>
    </div>
  );
}
