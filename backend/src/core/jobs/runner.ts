import { AsyncLocalStorage } from 'node:async_hooks';
import rTracer from 'cls-rtracer';
import type { Logger } from 'pino';
import type { JobPoolCode, JobSettings } from '../config/env';
import { isPgDataError } from '../db/pgError';
import {
  claimJobs,
  finishJob,
  heartbeatJob,
  releaseJob,
  STOPPED_BEFORE_CHILDREN,
  succeedJobQueuingChildren,
  writeJobProgress,
  type ChildJob,
  type ClaimedJob,
  type JobProgress,
} from '../db/repos/jobRepo';
import { JobCancelledError } from './errors';
import { jobFacts } from './facts';
import { checkJobFeatures } from './features';
import type { JobRegistry } from './registry';
import { createProgressReporter, resolveResultOptions, storeJobResult } from './results';
import { OUTCOME_WRITE_RETRIES, OUTCOME_WRITE_RETRY_MS } from './settings';
import {
  decideOutcome,
  errorText,
  handlerEnding,
  type HandlerEnding,
  type JobOutcome,
  type JobStopReason,
} from './settlement';
import { jitteredMs, withRetries } from './timing';

interface RunningJob {
  job: ClaimedJob;
  controller: AbortController;
  stopReason?: JobStopReason;
  /** How the handler asked to end when it threw: no further attempts, or a deferral. */
  ending: HandlerEnding;
  /** Children the handler asked to queue with its success. */
  onSuccess: ChildJob[];
  /** The handler has returned; only the outcome write is left. */
  returned: boolean;
  stopHeartbeat: () => void;
  /** Stops the heartbeat when an aborted handler has not returned within the grace. */
  abandonTimer?: NodeJS.Timeout;
  done: Promise<void>;
}

interface PoolState {
  pool: JobPoolCode;
  types: string[];
  running: Map<string, RunningJob>;
  timer?: NodeJS.Timeout;
  claiming: Promise<void>;
  /** Set while a claim is in flight; a nudge then claims again straight after. */
  inFlight: boolean;
  nudged: boolean;
}

/** True when `promise` settles within `ms`. */
const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const writeOutcome = (
  job: ClaimedJob,
  outcome: JobOutcome,
  progress: JobProgress | undefined,
): Promise<boolean> => {
  if (outcome.kind === 'release') return releaseJob(job.id, job.claimToken);
  if (outcome.kind === 'defer') return releaseJob(job.id, job.claimToken, outcome);
  return finishJob(job.id, job.claimToken, outcome, progress);
};

// Begins the error a job ends dead with when the database refuses its children.
const CHILDREN_NOT_QUEUED = 'Could not queue the jobs that follow it';

/**
 * Write the outcome, queuing the children asked for on success in the same transaction, and log
 * the children queued. The outcome recorded: cancelled for a success with children to queue whose
 * stop was asked for first, and dead when the database refuses the transaction, which another try
 * would not change; null when the job was no longer held.
 */
const recordOutcome = async (
  job: ClaimedJob,
  outcome: JobOutcome,
  progress: JobProgress | undefined,
  onSuccess: readonly ChildJob[],
  log: Logger,
): Promise<JobOutcome | null> => {
  if (outcome.kind !== 'succeeded' || onSuccess.length === 0) {
    return (await writeOutcome(job, outcome, progress)) ? outcome : null;
  }
  let queued: Awaited<ReturnType<typeof succeedJobQueuingChildren>>;
  try {
    queued = await succeedJobQueuingChildren(job, onSuccess, progress);
  } catch (err) {
    // Any data or constraint error in the transaction; its own update writes only clamped values.
    if (!isPgDataError(err)) throw err;
    const dead: JobOutcome = { kind: 'dead', error: `${CHILDREN_NOT_QUEUED}: ${errorText(err)}` };
    return (await finishJob(job.id, job.claimToken, dead, progress)) ? dead : null;
  }
  if (queued?.ended === 'cancelled') return { kind: 'cancelled', error: STOPPED_BEFORE_CHILDREN };
  if (!queued) return null;
  log.info(
    {
      // A null job id: a job with that dedupe key was queued already.
      children: onSuccess.map((child, index) => ({
        type: child.type,
        jobId: queued.jobIds[index],
      })),
    },
    'Job queued the jobs that follow it',
  );
  return outcome;
};

const OUTCOME_MESSAGES: Record<JobOutcome['kind'], string> = {
  succeeded: 'Job succeeded',
  retry: 'Job failed; retry scheduled',
  dead: 'Job dead',
  cancelled: 'Job cancelled',
  release: 'Job released for another pod',
  defer: 'Job deferred',
};

const EXPECTED_OUTCOMES: ReadonlySet<JobOutcome['kind']> = new Set([
  'succeeded',
  'release',
  'defer',
]);

/**
 * Runs queued jobs for the pools this pod is configured for. Each pool polls on its own interval and
 * runs up to its concurrency at once; a held job's lease is extended every third of the lease.
 */
export class JobRunner {
  private readonly pools = new Map<JobPoolCode, PoolState>();
  private stopping = false;
  /** Runs a callback in the context `start` was called in, so timers set during a request do not
   *  carry its request id into later polls. */
  private outsideRequests: <R>(fn: () => R) => R = (fn) => fn();

  constructor(
    private readonly registry: JobRegistry,
    private readonly settings: JobSettings,
    private readonly log: Logger,
  ) {}

  start(): void {
    this.outsideRequests = AsyncLocalStorage.snapshot();
    for (const pool of this.settings.pools) {
      const types = this.registry.typesIn(pool);
      if (types.length === 0) continue;
      const state: PoolState = {
        pool,
        types,
        running: new Map(),
        claiming: Promise.resolve(),
        inFlight: false,
        nudged: false,
      };
      this.pools.set(pool, state);
      this.schedule(state, jitteredMs(this.settings.pollMs[pool]));
    }
    this.log.info({ pools: [...this.pools.keys()] }, 'Job runner started');
  }

  /** Claim now rather than at the next poll. Does nothing when this pod does not run the pool. */
  nudge(pool: JobPoolCode): void {
    const state = this.pools.get(pool);
    if (!state || this.stopping) return;
    if (state.inFlight) {
      state.nudged = true;
      return;
    }
    this.schedule(state, 0);
  }

  /** `nudge` the pool that runs jobs of `type`; nothing for a type this process does not know. */
  nudgeType(type: string): void {
    const definition = this.registry.get(type);
    if (definition) this.nudge(definition.pool);
  }

  /**
   * Stop claiming and wait up to the drain deadline for running jobs. Jobs still running then are
   * aborted; once its handler returns, each is released, or waits as asked when it deferred. Jobs
   * whose handler has returned get the outcome write's retries. A handler that does not return
   * within the grace keeps its job until the lease expires and the sweeper takes it.
   */
  async stop(): Promise<void> {
    this.stopping = true;
    const states = [...this.pools.values()];
    for (const state of states) clearTimeout(state.timer);
    await Promise.all(states.map((state) => state.claiming));
    const running = () => states.flatMap((state) => [...state.running.values()]);
    const done = (entries: RunningJob[]) => Promise.all(entries.map((entry) => entry.done));
    if (running().length === 0) return;
    this.log.info({ running: running().length }, 'Job runner draining');
    if (await settlesWithin(done(running()), this.settings.drainMs)) return;
    for (const entry of running()) this.abort(entry, 'drain');
    if (await settlesWithin(done(running()), this.settings.abortGraceMs)) return;
    const writing = running().filter((entry) => entry.returned);
    await settlesWithin(done(writing), OUTCOME_WRITE_RETRIES * OUTCOME_WRITE_RETRY_MS);
    if (running().length === 0) return;
    this.log.warn(
      { running: running().map((entry) => entry.job.id) },
      'Job runner stopped with handlers still running; their leases will expire',
    );
  }

  private schedule(state: PoolState, delayMs: number): void {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      this.outsideRequests(() => {
        state.claiming = this.claim(state);
      });
    }, delayMs);
  }

  private async claim(state: PoolState): Promise<void> {
    if (this.stopping) return;
    state.inFlight = true;
    state.nudged = false;
    const free = this.settings.concurrency[state.pool] - state.running.size;
    try {
      if (free > 0) {
        const claimed = await claimJobs(state.types, free, this.settings.leaseMs[state.pool]);
        for (const job of claimed) this.run(state, job);
      }
    } catch (err) {
      this.log.error({ err, pool: state.pool }, 'Job claim failed');
    } finally {
      state.inFlight = false;
    }
    if (this.stopping) return;
    this.schedule(state, state.nudged ? 0 : jitteredMs(this.settings.pollMs[state.pool]));
  }

  private run(state: PoolState, job: ClaimedJob): void {
    const entry: RunningJob = {
      job,
      controller: new AbortController(),
      ending: {},
      onSuccess: [],
      returned: false,
      stopHeartbeat: () => undefined,
      done: Promise.resolve(),
    };
    state.running.set(job.id, entry);
    entry.done = rTracer
      .runWithId(() => this.execute(state, entry), job.id)
      .catch((err: unknown) => {
        this.log.error({ err, jobId: job.id }, 'Job outcome not recorded; its lease will expire');
      })
      .finally(() => {
        state.running.delete(job.id);
        this.nudge(state.pool);
      });
  }

  private async execute(state: PoolState, entry: RunningJob): Promise<void> {
    const { job } = entry;
    const log = this.log.child({ jobId: job.id, jobType: job.type, attempt: job.attempts });
    entry.stopHeartbeat = this.startHeartbeat(state, entry, log);
    const progress = createProgressReporter(
      (value) => writeJobProgress(job.id, job.claimToken, value),
      this.settings.progressIntervalMs,
      log,
    );
    try {
      log.info('Job started');
      const error = await this.runHandler(state, entry, log, progress.report);
      entry.returned = true;
      clearTimeout(entry.abandonTimer);
      const outcome = decideOutcome(error, entry.stopReason, job, this.settings, entry.ending);
      if (!outcome) {
        log.warn({ reason: entry.stopReason, error }, 'Job stopped before finishing');
        return;
      }
      // The heartbeat keeps the lease while the outcome is written.
      const recorded = await withRetries(
        () => recordOutcome(job, outcome, progress.latest(), entry.onSuccess, log),
        OUTCOME_WRITE_RETRIES,
        OUTCOME_WRITE_RETRY_MS,
      );
      if (recorded) {
        const expected = EXPECTED_OUTCOMES.has(recorded.kind);
        log[expected ? 'info' : 'warn']({ outcome: recorded }, OUTCOME_MESSAGES[recorded.kind]);
      } else {
        log.warn({ outcome: outcome.kind }, 'Job was no longer held; outcome not recorded');
      }
    } finally {
      clearTimeout(entry.abandonTimer);
      entry.stopHeartbeat();
    }
  }

  /**
   * Checks the features the job requires, then runs its handler, both under its timeout. Resolves to
   * the error text when either failed.
   */
  private async runHandler(
    state: PoolState,
    entry: RunningJob,
    log: Logger,
    reportProgress: (done: number, total?: number | null) => void,
  ): Promise<string | undefined> {
    const { job, controller } = entry;
    let timeoutMs = this.settings.timeoutMs[state.pool];
    let timer: NodeJS.Timeout | undefined;
    try {
      const definition = this.registry.require(job.type);
      timeoutMs = definition.timeoutMs ?? timeoutMs;
      timer = setTimeout(() => this.abort(entry, 'timeout'), timeoutMs);
      const facts = jobFacts(job);
      const checkFeatures = () => checkJobFeatures(definition.requiredFeatures, facts);
      await checkFeatures();
      await definition.run({
        job: facts,
        signal: controller.signal,
        log,
        reportProgress,
        checkFeatures,
        resultMaxBytes: this.settings.resultMaxBytes,
        storeResult: async (staged, meta, options) => {
          await checkFeatures();
          return storeJobResult(
            job,
            staged,
            meta,
            this.settings,
            controller.signal,
            resolveResultOptions(definition, job, this.settings, options),
          );
        },
        queueOnSuccess: (children) => {
          entry.onSuccess.push(...children);
        },
      });
      return undefined;
    } catch (err) {
      entry.ending = handlerEnding(err);
      if (err instanceof JobCancelledError && !entry.stopReason) entry.stopReason = 'cancel';
      return entry.stopReason === 'timeout' ? `Timed out after ${timeoutMs} ms` : errorText(err);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Extends the lease until stopped; aborts the handler on a cancel request or a lost lease. */
  private startHeartbeat(state: PoolState, entry: RunningJob, log: Logger): () => void {
    const leaseMs = this.settings.leaseMs[state.pool];
    const intervalMs = Math.floor(leaseMs / 3);
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    const beat = async (): Promise<void> => {
      let held = true;
      try {
        const status = await heartbeatJob(entry.job.id, entry.job.claimToken, leaseMs);
        held = status.held;
        if (!status.held) this.abort(entry, 'lease_lost');
        else if (status.cancelRequested) this.abort(entry, 'cancel');
      } catch (err) {
        log.warn({ err }, 'Job heartbeat failed');
      }
      if (held && !stopped) timer = setTimeout(() => void beat(), intervalMs);
    };
    timer = setTimeout(() => void beat(), intervalMs);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  /**
   * Abort the handler once, for the first reason. Unless the lease is already lost, the heartbeat
   * stops after the grace if the handler has not returned, so its lease expires.
   */
  private abort(entry: RunningJob, reason: JobStopReason): void {
    if (entry.stopReason) return;
    entry.stopReason = reason;
    entry.controller.abort(reason);
    if (reason === 'lease_lost') return;
    entry.abandonTimer = setTimeout(() => entry.stopHeartbeat(), this.settings.abortGraceMs);
  }
}
