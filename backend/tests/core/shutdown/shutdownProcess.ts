// A process that ends the way the backend does, run by shutdown.test.ts. It logs each step to stdout.
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { handleProcessEnd } from '../../../src/core/shutdown';

const { poolError, ...settings } = JSON.parse(process.argv[2]) as {
  delayMs: number;
  timeoutMs: number;
  poolError?: string;
};
// Synchronous, so the lines come out in the order of the steps.
const log = pino(pino.destination({ sync: true }));
const step = (name: string) => Promise.resolve(log.info(name));

const main = http.createServer(async (req, res) => {
  // Ends when the test writes to stdin.
  if (req.url === '/slow') {
    log.info('slow request started');
    await once(process.stdin, 'data');
  }
  // Thrown before a response is sent, so this request never ends.
  if (req.url === '/crash') throw new Error('a bug in a request');
  res.end('ok');
  if (req.url === '/throw') setImmediate(() => JSON.parse('a bug in a callback'));
  if (req.url === '/reject') void Promise.reject(new Error('a bug in a promise'));
});
const integration = http.createServer((_req, res) => res.end('ok'));

const listen = async (server: http.Server, name: string): Promise<number> => {
  server.on('close', () => log.info(`${name} server closed`));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
};

void (async () => {
  const port = await listen(main, 'main');
  const integrationPort = await listen(integration, 'integration');
  handleProcessEnd({
    servers: [main, integration],
    stopJobs: () => step('jobs stopped'),
    stopMemoryLog: () => log.info('memory log stopped'),
    pool: {
      end: () => (poolError ? Promise.reject(new Error(poolError)) : step('pool ended')),
    },
    settings,
    log,
  });
  log.info({ port, integrationPort }, 'ready');
})();
