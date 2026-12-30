import { env } from './core/config/env';
env.loadEnv();
import {
  startTurnstileCleanup,
  stopTurnstileCleanup,
  logTurnstileReadiness,
} from './features/turnstile';
import { createApp } from './createApp';
import { createIntegrationApp } from './integration/createIntegrationApp';
import { pool } from './core/db/client';
import { log, startMemoryLog } from './core/logging';
import { assertJobShutdownFits, getJobSettings, startJobs, stopJobs } from './core/jobs';
import { assertAppLinkBases } from './core/appLinks';
import { handleProcessEnd } from './core/shutdown';
import { once } from 'node:events';
import {
  logStartupHealth,
  logTempStorageSelfTest,
  logVirusScanSelfTest,
  logCacheSelfTest,
  logMessageBusSelfTest,
  logEventStreamSelfTest,
  logDocumentGenerationReadiness,
  logTenantEngineReadiness,
  logCredentialIssuerReadiness,
  logWorkflowEngineReadiness,
  logNotificationReadiness,
  logUserSearchReadiness,
} from './core/api/health';
import { getNotificationSettings } from './core/integrations/notification/settings';
import { assertPostSubmissionActionsInstalled } from './core/integrations/post-submission-action/PostSubmissionActionRegistry';
const stopMemoryLog = startMemoryLog(log);
const port = Number(process.env.PORT) || 4000;
const integrationPort = env.getIntegrationPort();
// Read before listening, so an invalid value stops startup before the port opens.
const shutdownSettings = env.getShutdownSettings();
assertJobShutdownFits(getJobSettings(), shutdownSettings.timeoutMs);
env.getFormEngineSweepSettings();
getNotificationSettings();
assertPostSubmissionActionsInstalled();
assertAppLinkBases({
  DESIGNER_APP_URL: env.getDesignerAppUrl(),
  FORMS_APP_URL: env.getFormsAppUrl(),
});
if (integrationPort === port) {
  throw new Error(`INTEGRATION_PORT must differ from PORT; both are ${port}`);
}

const app = createApp();

const server = app.listen(port, () => {
  log.info({ port }, 'Express is listening');
});

const integrationServer = createIntegrationApp().listen(integrationPort, () => {
  log.info({ port: integrationPort }, 'Integration API is listening');
});

/** Startup diagnostics, one after another; a failure is logged, not fatal. */
const runStartupDiagnostics = () =>
  logStartupHealth()
    .then(logTempStorageSelfTest)
    .then(logVirusScanSelfTest)
    .then(logCacheSelfTest)
    .then(logMessageBusSelfTest)
    .then(logEventStreamSelfTest)
    .then(logDocumentGenerationReadiness)
    .then(logTenantEngineReadiness)
    .then(logCredentialIssuerReadiness)
    .then(logTurnstileReadiness)
    .then(logWorkflowEngineReadiness)
    .then(logNotificationReadiness)
    .then(logUserSearchReadiness)
    .catch((err) => log.warn({ err }, 'Startup diagnostics failed'));

// Jobs and startup diagnostics start once both servers are listening; a listen error on either
// exits the process. The rejection handler sees listen errors only, not a startJobs() failure.
Promise.all([once(server, 'listening'), once(integrationServer, 'listening')]).then(
  () => {
    startJobs();
    startTurnstileCleanup();
    void runStartupDiagnostics();
  },
  (err: unknown) => {
    log.error({ err, port, integrationPort }, 'Server failed to listen');
    process.exit(1);
  },
);

handleProcessEnd({
  servers: [server, integrationServer],
  stopJobs: () => {
    stopTurnstileCleanup();
    return stopJobs();
  },
  stopMemoryLog,
  pool,
  settings: shutdownSettings,
  log,
});
