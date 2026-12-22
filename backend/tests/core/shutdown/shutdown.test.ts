import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';

const FATAL = 60;
// Longer than a test may take, so a test that ends proves the wait was skipped.
const NEVER_MS = 60_000;

/** The status of a request, on a connection of its own unless `agent` keeps one. */
const status = (url: string, agent: http.Agent | false = false) =>
  new Promise<number | undefined>((resolve, reject) => {
    http
      .get(url, { agent }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });

// Refused once the server has closed, or reset when it closes as the connection arrives.
const NOT_SERVED = /ECONNREFUSED|ECONNRESET/;

interface Line {
  msg: string;
  level: number;
  port?: number;
  integrationPort?: number;
  signal?: string;
  event?: string;
  err?: { message: string; stack: string };
}

// Signals, unhandled errors and exit codes belong to a process, so each case runs in its own.
describe('handleProcessEnd', () => {
  let child: ChildProcess;
  let lines: Line[];
  let exit: Promise<number | null>;
  let urls: { main: string; integration: string };

  const messages = () => lines.map((line) => line.msg);
  const until = async (msg: string): Promise<Line> => {
    for (;;) {
      const line = lines.find((each) => each.msg === msg);
      if (line) return line;
      if (child.exitCode !== null) throw new Error(`exited before '${msg}': ${messages()}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const start = async (options: { delayMs?: number; timeoutMs?: number; poolError?: string }) => {
    const settings = { delayMs: NEVER_MS, timeoutMs: NEVER_MS, ...options };
    child = spawn(
      process.execPath,
      ['--import', 'tsx', path.join(__dirname, 'shutdownProcess.ts'), JSON.stringify(settings)],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    );
    lines = [];
    readline.createInterface({ input: child.stdout! }).on('line', (line) => {
      lines.push(JSON.parse(line));
    });
    exit = once(child, 'close').then(([code]) => code as number | null);
    const { port, integrationPort } = await until('ready');
    urls = {
      main: `http://127.0.0.1:${port}`,
      integration: `http://127.0.0.1:${integrationPort}`,
    };
  };
  const steps = () => messages().slice(messages().indexOf('Shutting down'));

  afterEach(() => child.kill('SIGKILL'));

  it('serves for the delay on SIGTERM, then drains and exits 0', async () => {
    await start({ delayMs: 1000 });
    child.kill('SIGTERM');
    expect((await until('Shutting down')).signal).toBe('SIGTERM');
    await until('jobs stopped');
    await expect(status(urls.main)).resolves.toBe(200);
    await expect(status(urls.integration)).resolves.toBe(200);
    expect(messages()).not.toContain('main server closed');

    await expect(exit).resolves.toBe(0);
    expect(steps().slice(0, 3)).toEqual(['Shutting down', 'memory log stopped', 'jobs stopped']);
    expect(steps().slice(3, 5).sort()).toEqual(['integration server closed', 'main server closed']);
    expect(steps().slice(5)).toEqual(['pool ended']);
  });

  it('drains and exits 0 on SIGINT, with no delay', async () => {
    await start({});
    child.kill('SIGINT');
    await expect(exit).resolves.toBe(0);
    expect((await until('Shutting down')).signal).toBe('SIGINT');
    expect(messages()).toContain('pool ended');
  });

  it.each([
    ['/throw', 'uncaughtException', 'a bug in a callback'],
    ['/reject', 'unhandledRejection', 'a bug in a promise'],
  ])(
    'after %s, logs %s, finishes the requests in progress and exits 1',
    async (route, event, bug) => {
      await start({});
      const slow = status(`${urls.main}/slow`);
      await until('slow request started');
      await status(urls.main + route);
      await until('Shutting down');
      await expect(status(urls.main)).rejects.toThrow(NOT_SERVED);
      child.stdin!.write('finish');
      await expect(slow).resolves.toBe(200);

      await expect(exit).resolves.toBe(1);
      const fatal = lines.filter((line) => line.level === FATAL);
      expect(fatal).toEqual([expect.objectContaining({ event })]);
      expect(fatal[0].err?.message).toContain(bug.split(' ').at(-1));
      expect(fatal[0].err?.stack).toContain('shutdownProcess.ts');
      expect(messages()).toEqual(expect.arrayContaining(['jobs stopped', 'pool ended']));
    },
  );

  // A proxy keeps its connections open and busy.
  it('drains while a connection left open keeps sending requests', async () => {
    await start({ timeoutMs: 3000 });
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const slow = status(`${urls.main}/slow`, agent);
    await until('slow request started');
    const busy = (async () => {
      while ((await status(urls.main, agent)) === 200);
    })();
    await status(`${urls.main}/throw`);
    await until('Shutting down');
    child.stdin!.write('finish');
    await expect(slow).resolves.toBe(200);
    await expect(busy).rejects.toThrow(NOT_SERVED);
    await expect(exit).resolves.toBe(1);
    expect(messages()).toContain('pool ended');
  });

  // Node keeps a finished request's connection open for its keep-alive timeout, 5 seconds.
  it('closes a connection kept open once the request on it ends', async () => {
    await start({ timeoutMs: 2000 });
    const slow = status(`${urls.main}/slow`, new http.Agent({ keepAlive: true }));
    await until('slow request started');
    child.kill('SIGINT');
    await until('Shutting down');
    child.stdin!.write('finish');
    await expect(slow).resolves.toBe(200);
    await expect(exit).resolves.toBe(0);
    expect(messages()).toContain('pool ended');
  });

  it('exits 1 at the timeout when a request never ends', async () => {
    await start({ timeoutMs: 300 });
    status(`${urls.main}/crash`).catch(() => undefined);
    await expect(exit).resolves.toBe(1);
    expect(messages()).toContain('Shutdown timed out');
    expect(messages()).not.toContain('pool ended');
  });

  it('exits 1 at once on a second signal', async () => {
    await start({});
    child.kill('SIGTERM');
    await until('Shutting down');
    child.kill('SIGINT');
    await expect(exit).resolves.toBe(1);
    expect(messages()).not.toContain('pool ended');
  });

  it('logs an error during shutdown and exits 1 at once', async () => {
    await start({});
    child.kill('SIGTERM');
    await until('Shutting down');
    await status(`${urls.main}/reject`).catch(() => undefined);
    await expect(exit).resolves.toBe(1);
    expect(lines.filter((line) => line.level === FATAL)).toHaveLength(1);
    expect(messages()).not.toContain('pool ended');
  });

  it('exits 1 when a step of the shutdown fails', async () => {
    await start({ poolError: 'pool stuck' });
    child.kill('SIGINT');
    await expect(exit).resolves.toBe(1);
    expect((await until('Shutdown failed')).err?.message).toBe('pool stuck');
  });
});
