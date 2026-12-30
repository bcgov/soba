import { startJobs, stopJobs } from '../../../src/core/jobs';
import { sweepEngineWrites } from '../../../src/core/services/engineSweep';

jest.mock('../../../src/core/services/engineSweep', () => ({ sweepEngineWrites: jest.fn() }));
// The other two loops poll the database.
function mockLoop() {
  return { start: jest.fn(), stop: jest.fn() };
}
jest.mock('../../../src/core/jobs/runner', () => ({ JobRunner: jest.fn(mockLoop) }));
jest.mock('../../../src/core/jobs/sweeper', () => ({ JobSweeper: jest.fn(mockLoop) }));

const sweep = jest.mocked(sweepEngineWrites);
const LONGEST_WAIT_MS = 1200;
const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    FORM_ENGINE_SWEEP_INTERVAL_MS: '1000',
    STORAGE_PROFILES: 'default',
    STORAGE_PROFILE_DEFAULT_BACKEND: 'storage-memory',
    JOB_RESULTS_STORAGE_PROFILE: 'default',
  };
  jest.useFakeTimers();
});
afterEach(() => {
  process.env = originalEnv;
  jest.useRealTimers();
});

it('sweeps the form engine from startJobs until stopJobs', async () => {
  startJobs();
  await jest.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
  expect(sweep).toHaveBeenCalledTimes(1);
  expect(sweep.mock.calls[0][0]).toMatchObject({ intervalMs: 1000 });

  await stopJobs();
  await jest.advanceTimersByTimeAsync(10 * LONGEST_WAIT_MS);
  expect(sweep).toHaveBeenCalledTimes(1);
});
