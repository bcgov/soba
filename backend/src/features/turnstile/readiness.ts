import { env, type TurnstileSettings } from '../../core/config/env';
import { Features } from '../../core/db/codes';
import { log } from '../../core/logging';
import { isFeatureAvailable } from '../../core/services/featureAvailabilityService';
import { isTestSecret } from './testKeys';

export function configurationIssues(settings: TurnstileSettings): string[] {
  const issues = [];
  if (!settings.siteKey) issues.push('TURNSTILE_SITE_KEY');
  if (!settings.secretKey) issues.push('TURNSTILE_SECRET_KEY');
  if (!settings.hostnames.length) issues.push('TURNSTILE_HOSTNAMES');
  if (
    settings.secretKey &&
    isTestSecret(settings.secretKey) &&
    !settings.allowTestKeys &&
    !env.isDevelopment()
  ) {
    issues.push('TURNSTILE_ALLOW_TEST_KEYS');
  }
  return issues;
}

export async function logTurnstileReadiness(): Promise<void> {
  if (!(await isFeatureAvailable(Features.turnstile))) {
    log.info('Turnstile off');
    return;
  }
  const settings = env.getTurnstileSettings();
  const issues = configurationIssues(settings);
  if (issues.length) log.error({ issues }, 'Invalid Turnstile configuration');
  if (settings.secretKey && isTestSecret(settings.secretKey))
    log.warn('Turnstile is using Cloudflare test keys');
}
