import { Writable } from 'node:stream';
import v8 from 'node:v8';
import pino from 'pino';
import { startMemoryLog } from '../../../src/core/logging/memoryLog';

const MINUTE_MS = 60_000;
const MB = 1024 * 1024;

describe('startMemoryLog', () => {
  let lines: Array<Record<string, unknown>>;
  let stop: () => void;

  const start = (level: string): void => {
    const sink = new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        lines.push(JSON.parse(chunk.toString()));
        done();
      },
    });
    stop = startMemoryLog(pino({ level, base: null, timestamp: false }, sink));
  };

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    lines = [];
  });

  afterEach(() => {
    stop();
    jest.useRealTimers();
  });

  it('logs the memory fields in MB at once, and nothing else', () => {
    start('info');

    expect(lines).toHaveLength(1);
    const { level, component, msg, ...fields } = lines[0];
    expect({ level, component, msg }).toEqual({ level: 30, component: 'memory', msg: 'Memory' });
    expect(Object.keys(fields).sort()).toEqual([
      'arrayBuffers',
      'external',
      'heapLimit',
      'heapTotal',
      'heapUsed',
      'rss',
      'rssPeak',
    ]);
    const rssMb = process.memoryUsage().rss / MB;
    expect(fields.rss).toBeGreaterThan(rssMb / 2);
    expect(fields.rss).toBeLessThan(rssMb * 2);
    expect(fields.rssPeak).toBeGreaterThanOrEqual(fields.rss as number);
    expect(fields.rssPeak).toBeLessThan(rssMb * 20);
    expect(fields.heapLimit).toBe(Math.round(v8.getHeapStatistics().heap_size_limit / MB));
  });

  it('logs once a minute until stopped', () => {
    start('info');
    jest.advanceTimersByTime(3 * MINUTE_MS);
    expect(lines).toHaveLength(4);

    stop();
    jest.advanceTimersByTime(3 * MINUTE_MS);
    expect(lines).toHaveLength(4);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('logs when the application logger only writes warnings', () => {
    start('warn');
    jest.advanceTimersByTime(MINUTE_MS);

    expect(lines).toHaveLength(2);
  });
});
