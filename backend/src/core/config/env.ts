import dotenv from 'dotenv';
import { isStoragePrefix } from '../integrations/storage-engine/storageKey';
import { withoutTrailingSlashes } from '../url';

let loaded = false;

// Load process env once per process: base first, then local overrides.
export const loadEnv = () => {
  if (loaded) return;
  const quiet = process.env.NODE_ENV === 'test';
  dotenv.config({ path: '.env', quiet });
  dotenv.config({ path: '.env.local', override: true, quiet });
  loaded = true;
};

// Ensure env is initialized as soon as this module is imported.
loadEnv();

/** Pure parser: "true"/"false" (trimmed, case-insensitive) → boolean. Throws otherwise. */
export function parseBooleanEnvValue(value: string): boolean {
  const lower = value.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  throw new Error("Value must be 'true' or 'false'");
}

/** Pure parser: string → number. Throws if not a valid number. */
export function parseNumberEnvValue(value: string): number {
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new TypeError('Value must be a number');
  }
  return parsed;
}

/** Pure parser: comma-separated string → trimmed non-empty strings. */
export function parseCsvValue(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Environment key/value source (e.g. process.env or a simulated object for tests). */
export type EnvSource = Record<string, string | undefined>;

function getRequiredEnvFrom(source: EnvSource, key: string): string {
  const value = source[key];
  if (!value) {
    throw new Error(`${key} is required`);
  }
  return value;
}

function getOptionalEnvFrom(source: EnvSource, key: string): string | undefined {
  const value = source[key];
  return value !== undefined && value !== '' ? value : undefined;
}

function getBooleanEnvFrom(source: EnvSource, key: string): boolean | undefined {
  const value = source[key];
  if (value === undefined || value === '') return undefined;
  return parseBooleanEnvValue(value);
}

function getNumberEnvFrom(source: EnvSource, key: string): number | undefined {
  const value = source[key];
  if (value === undefined || value === '') return undefined;
  return parseNumberEnvValue(value);
}

function getCsvEnvFrom(source: EnvSource, key: string): string[] | undefined {
  const raw = getOptionalEnvFrom(source, key);
  if (!raw) return undefined;
  return parseCsvValue(raw);
}

/**
 * Resolves the database URL from an env source.
 * 1. If DATABASE_URL is set and non-empty, return it.
 * 2. Else if all of DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME are set, build and return the URL.
 * 3. Else throw.
 */
export function resolveDatabaseUrl(source: EnvSource): string {
  const url = getOptionalEnvFrom(source, 'DATABASE_URL');
  if (url !== undefined && url !== '') return url;

  const host = getOptionalEnvFrom(source, 'DB_HOST');
  const port = getNumberEnvFrom(source, 'DB_PORT');
  const user = getOptionalEnvFrom(source, 'DB_USER');
  const password = getOptionalEnvFrom(source, 'DB_PASSWORD');
  const dbName = getOptionalEnvFrom(source, 'DB_NAME');

  if (
    host !== undefined &&
    host !== '' &&
    port !== undefined &&
    user !== undefined &&
    user !== '' &&
    password !== undefined &&
    password !== '' &&
    dbName !== undefined &&
    dbName !== ''
  ) {
    return `postgres://${user}:${encodeURIComponent(password)}@${host}:${port}/${dbName}`;
  }

  throw new Error(
    'DATABASE_URL or all of DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME are required',
  );
}

/**
 * Express `trust proxy` value for `source`. Hop count (e.g. 1 = one ingress), or false when none.
 * `true` is not returned — express-rate-limit rejects it (ERR_ERL_PERMISSIVE_TRUST_PROXY).
 */
export function resolveTrustProxySetting(source: EnvSource): number | boolean {
  const raw = getOptionalEnvFrom(source, 'TRUST_PROXY_HOPS');
  if (raw !== undefined && raw !== '') {
    const n = parseNumberEnvValue(raw);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error('TRUST_PROXY_HOPS must be a non-negative integer');
    }
    return n === 0 ? false : n;
  }
  return getOptionalEnvFrom(source, 'NODE_ENV') === 'development' ? false : 1;
}

/**
 * URL path the API is served under, normalised to a leading slash and no trailing one. Express
 * mounts a path without a leading slash against the wrong prefix rather than failing, and nothing
 * else validates this value.
 */
export function resolveApiBasePath(source: EnvSource): string {
  const raw = (getOptionalEnvFrom(source, 'API_BASE_PATH') ?? '').trim();
  if (raw === '' || raw === '/') {
    return '';
  }
  const withLeadingSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withoutTrailingSlashes(withLeadingSlash);
}

/** The value when it is a whole number of at least 1; undefined otherwise. */
const positiveInteger = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isInteger(value) && value >= 1 ? value : undefined;

/** Worker pool a job type runs in. A pod runs the pools listed in JOB_POOLS. */
export const JobPool = {
  light: 'light',
  heavy: 'heavy',
} as const;
export type JobPoolCode = (typeof JobPool)[keyof typeof JobPool];

/** Background job runner settings. */
export interface JobSettings {
  /** Pools this pod runs. */
  pools: JobPoolCode[];
  pollMs: Record<JobPoolCode, number>;
  leaseMs: Record<JobPoolCode, number>;
  /** Jobs one pod runs at once, per pool. */
  concurrency: Record<JobPoolCode, number>;
  /** Run time for a job type that does not set its own. */
  timeoutMs: Record<JobPoolCode, number>;
  /** Attempts for a job type that does not set its own. */
  maxAttempts: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  sweepIntervalMs: number;
  /** Finished jobs deleted per sweep. */
  retentionBatch: number;
  succeededRetentionDays: number;
  /** Applies to dead and cancelled jobs. */
  deadRetentionDays: number;
  /** How long shutdown waits for running jobs before aborting them. */
  drainMs: number;
  /** How long an aborted handler has to stop before its lease is left to expire. */
  abortGraceMs: number;
  /** Least time between progress writes for one job. */
  progressIntervalMs: number;
  /** Largest result file a job may store. */
  resultMaxBytes: number;
  /** Days a stored result is kept. */
  resultRetentionDays: number;
  /** Result files deleted per sweep. */
  resultSweepBatch: number;
  /** Storage profile and key prefix for result files. */
  resultsStorageProfile: string;
  resultsStoragePrefix: string;
}

/** Largest delay a Node timer accepts; a longer one fires after 1 ms. */
export const MAX_TIMER_MS = 2_147_483_647;

/** A heartbeat runs every third of the lease, so a shorter lease would beat continuously. */
const MIN_LEASE_MS = 1000;

/** Past this, now() minus the retention overflows a Postgres timestamp. */
export const MAX_RETENTION_DAYS = 36_500;

/** file.size is an integer column. */
const MAX_RESULT_BYTES = 2_147_483_647;

/** Unset uses the fallback; a value that is not a whole number from `min` to `max` throws. */
export function wholeNumberSetting(
  source: EnvSource,
  key: string,
  fallback: number,
  { min = 1, max = MAX_TIMER_MS }: { min?: number; max?: number } = {},
): number {
  const raw = getOptionalEnvFrom(source, key);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be a whole number from ${min} to ${max}, got '${raw}'`);
  }
  return value;
}

/**
 * An express.json `limit`. The parser reads an unknown unit as bytes and a value with no leading
 * number as no limit, so anything but whole kb or mb throws.
 */
function bodySizeSetting(source: EnvSource, key: string, fallback: string): string {
  const raw = getOptionalEnvFrom(source, key);
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d*(kb|mb)$/i.test(raw)) {
    throw new Error(`${key} must be a whole number of kb or mb, such as 1mb, got '${raw}'`);
  }
  return raw;
}

/** Largest JSON body on design, admin and core, such as a form's design. */
const resolveJsonBodyLimit = (source: EnvSource): string =>
  bodySizeSetting(source, 'HTTP_JSON_BODY_LIMIT', '10mb');

/** Largest JSON body on submit, which takes anonymous requests. See docs/capacity.md. */
const resolveSubmitJsonBodyLimit = (source: EnvSource): string =>
  bodySizeSetting(source, 'HTTP_SUBMIT_JSON_BODY_LIMIT', '1mb');

const isJobPool = (value: string): value is JobPoolCode =>
  (Object.values(JobPool) as string[]).includes(value);

function resolveJobPools(source: EnvSource): JobPoolCode[] {
  const raw = getCsvEnvFrom(source, 'JOB_POOLS');
  if (!raw) return [JobPool.light, JobPool.heavy];
  const unknown = raw.filter((pool) => !isJobPool(pool));
  if (unknown.length > 0) {
    throw new Error(`JOB_POOLS has unknown pools: ${unknown.join(', ')}`);
  }
  return [...new Set(raw.filter(isJobPool))];
}

/** Job runner settings from `source`. A set value that is not valid stops startup. */
export function resolveJobSettings(source: EnvSource): JobSettings {
  const setting = (key: string, fallback: number) => wholeNumberSetting(source, key, fallback);
  const lease = (key: string, fallback: number) =>
    wholeNumberSetting(source, key, fallback, { min: MIN_LEASE_MS });
  const retentionDays = (key: string, fallback: number) =>
    wholeNumberSetting(source, key, fallback, { max: MAX_RETENTION_DAYS });
  const resultsStoragePrefix = getOptionalEnvFrom(source, 'JOB_RESULTS_STORAGE_PREFIX') ?? 'jobs';
  if (!isStoragePrefix(resultsStoragePrefix)) {
    throw new Error(
      `JOB_RESULTS_STORAGE_PREFIX is not a valid storage prefix, got '${resultsStoragePrefix}'`,
    );
  }
  return {
    pools: resolveJobPools(source),
    pollMs: {
      light: setting('JOB_LIGHT_POLL_MS', 2_000),
      heavy: setting('JOB_HEAVY_POLL_MS', 10_000),
    },
    leaseMs: {
      light: lease('JOB_LIGHT_LEASE_MS', 60_000),
      heavy: lease('JOB_HEAVY_LEASE_MS', 90_000),
    },
    concurrency: {
      light: setting('JOB_LIGHT_CONCURRENCY', 4),
      heavy: setting('JOB_HEAVY_CONCURRENCY', 1),
    },
    timeoutMs: {
      light: setting('JOB_LIGHT_TIMEOUT_MS', 300_000),
      heavy: setting('JOB_HEAVY_TIMEOUT_MS', 1_800_000),
    },
    maxAttempts: setting('JOB_MAX_ATTEMPTS', 3),
    backoffBaseMs: setting('JOB_BACKOFF_BASE_MS', 30_000),
    backoffMaxMs: setting('JOB_BACKOFF_MAX_MS', 1_800_000),
    sweepIntervalMs: setting('JOB_SWEEP_INTERVAL_MS', 60_000),
    retentionBatch: setting('JOB_RETENTION_BATCH', 1000),
    succeededRetentionDays: retentionDays('JOB_SUCCEEDED_RETENTION_DAYS', 30),
    deadRetentionDays: retentionDays('JOB_DEAD_RETENTION_DAYS', 90),
    drainMs: setting('JOB_DRAIN_MS', 15_000),
    abortGraceMs: setting('JOB_ABORT_GRACE_MS', 2_000),
    progressIntervalMs: wholeNumberSetting(source, 'JOB_PROGRESS_INTERVAL_MS', 5_000, {
      min: 1_000,
    }),
    resultMaxBytes: wholeNumberSetting(source, 'JOB_RESULT_MAX_BYTES', 209_715_200, {
      max: MAX_RESULT_BYTES,
    }),
    resultRetentionDays: retentionDays('JOB_RESULT_RETENTION_DAYS', 7),
    resultSweepBatch: setting('JOB_RESULT_SWEEP_BATCH', 100),
    resultsStorageProfile: getOptionalEnvFrom(source, 'JOB_RESULTS_STORAGE_PROFILE') ?? 'default',
    resultsStoragePrefix,
  };
}

export interface FormEngineSweepSettings {
  /** Time between sweeps; 0 pauses them. */
  intervalMs: number;
  /** How old the latest write of an intent must be before the sweep takes it. */
  graceMs: number;
  /** Intents taken per sweep. */
  batch: number;
}

/** Longer than any write runs: the sweep deletes the document of a write still in flight. */
const MIN_SWEEP_GRACE_MS = 900_000;

/** Form engine sweep settings from `source`. A set value that is not valid stops startup. */
export function resolveFormEngineSweepSettings(source: EnvSource): FormEngineSweepSettings {
  return {
    intervalMs: wholeNumberSetting(source, 'FORM_ENGINE_SWEEP_INTERVAL_MS', 300_000, { min: 0 }),
    graceMs: wholeNumberSetting(source, 'FORM_ENGINE_SWEEP_GRACE_MS', 3_600_000, {
      min: MIN_SWEEP_GRACE_MS,
    }),
    batch: wholeNumberSetting(source, 'FORM_ENGINE_SWEEP_BATCH', 50),
  };
}

export interface ShutdownSettings {
  /** How long SIGTERM keeps serving while routing moves off the pod; 0 stops serving at once. */
  delayMs: number;
  /** Shutdown exits by this deadline whatever is still running. */
  timeoutMs: number;
}

/** Shutdown settings from `source`. A set value that is not valid stops startup. */
export function resolveShutdownSettings(source: EnvSource): ShutdownSettings {
  return {
    delayMs: wholeNumberSetting(source, 'SHUTDOWN_DELAY_MS', 5_000, { min: 0 }),
    timeoutMs: wholeNumberSetting(source, 'SHUTDOWN_TIMEOUT_MS', 28_000),
  };
}

export interface TurnstileSettings {
  siteKey?: string;
  secretKey?: string;
  /** Page hostnames the widget may run on; a listed name also admits its subdomains. */
  hostnames: string[];
  /** Identity providers whose callers are challenged. 'public' means anonymous. */
  protectedProviders: string[];
  verifyTimeoutMs: number;
  /** Allows Cloudflare's published test secrets. Used in local, PR, dev and test environments. */
  allowTestKeys: boolean;
}
export function resolveTurnstileSettings(source: EnvSource): TurnstileSettings {
  return {
    siteKey: getOptionalEnvFrom(source, 'TURNSTILE_SITE_KEY'),
    secretKey: getOptionalEnvFrom(source, 'TURNSTILE_SECRET_KEY'),
    hostnames: (getCsvEnvFrom(source, 'TURNSTILE_HOSTNAMES') ?? []).map((h) => h.toLowerCase()),
    protectedProviders: (getCsvEnvFrom(source, 'TURNSTILE_PROTECTED_PROVIDERS') ?? ['public']).map(
      (p) => p.toLowerCase(),
    ),
    verifyTimeoutMs: getNumberEnvFrom(source, 'TURNSTILE_VERIFY_TIMEOUT_MS') ?? 5000,
    allowTestKeys: getBooleanEnvFrom(source, 'TURNSTILE_ALLOW_TEST_KEYS') ?? false,
  };
}

export interface NotificationSettings {
  /** Emails the environment sends in a day; the rest wait for the next day. */
  dailyLimit: number;
  /** The IANA time zone whose midnight starts each day of the email limit. */
  dailyResetTimeZone: string;
}

// The provider's quota is 100,000 emails a month; 3,000 a day over 31 days stays under it.
const DEFAULT_DAILY_LIMIT = 3000;
const MAX_DAILY_LIMIT = 100_000;

// An IANA name as written. Intl also takes offsets and abbreviations, which Postgres, applying the
// zone, reads differently: '-07:00' as seven hours ahead, 'PST' as a fixed offset.
const isTimeZone = (zone: string): boolean => {
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions()
      .timeZone;
    return resolved === zone && !/^[+-]/.test(zone);
  } catch {
    return false;
  }
};

/** Notification settings from `source`. A set value that is not valid stops startup. */
export function resolveNotificationSettings(source: EnvSource): NotificationSettings {
  const dailyResetTimeZone =
    getOptionalEnvFrom(source, 'NOTIFICATION_DAILY_RESET_TIME_ZONE') ?? 'America/Vancouver';
  if (!isTimeZone(dailyResetTimeZone)) {
    throw new Error(
      `NOTIFICATION_DAILY_RESET_TIME_ZONE is not an IANA time zone, got '${dailyResetTimeZone}'`,
    );
  }
  return {
    dailyLimit: wholeNumberSetting(source, 'NOTIFICATION_DAILY_LIMIT', DEFAULT_DAILY_LIMIT, {
      max: MAX_DAILY_LIMIT,
    }),
    dailyResetTimeZone,
  };
}

/** Build an env reader that reads from the given source. Use in tests with a simulated .env object. */
export function createEnvReader(source: EnvSource) {
  return {
    loadEnv,
    getRequiredEnv: (key: string) => getRequiredEnvFrom(source, key),
    getOptionalEnv: (key: string) => getOptionalEnvFrom(source, key),
    getBooleanEnv: (key: string) => getBooleanEnvFrom(source, key),
    getNumberEnv: (key: string) => getNumberEnvFrom(source, key),
    getCsvEnv: (key: string) => getCsvEnvFrom(source, key),
    getDatabaseUrl: () => resolveDatabaseUrl(source),
    getJsonBodyLimit: () => resolveJsonBodyLimit(source),
    getSubmitJsonBodyLimit: () => resolveSubmitJsonBodyLimit(source),
    getDbAdminDatabase: () => getOptionalEnvFrom(source, 'DB_ADMIN_DATABASE'),
    getDbRuntimeRole: () => getOptionalEnvFrom(source, 'DB_RUNTIME_ROLE'),
    // Pipeline performance fix: Revert if needed.
    getDbConnectionTimeoutMs: () => getNumberEnvFrom(source, 'DB_CONNECTION_TIMEOUT_MS') ?? 10000,
    getDbQueryTimeoutMs: () => getNumberEnvFrom(source, 'DB_QUERY_TIMEOUT_MS') ?? 60000,
    getDbStatementTimeoutMs: () => getNumberEnvFrom(source, 'DB_STATEMENT_TIMEOUT_MS') ?? 60000,
    getDbLockTimeoutMs: () => getNumberEnvFrom(source, 'DB_LOCK_TIMEOUT_MS') ?? 10000,
    getDbMigrationReadyAttempts: () => getNumberEnvFrom(source, 'DB_MIGRATION_READY_ATTEMPTS') ?? 5,
    getDbMigrationReadySleepMs: () =>
      getNumberEnvFrom(source, 'DB_MIGRATION_READY_SLEEP_MS') ?? 5000,
    // Pipeline performance fix: Revert if needed.
    getSystemSobaUserEmail: () => getOptionalEnvFrom(source, 'SYSTEM_SOBA_USER_EMAIL'),
    getSystemSobaSubject: () => getOptionalEnvFrom(source, 'SOBA_SYSTEM_SUBJECT'),
    isDevelopment: () => getOptionalEnvFrom(source, 'NODE_ENV') === 'development',
    getPluginsPath: () =>
      getOptionalEnvFrom(source, 'PLUGINS_PATH') ??
      getOptionalEnvFrom(source, 'WORKSPACE_PLUGINS_PATH'),
    getCacheDefaultCode: () => getOptionalEnvFrom(source, 'CACHE_DEFAULT_CODE'),
    getMessageBusDefaultCode: () => getOptionalEnvFrom(source, 'MESSAGEBUS_DEFAULT_CODE'),
    getEventStreamDefaultCode: () => getOptionalEnvFrom(source, 'EVENTSTREAM_DEFAULT_CODE'),
    getTempStorageDefaultCode: () => getOptionalEnvFrom(source, 'TEMPSTORAGE_DEFAULT_CODE'),
    getVirusScanDefaultCode: () => getOptionalEnvFrom(source, 'VIRUSSCAN_DEFAULT_CODE'),
    getFormEngineDefaultCode: () => getOptionalEnvFrom(source, 'FORM_ENGINE_DEFAULT_CODE'),
    /** User search plugin codes, in merge order. Unset enables none. */
    getUserSearchPlugins: () => getCsvEnvFrom(source, 'USER_SEARCH_PLUGINS') ?? [],
    getCredentialIssuerDefaultCode: () =>
      getOptionalEnvFrom(source, 'CREDENTIAL_ISSUER_DEFAULT_CODE'),
    getPostSubmissionActionPlugins: () =>
      getCsvEnvFrom(source, 'POST_SUBMISSION_ACTION_PLUGINS') ?? [],
    getTenantEngineDefaultCode: () => getOptionalEnvFrom(source, 'TENANT_ENGINE_DEFAULT_CODE'),
    getWorkflowEngineDefaultCode: () => getOptionalEnvFrom(source, 'WORKFLOW_ENGINE_DEFAULT_CODE'),
    getNotificationDefaultCode: () => getOptionalEnvFrom(source, 'NOTIFICATION_DEFAULT_CODE'),
    getDocumentGenerationDefaultCode: () =>
      getOptionalEnvFrom(source, 'DOCUMENT_GENERATION_DEFAULT_CODE'),
    /** Renders one process runs at once. Unset, or not a whole number of at least 1, is 2. */
    getDocumentGenerationMaxConcurrent: () =>
      positiveInteger(getNumberEnvFrom(source, 'DOCUMENT_GENERATION_MAX_CONCURRENT')) ?? 2,
    /**
     * File uploads one process holds at once. Unset, or a non-positive/non-integer number, is 10;
     * non-numeric values fail startup.
     */
    getFilesMaxConcurrentUploads: () =>
      positiveInteger(getNumberEnvFrom(source, 'FILES_MAX_CONCURRENT_UPLOADS')) ?? 10,
    /** Login provider a new workspace's audience is protected by (must be a seeded identity_provider code). */
    getDefaultSubmitterProvider: () =>
      getOptionalEnvFrom(source, 'DEFAULT_SUBMITTER_PROVIDER') ?? 'azureidir',
    getStorageProfiles: () => {
      const raw = getOptionalEnvFrom(source, 'STORAGE_PROFILES');
      return raw ? parseCsvValue(raw) : [];
    },
    /** Public URL of the designer (staff) app. Unset is reported as absent, never guessed. */
    getDesignerAppUrl: () => getOptionalEnvFrom(source, 'DESIGNER_APP_URL'),
    /** Public URL of the forms (submitter) app. Unset is reported as absent, never guessed. */
    getFormsAppUrl: () => getOptionalEnvFrom(source, 'FORMS_APP_URL'),
    /**
     * Same values for composing links that leave the system, such as email. These throw rather than
     * fall back: a message carrying a wrong or localhost link cannot be recalled.
     */
    requireDesignerAppUrl: () => getRequiredEnvFrom(source, 'DESIGNER_APP_URL'),
    requireFormsAppUrl: () => getRequiredEnvFrom(source, 'FORMS_APP_URL'),
    getRateLimitWindowMs: () => getNumberEnvFrom(source, 'RATE_LIMIT_WINDOW_MS'),
    getRateLimitMax: () => getNumberEnvFrom(source, 'RATE_LIMIT_MAX'),
    getRateLimitApiWindowMs: () => getNumberEnvFrom(source, 'RATE_LIMIT_API_WINDOW_MS'),
    getRateLimitApiMax: () => getNumberEnvFrom(source, 'RATE_LIMIT_API_MAX'),
    getRateLimitPublicWindowMs: () => getNumberEnvFrom(source, 'RATE_LIMIT_PUBLIC_WINDOW_MS'),
    getRateLimitPublicMax: () => getNumberEnvFrom(source, 'RATE_LIMIT_PUBLIC_MAX'),
    getRateLimitRenderWindowMs: () => getNumberEnvFrom(source, 'RATE_LIMIT_RENDER_WINDOW_MS'),
    getRateLimitRenderMax: () => getNumberEnvFrom(source, 'RATE_LIMIT_RENDER_MAX'),
    /** URL path the API is served under, e.g. `/chefs`. Empty serves at the host root. */
    getApiBasePath: () => resolveApiBasePath(source),
    getTrustProxySetting: () => resolveTrustProxySetting(source),
    /** Production CORS allowlist (comma-separated trusted origins). */
    getCorsOrigins: () => getCsvEnvFrom(source, 'CORS_ORIGIN'),
    /** Development CORS fallback origins, used when CORS_ORIGIN is unset in development. */
    getCorsDevOrigins: () => getCsvEnvFrom(source, 'CORS_DEV_ORIGIN'),
    getTemporalAllowed: () => getBooleanEnvFrom(source, 'TEMPORAL_ALLOWED') ?? false,
    getTemporalAddress: () => getOptionalEnvFrom(source, 'TEMPORAL_ADDRESS') ?? 'localhost:7233',
    getTemporalNamespace: () => getOptionalEnvFrom(source, 'TEMPORAL_NAMESPACE') ?? 'default',
    getTemporalTaskQueue: () => getOptionalEnvFrom(source, 'TEMPORAL_TASK_QUEUE') ?? 'soba',
    getTemporalWorkerHealthPort: () =>
      getNumberEnvFrom(source, 'TEMPORAL_WORKER_HEALTH_PORT') ?? 9090,
    getJobSettings: () => resolveJobSettings(source),
    getFormEngineSweepSettings: () => resolveFormEngineSweepSettings(source),
    getShutdownSettings: () => resolveShutdownSettings(source),
    getTurnstileSettings: () => resolveTurnstileSettings(source),
    getNotificationSettings: () => resolveNotificationSettings(source),
  };
}

export type EnvReader = ReturnType<typeof createEnvReader>;

export interface IntegrationGatewaySettings {
  issuer: string;
  jwksUri: string;
  audience: string;
  clientIdClaim: 'consumername' | 'consumerid';
}

/** Missing or invalid gateway configuration disables incoming integration authentication. */
export const resolveIntegrationGatewaySettings = (
  source: EnvSource,
): IntegrationGatewaySettings | undefined => {
  const issuer = getOptionalEnvFrom(source, 'INTEGRATION_GATEWAY_ISSUER')?.trim();
  const jwksUri = getOptionalEnvFrom(source, 'INTEGRATION_GATEWAY_JWKS_URI')?.trim();
  const audience = getOptionalEnvFrom(source, 'INTEGRATION_GATEWAY_AUDIENCE')?.trim();
  const clientIdClaim =
    getOptionalEnvFrom(source, 'INTEGRATION_GATEWAY_CLIENT_ID_CLAIM')?.trim() || 'consumername';
  if (
    !issuer ||
    !jwksUri ||
    !audience ||
    (clientIdClaim !== 'consumername' && clientIdClaim !== 'consumerid')
  )
    return undefined;
  const development = getOptionalEnvFrom(source, 'NODE_ENV') === 'development';
  try {
    for (const value of [issuer, jwksUri]) {
      const url = new URL(value);
      if (!isTrustedGatewayUrl(url, development) || url.username || url.password) return undefined;
    }
  } catch {
    return undefined;
  }
  return { issuer, jwksUri, audience, clientIdClaim };
};

/** HTTPS, or plain HTTP on this machine in development, where the local dev gateway serves. */
const isTrustedGatewayUrl = (url: URL, development: boolean): boolean =>
  url.protocol === 'https:' ||
  (development &&
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1'));

const getRequiredEnv = (key: string): string => getRequiredEnvFrom(process.env, key);
const getOptionalEnv = (key: string): string | undefined => getOptionalEnvFrom(process.env, key);
const getBooleanEnv = (key: string): boolean | undefined => getBooleanEnvFrom(process.env, key);
const getNumberEnv = (key: string): number | undefined => getNumberEnvFrom(process.env, key);
const getCsvEnv = (key: string): string[] | undefined => getCsvEnvFrom(process.env, key);

export const env = {
  getIntegrationGatewaySettings: () => resolveIntegrationGatewaySettings(process.env),
  loadEnv,
  getRequiredEnv,
  getOptionalEnv,
  getBooleanEnv,
  getNumberEnv,
  getCsvEnv,
  getDatabaseUrl: () => resolveDatabaseUrl(process.env),
  getJsonBodyLimit: () => resolveJsonBodyLimit(process.env),
  getSubmitJsonBodyLimit: () => resolveSubmitJsonBodyLimit(process.env),
  getDbAdminDatabase: () => getOptionalEnv('DB_ADMIN_DATABASE'),
  getDbRuntimeRole: () => getOptionalEnv('DB_RUNTIME_ROLE'),
  // Pipeline performance fix: Revert if needed.
  getDbConnectionTimeoutMs: () => getNumberEnv('DB_CONNECTION_TIMEOUT_MS') ?? 10000,
  getDbQueryTimeoutMs: () => getNumberEnv('DB_QUERY_TIMEOUT_MS') ?? 60000,
  getDbStatementTimeoutMs: () => getNumberEnv('DB_STATEMENT_TIMEOUT_MS') ?? 60000,
  getDbLockTimeoutMs: () => getNumberEnv('DB_LOCK_TIMEOUT_MS') ?? 10000,
  getDbMigrationReadyAttempts: () => getNumberEnv('DB_MIGRATION_READY_ATTEMPTS') ?? 5,
  getDbMigrationReadySleepMs: () => getNumberEnv('DB_MIGRATION_READY_SLEEP_MS') ?? 5000,
  // Pipeline performance fix: Revert if needed.
  getSystemSobaUserEmail: () => getOptionalEnv('SYSTEM_SOBA_USER_EMAIL'),
  /** Subject for the system SOBA user identity (provider=system). Default in code: soba-system. */
  getSystemSobaSubject: () => getOptionalEnv('SOBA_SYSTEM_SUBJECT'),
  isDevelopment: () => getOptionalEnv('NODE_ENV') === 'development',
  getPluginsPath: () => getOptionalEnv('PLUGINS_PATH') ?? getOptionalEnv('WORKSPACE_PLUGINS_PATH'),
  getCacheDefaultCode: () => getOptionalEnv('CACHE_DEFAULT_CODE'),
  getMessageBusDefaultCode: () => getOptionalEnv('MESSAGEBUS_DEFAULT_CODE'),
  getEventStreamDefaultCode: () => getOptionalEnv('EVENTSTREAM_DEFAULT_CODE'),
  getTempStorageDefaultCode: () => getOptionalEnv('TEMPSTORAGE_DEFAULT_CODE'),
  getVirusScanDefaultCode: () => getOptionalEnv('VIRUSSCAN_DEFAULT_CODE'),
  getFormEngineDefaultCode: () => getOptionalEnv('FORM_ENGINE_DEFAULT_CODE'),
  /** User search plugin codes, in merge order. Unset enables none. */
  getUserSearchPlugins: () => getCsvEnv('USER_SEARCH_PLUGINS') ?? [],
  getCredentialIssuerDefaultCode: () => getOptionalEnv('CREDENTIAL_ISSUER_DEFAULT_CODE'),
  /** Post-submission action plugins this environment runs, by code. Empty runs none. */
  getPostSubmissionActionPlugins: () => getCsvEnv('POST_SUBMISSION_ACTION_PLUGINS') ?? [],
  getTenantEngineDefaultCode: () => getOptionalEnv('TENANT_ENGINE_DEFAULT_CODE'),
  getWorkflowEngineDefaultCode: () => getOptionalEnv('WORKFLOW_ENGINE_DEFAULT_CODE'),
  getNotificationDefaultCode: () => getOptionalEnv('NOTIFICATION_DEFAULT_CODE'),
  /** Document generation backend the consumer defaults to (a discovered plugin code). */
  getDocumentGenerationDefaultCode: () => getOptionalEnv('DOCUMENT_GENERATION_DEFAULT_CODE'),
  /** Renders one process runs at once. Unset, or not a whole number of at least 1, is 2. */
  getDocumentGenerationMaxConcurrent: () =>
    positiveInteger(getNumberEnv('DOCUMENT_GENERATION_MAX_CONCURRENT')) ?? 2,
  /** Login provider a new workspace's audience is protected by (must be a seeded identity_provider code). */
  getDefaultSubmitterProvider: () => getOptionalEnv('DEFAULT_SUBMITTER_PROVIDER') ?? 'azureidir',
  getStorageProfiles: () => {
    const raw = getOptionalEnv('STORAGE_PROFILES');
    return raw ? parseCsvValue(raw) : [];
  },
  /** Public URL of the designer (staff) app. Unset is reported as absent, never guessed. */
  getDesignerAppUrl: () => getOptionalEnv('DESIGNER_APP_URL'),
  /** Public URL of the forms (submitter) app. Unset is reported as absent, never guessed. */
  getFormsAppUrl: () => getOptionalEnv('FORMS_APP_URL'),
  /**
   * Same values for composing links that leave the system, such as email. These throw rather than
   * fall back: a message carrying a wrong or localhost link cannot be recalled.
   */
  requireDesignerAppUrl: () => getRequiredEnv('DESIGNER_APP_URL'),
  requireFormsAppUrl: () => getRequiredEnv('FORMS_APP_URL'),
  getRateLimitWindowMs: () => getNumberEnv('RATE_LIMIT_WINDOW_MS'),
  getRateLimitMax: () => getNumberEnv('RATE_LIMIT_MAX'),
  getRateLimitApiWindowMs: () => getNumberEnv('RATE_LIMIT_API_WINDOW_MS'),
  getRateLimitApiMax: () => getNumberEnv('RATE_LIMIT_API_MAX'),
  getRateLimitPublicWindowMs: () => getNumberEnv('RATE_LIMIT_PUBLIC_WINDOW_MS'),
  getRateLimitPublicMax: () => getNumberEnv('RATE_LIMIT_PUBLIC_MAX'),
  getRateLimitRenderWindowMs: () => getNumberEnv('RATE_LIMIT_RENDER_WINDOW_MS'),
  getRateLimitRenderMax: () => getNumberEnv('RATE_LIMIT_RENDER_MAX'),
  /** URL path the API is served under, e.g. `/chefs`. Empty serves at the host root. */
  getApiBasePath: () => resolveApiBasePath(process.env),
  getTrustProxySetting: () => resolveTrustProxySetting(process.env),
  /** Production CORS allowlist (comma-separated trusted origins). */
  getCorsOrigins: () => getCsvEnv('CORS_ORIGIN'),
  /** Development CORS fallback origins, used when CORS_ORIGIN is unset in development. */
  getCorsDevOrigins: () => getCsvEnv('CORS_DEV_ORIGIN'),
  getTemporalAllowed: () => getBooleanEnv('TEMPORAL_ALLOWED') ?? false,
  getTemporalAddress: () => getOptionalEnv('TEMPORAL_ADDRESS') ?? 'localhost:7233',
  getTemporalNamespace: () => getOptionalEnv('TEMPORAL_NAMESPACE') ?? 'default',
  getTemporalTaskQueue: () => getOptionalEnv('TEMPORAL_TASK_QUEUE') ?? 'soba',
  getTemporalWorkerHealthPort: () => getNumberEnv('TEMPORAL_WORKER_HEALTH_PORT') ?? 9090,
  // Integration API listener; the chart sets it from backend.service.integrationPort.
  getIntegrationPort: () => getNumberEnv('INTEGRATION_PORT') ?? 4001,
  /** Gateway URL integration consumers call: the published spec's server, shown with API keys. */
  getIntegrationApiPublicUrl: () =>
    getOptionalEnv('INTEGRATION_API_PUBLIC_URL')?.trim() || undefined,
  // Match the chart's haproxy.router.openshift.io/timeout annotation.
  getHttpRouteTimeoutMs: () => getNumberEnv('HTTP_ROUTE_TIMEOUT_MS'),
  // Budget for one outbound call. Unset derives it from the route timeout.
  getHttpOutboundTimeoutMs: () => getNumberEnv('HTTP_OUTBOUND_TIMEOUT_MS'),
  // Max upload size accepted by the files API. Feature-level (not per storage backend).
  getFilesMaxFileSizeMb: () => getNumberEnv('FILES_MAX_FILE_SIZE_MB') || 10,
  /**
   * File uploads one process holds at once. Unset, or a non-positive/non-integer number, is 10;
   * non-numeric values fail startup.
   */
  getFilesMaxConcurrentUploads: () =>
    positiveInteger(getNumberEnv('FILES_MAX_CONCURRENT_UPLOADS')) ?? 10,
  // Storage profile the files feature reads/writes. Defaults to 'default'.
  getFilesStorageProfile: () => getOptionalEnv('FILES_STORAGE_PROFILE') ?? 'default',
  // Key prefix the files feature stores under within its profile. Defaults to 'attachments'.
  getFilesStoragePrefix: () => getOptionalEnv('FILES_STORAGE_PREFIX') ?? 'attachments',
  // Max upload size accepted by the templates API. Feature-level (not per storage backend).
  getTemplatesMaxFileSizeMb: () => getNumberEnv('TEMPLATES_MAX_FILE_SIZE_MB') || 10,
  // Storage profile the templates feature reads/writes. Defaults to 'default'.
  getTemplatesStorageProfile: () => getOptionalEnv('TEMPLATES_STORAGE_PROFILE') ?? 'default',
  // Key prefix the templates feature stores under within its profile. Defaults to 'templates'.
  getTemplatesStoragePrefix: () => getOptionalEnv('TEMPLATES_STORAGE_PREFIX') ?? 'templates',
  // Queued or running submission exports one form may have at once. Not a whole number of at least 1
  // stops the start with an error naming the variable.
  getSubmissionExportActiveLimit: () =>
    wholeNumberSetting(process.env, 'SUBMISSION_EXPORT_ACTIVE_LIMIT', 2),
  getJobSettings: () => resolveJobSettings(process.env),
  getFormEngineSweepSettings: () => resolveFormEngineSweepSettings(process.env),
  getShutdownSettings: () => resolveShutdownSettings(process.env),
  getTurnstileSettings: () => resolveTurnstileSettings(process.env),
  getNotificationSettings: () => resolveNotificationSettings(process.env),
};
