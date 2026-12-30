import { db } from '../../../src/core/db/client';
import { log } from '../../../src/core/logging';
import {
  startTurnstileCleanup,
  stopTurnstileCleanup,
} from '../../../src/features/turnstile/cleanup';

jest.mock('../../../src/core/db/client', () => ({ db: { execute: jest.fn() } }));

afterEach(() => {
  stopTurnstileCleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('runs one sweep every ten minutes, survives a failure and stops on shutdown', async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(log, 'warn').mockImplementation(() => {});
  const execute = jest.mocked(db.execute);
  execute
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ rows: [], rowCount: 0, fields: [], command: 'DELETE', oid: 0 });
  startTurnstileCleanup();
  startTurnstileCleanup();
  await jest.advanceTimersByTimeAsync(600_000);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(600_000);
  stopTurnstileCleanup();
  await jest.advanceTimersByTimeAsync(600_000);
  expect(execute).toHaveBeenCalledTimes(2);
});
