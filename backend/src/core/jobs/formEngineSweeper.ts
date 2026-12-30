import type { Logger } from 'pino';
import type { FormEngineSweepSettings } from '../config/env';
import { sweepEngineWrites } from '../services/engineSweep';
import { jitteredMs } from './timing';

/** Periodically deletes the form engine documents that failed writes left (`sweepEngineWrites`). */
export class FormEngineSweeper {
  private timer?: NodeJS.Timeout;
  private sweeping: Promise<void> = Promise.resolve();
  private readonly stopping = new AbortController();

  constructor(
    private readonly settings: FormEngineSweepSettings,
    private readonly log: Logger,
  ) {}

  /** Call outside any request: the sweep timers keep the context they start in. */
  start(): void {
    if (this.settings.intervalMs === 0) {
      this.log.info('Form engine sweep is paused');
      return;
    }
    this.schedule();
  }

  /** Abandons the engine call in progress; its intent is swept again later. */
  async stop(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.timer);
    await this.sweeping;
  }

  private schedule(): void {
    this.timer = setTimeout(() => {
      this.sweeping = this.sweep();
    }, jitteredMs(this.settings.intervalMs));
  }

  private async sweep(): Promise<void> {
    const { signal } = this.stopping;
    try {
      await sweepEngineWrites(this.settings, this.log, signal);
    } catch (err) {
      this.log.error({ err }, 'Form engine sweep failed');
    }
    if (!signal.aborted) this.schedule();
  }
}
