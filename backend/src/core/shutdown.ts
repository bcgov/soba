import type { Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { ShutdownSettings } from './config/env';

interface ShutdownParts {
  servers: Server[];
  stopJobs: () => Promise<void>;
  stopMemoryLog: () => void;
  pool: { end: () => Promise<void> };
  settings: ShutdownSettings;
  log: Logger;
}

const IDLE_SWEEP_MS = 100;

/**
 * Take no new connections, and close each open one once its requests are answered. `close` alone ends
 * only the connections idle at that moment, and a connection kept open is idle only between requests.
 */
const closeServer = (server: Server) =>
  new Promise<void>((resolve) => {
    server.prependListener('request', (_req, res) => res.setHeader('Connection', 'close'));
    const sweep = setInterval(() => server.closeIdleConnections(), IDLE_SWEEP_MS);
    server.close(() => {
      clearInterval(sweep);
      resolve();
    });
  });

/**
 * Handle the signals and errors that end this process. Node is PID 1 in the pod, so SIGTERM is
 * ignored unless handled, and by default an error nothing handled exits without draining.
 *
 * On SIGTERM, keep serving for the shutdown delay while routing moves off the pod, and drain jobs
 * alongside; then stop serving, close the pool and exit 0. SIGINT skips the delay. An unhandled error
 * stops serving at once, lets requests and jobs in progress finish, and exits 1. A second signal or
 * error, or the shutdown timeout, exits 1 at once.
 */
export function handleProcessEnd(parts: ShutdownParts): void {
  const { servers, stopJobs, stopMemoryLog, pool, settings, log } = parts;
  const stopServing = () => Promise.all(servers.map(closeServer));
  let shuttingDown = false;

  const shutdown = (reason: object, drain: () => Promise<unknown>, exitCode: number): void => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    log.info(reason, 'Shutting down');
    stopMemoryLog();
    setTimeout(() => {
      log.error({ timeoutMs: settings.timeoutMs }, 'Shutdown timed out');
      process.exit(1);
    }, settings.timeoutMs).unref();
    drain()
      .then(() => pool.end())
      .then(() => process.exit(exitCode))
      .catch((err: unknown) => {
        log.error({ err }, 'Shutdown failed');
        process.exit(1);
      });
  };

  const onSignal = (signal: NodeJS.Signals): void => {
    const serveMs = signal === 'SIGTERM' ? settings.delayMs : 0;
    shutdown({ signal }, () => Promise.all([stopJobs(), delay(serveMs)]).then(stopServing), 0);
  };
  const onError = (event: 'uncaughtException' | 'unhandledRejection') => (err: unknown) => {
    log.fatal({ err, event }, 'Unhandled error; the process will exit');
    shutdown({ event }, () => Promise.all([stopJobs(), stopServing()]), 1);
  };

  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
  process.on('uncaughtException', onError('uncaughtException'));
  process.on('unhandledRejection', onError('unhandledRejection'));
}
