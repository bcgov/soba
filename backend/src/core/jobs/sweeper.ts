import type { Logger } from 'pino';
import type { JobSettings } from '../config/env';
import { sweepJobResults, sweepJobs } from '../db/repos/jobRepo';
import { mapInOrder } from '../inOrder';
import { getTempStorageAdapter } from '../integrations/plugins/PluginRegistry';
import { UPLOAD_TEMP_PREFIX } from '../middleware/parseUpload';
import { fileStore } from '../services/fileStore';
import { jitteredMs } from './timing';

// A staged upload is written as its body arrives and removed once stored, far sooner than this; an
// older one was left by a process that stopped or failed to remove it, here or, with a shared
// mount, on another pod.
const LEFTOVER_UPLOAD_AGE_MS = 60 * 60 * 1000;

/**
 * Periodically requeues jobs whose worker died and deletes finished jobs past retention
 * (`sweepJobs`), removes the result files no longer kept (`sweepJobResults`), and removes uploads
 * a stopped process left in temp storage.
 */
export class JobSweeper {
  private timer?: NodeJS.Timeout;
  private sweeping: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly settings: JobSettings,
    private readonly log: Logger,
  ) {}

  /** Call outside any request: the sweep timers keep the context they start in. */
  start(): void {
    this.schedule();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.sweeping;
  }

  private schedule(): void {
    this.timer = setTimeout(() => {
      this.sweeping = this.sweep();
    }, jitteredMs(this.settings.sweepIntervalMs));
  }

  private async sweep(): Promise<void> {
    try {
      const result = await sweepJobs(this.settings);
      if (Object.values(result).some((count) => count > 0)) this.log.info(result, 'Job sweep');
      await this.sweepResults();
    } catch (err) {
      this.log.error({ err }, 'Job sweep failed');
    }
    await this.sweepUploads();
    if (!this.stopped) this.schedule();
  }

  private async sweepUploads(): Promise<void> {
    if (this.stopped) return;
    try {
      const { removed, failed } = await getTempStorageAdapter().sweep(
        UPLOAD_TEMP_PREFIX,
        LEFTOVER_UPLOAD_AGE_MS,
      );
      removed.forEach((file) => this.log.info({ file }, 'Leftover upload removed'));
      failed.forEach(({ name, code }) =>
        this.log.warn({ file: name, code }, 'Leftover upload not removed'),
      );
    } catch (err) {
      this.log.warn({ err }, 'Leftover uploads not swept');
    }
  }

  /**
   * Rows go first, then their bytes one at a time. Not started once shutdown begins; a batch whose
   * rows are gone has its bytes deleted, as nothing would find them later.
   */
  private async sweepResults(): Promise<void> {
    if (this.stopped) return;
    const removed = await sweepJobResults(this.settings.resultSweepBatch);
    if (removed.length === 0) return;
    await mapInOrder(removed, (file) => fileStore.deleteBytes(file));
    this.log.info({ results: removed.length }, 'Job results removed');
  }
}
