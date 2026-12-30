import type { Logger } from 'pino';
import { FormEngineSweeper } from '../../../src/core/jobs/formEngineSweeper';
import { sweepEngineWrites } from '../../../src/core/services/engineSweep';

jest.mock('../../../src/core/services/engineSweep', () => ({ sweepEngineWrites: jest.fn() }));

const sweep = jest.mocked(sweepEngineWrites);
const log = { info: jest.fn(), error: jest.fn() };
const LONGEST_WAIT_MS = 1200;
let sweeper: FormEngineSweeper;

const start = (intervalMs: number) => {
  const settings = { intervalMs, graceMs: 900_000, batch: 50 };
  sweeper = new FormEngineSweeper(settings, log as unknown as Logger);
  sweeper.start();
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
});
afterEach(async () => {
  await sweeper.stop();
  jest.useRealTimers();
});

it('sweeps once per interval, also after a sweep that failed', async () => {
  const failure = new Error('database down');
  sweep.mockRejectedValueOnce(failure);
  start(1000);

  await jest.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
  expect(sweep).toHaveBeenCalledTimes(1);
  expect(log.error).toHaveBeenCalledWith({ err: failure }, 'Form engine sweep failed');

  await jest.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
  expect(sweep).toHaveBeenCalledTimes(2);
});

it('never sweeps with an interval of 0', async () => {
  start(0);

  await jest.advanceTimersByTimeAsync(86_400_000);

  expect(sweep).not.toHaveBeenCalled();
  expect(log.info).toHaveBeenCalledWith('Form engine sweep is paused');
});

it('ends the sweep in progress when stopped, and starts no other', async () => {
  sweep.mockImplementation(
    (_settings, _log, stopping) =>
      new Promise((resolve) => stopping.addEventListener('abort', () => resolve())),
  );
  start(1000);
  await jest.advanceTimersByTimeAsync(LONGEST_WAIT_MS);

  await sweeper.stop();
  await jest.advanceTimersByTimeAsync(10 * LONGEST_WAIT_MS);

  expect(sweep).toHaveBeenCalledTimes(1);
});
