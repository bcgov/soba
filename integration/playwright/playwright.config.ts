import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import path from 'node:path';

// Load .env
dotenv.config({ path: path.resolve(__dirname, '.env') });

const depEnv = process.env.DEP_ENV || 'dev';
const authFile = path.resolve(__dirname, 'support', 'user.json');

function getExpectedURL(depEnv: string): string {
  // PR environments: DEP_ENV is a PR number
  if (/^\d+$/.test(depEnv)) {
    const prNumber = Number(depEnv);
    return `https://submit-dev.apps.gold.devops.gov.bc.ca/designer-${prNumber}/en`;
  }

  switch (depEnv.toLowerCase()) {
    case 'dev':
      return 'https://submit-dev.apps.gold.devops.gov.bc.ca/designer/en';

    case 'test':
      return 'https://submit-test.apps.gold.devops.gov.bc.ca/designer/en';

    case 'prod':
      return 'https://submit.apps.gold.devops.gov.bc.ca/designer/en/';

    default:
      throw new Error(`Invalid DEP_ENV: ${depEnv}`);
  }
}

const resolvedBaseURL = process.env.BASE_URL || getExpectedURL(depEnv);
const BASE_URL = resolvedBaseURL;
const isCI = Boolean(process.env.CI);

console.log(`DEP_ENV: ${depEnv}`);
console.log(`Playwright Base URL: ${BASE_URL}`);

export default defineConfig({
  testDir: './tests',

  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: isCI ? 2 : 0,

  expect: {
    timeout: 10_000,
  },

  use: {
    baseURL: BASE_URL,

    headless: true,
    navigationTimeout: 30_000,

    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    trace: isCI ? 'off' : 'on-first-retry',

    ignoreHTTPSErrors: true,
  },

  reporter: isCI ? [['list'], ['github']] : [['list'], ['html', { open: 'never' }]],

  outputDir: 'test-results',

  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: BASE_URL,
        headless: true,
        // Setup fills the login password; never record a trace for it.
        trace: 'off',
      },
    },

    {
      name: 'form-creation',
      testMatch: /form_creation\.spec\.ts$/,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: authFile,
      },
    },

    {
      name: 'form-management',
      testMatch: /user_form_mangement\.spec\.ts$/,
      dependencies: ['form-creation'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: authFile,
      },
    },

    // Other E2E tests use the authenticated session and the shared form.
    {
      name: 'chromium',
      testIgnore: [
        /anonymous_turnstile\.spec\.ts$/,
        /\.setup\.ts$/,
        /form_creation\.spec\.ts$/,
        /user_form_mangement\.spec\.ts$/,
        /user_form_submission\.spec\.ts$/,
      ],
      use: {
        ...devices['Desktop Chrome'],
        storageState: authFile,
      },
      dependencies: ['form-creation'],
    },
    {
      name: 'turnstile',
      testMatch: /anonymous_turnstile\.spec\.ts$/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: authFile },
    },
    {
      name: 'form-submission',
      testMatch: /user_form_submission\.spec\.ts$/,
      dependencies: ['form-management'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: authFile,
      },
    },
  ],
});
