import v8 from 'node:v8';
import type { Logger } from 'pino';

const INTERVAL_MS = 60_000;

const toMb = (bytes: number): number => Math.round(bytes / 1024 / 1024);

const readMemoryMb = () => {
  const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
  return {
    rss: toMb(rss),
    // The process's highest rss so far, which catches a spike between two lines.
    rssPeak: toMb(process.resourceUsage().maxRSS * 1024),
    heapUsed: toMb(heapUsed),
    heapTotal: toMb(heapTotal),
    heapLimit: toMb(v8.getHeapStatistics().heap_size_limit),
    external: toMb(external),
    arrayBuffers: toMb(arrayBuffers),
  };
};

/**
 * Log this process's memory in MB now and once a minute; returns the function that stops it. At
 * info whatever `LOG_LEVEL` is: a pod killed for memory logs nothing itself, so these lines are the
 * record. Call outside any request: the timer keeps the context it starts in.
 */
export const startMemoryLog = (log: Logger): (() => void) => {
  const memoryLog = log.child({ component: 'memory' }, { level: 'info' });
  const write = (): void => memoryLog.info(readMemoryMb(), 'Memory');
  write();
  const timer = setInterval(write, INTERVAL_MS).unref();
  return () => clearInterval(timer);
};
