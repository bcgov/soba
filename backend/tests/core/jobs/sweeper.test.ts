import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from 'pino';

const mockSweepJobs = jest.fn();
const mockSweepJobResults = jest.fn();
jest.mock('../../../src/core/db/repos/jobRepo', () => ({
  sweepJobs: (...args: unknown[]) => mockSweepJobs(...args),
  sweepJobResults: (...args: unknown[]) => mockSweepJobResults(...args),
}));
const mockTemp = jest.fn();
jest.mock('../../../src/core/integrations/plugins/PluginRegistry', () => ({
  ...jest.requireActual('../../../src/core/integrations/plugins/PluginRegistry'),
  getTempStorageAdapter: () => mockTemp(),
}));

import { JobSweeper } from '../../../src/core/jobs/sweeper';
import type { JobSettings } from '../../../src/core/config/env';
import { createDiskTempStorageAdapter } from '../../../src/core/integrations/temp-storage/diskTempStorage';

const HOUR_MS = 60 * 60 * 1000;

describe('JobSweeper upload sweep', () => {
  let dir: string;
  let log: { info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let sweeper: JobSweeper;

  const stage = (name: string, ageMs: number): void => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'x');
    const when = new Date(Date.now() - ageMs);
    fs.utimesSync(file, when, when);
  };
  const sweepOnce = (): Promise<void> => (sweeper as unknown as { sweep(): Promise<void> }).sweep();

  beforeEach(() => {
    jest.clearAllMocks();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-sweeper-'));
    mockTemp.mockReturnValue(createDiskTempStorageAdapter(dir));
    mockSweepJobs.mockResolvedValue({ requeued: 0, deleted: 0 });
    mockSweepJobResults.mockResolvedValue([]);
    log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    sweeper = new JobSweeper(
      { sweepIntervalMs: 60_000, resultSweepBatch: 10 } as JobSettings,
      log as unknown as Logger,
    );
  });

  afterEach(async () => {
    await sweeper.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('removes uploads older than an hour, logging each by its temp name only', async () => {
    stage('upload-old', 2 * HOUR_MS);
    stage('upload-new', 60_000);
    stage('export-old', 2 * HOUR_MS);

    await sweepOnce();

    expect(fs.readdirSync(dir).sort()).toEqual(['export-old', 'upload-new']);
    expect(log.info).toHaveBeenCalledWith({ file: 'upload-old' }, 'Leftover upload removed');
  });

  it('still sweeps uploads when the job sweep fails', async () => {
    mockSweepJobs.mockRejectedValue(new Error('db down'));
    stage('upload-old', 2 * HOUR_MS);

    await sweepOnce();

    expect(log.error).toHaveBeenCalledWith(expect.anything(), 'Job sweep failed');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('logs each upload it could not remove at warn, by name and error code only', async () => {
    mockTemp.mockReturnValue({
      sweep: jest.fn().mockResolvedValue({
        removed: ['upload-a'],
        failed: [{ name: 'upload-b', code: 'EACCES' }],
      }),
    });

    await sweepOnce();

    expect(log.info).toHaveBeenCalledWith({ file: 'upload-a' }, 'Leftover upload removed');
    expect(log.warn).toHaveBeenCalledWith(
      { file: 'upload-b', code: 'EACCES' },
      'Leftover upload not removed',
    );
  });

  it('logs a temp storage failure at warn and sweeps again next time', async () => {
    const failure = new Error('EACCES');
    mockTemp.mockReturnValue({ sweep: jest.fn().mockRejectedValue(failure) });
    const schedule = jest.spyOn(
      sweeper as unknown as { schedule(): void },
      'schedule',
    ) as unknown as jest.SpyInstance;
    schedule.mockImplementation(() => undefined);

    await sweepOnce();

    expect(log.warn).toHaveBeenCalledWith({ err: failure }, 'Leftover uploads not swept');
    expect(schedule).toHaveBeenCalledTimes(1);
  });
});
