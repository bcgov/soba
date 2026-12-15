import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino from 'pino';
import { serializeError } from '../../../src/core/logging/serializeError';

const VALUE = 'jane.doe@example.com';
const QUERY = 'insert into "person" values ($1, $2)';

/** `err` as it reaches the log. */
const logged = (err: unknown): { err: { message: string; stack: string } } => {
  let line = '';
  const sink = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      line += chunk.toString();
      done();
    },
  });
  pino({ serializers: { err: serializeError } }, sink).error({ err }, 'failed');
  return JSON.parse(line);
};

const failedQuery = () =>
  new DrizzleQueryError(QUERY, [VALUE, 'two\nlines'], new Error('Query read timeout'));

/** `err` as the cause of `count` errors, one inside the next. */
const wrapped = (err: Error, count: number): Error =>
  Array.from({ length: count }).reduce<Error>(
    (inner, _, index) => new Error(`step ${index}`, { cause: inner }),
    err,
  );

/** An error that is its own cause's cause. */
const circular = (): Error => {
  const outer = new Error('outer', { cause: failedQuery() });
  (outer.cause as Error).cause = outer;
  return outer;
};

describe('serializeError', () => {
  it.each([
    ['a failed query', failedQuery()],
    ['an error caused by one', new Error('Could not save', { cause: failedQuery() })],
    ['an error eight causes above one', wrapped(failedQuery(), 8)],
    [
      'a failed query with none, caused by one with some',
      new DrizzleQueryError('commit', [], failedQuery()),
    ],
    [
      'a failed query caused by one whose parameters begin with its own',
      new DrizzleQueryError(QUERY, [VALUE], failedQuery()),
    ],
  ])('leaves query parameters out of %s', (_label, err) => {
    const line = logged(err);
    expect(JSON.stringify(line)).not.toContain(VALUE);
    expect(JSON.stringify(line)).not.toContain('two');
    expect(line.err.message).toContain(`Failed query: ${QUERY}`);
    expect(line.err.message).toContain('Query read timeout');
    expect(line.err.stack).toContain('serializeError.test.ts');
  });

  it('logs an error whose causes circle back without its parameters', () => {
    expect(JSON.stringify(logged(circular()))).not.toContain(VALUE);
  });

  it('logs any other error as pino does', () => {
    const err = Object.assign(new Error('refused', { cause: new Error('why') }), { status: 403 });
    expect(logged(err).err).toEqual({
      type: 'Error',
      message: 'refused: why',
      stack: expect.stringContaining('serializeError.test.ts'),
      status: 403,
    });
  });

  it('logs a thrown value that is not an error as it is', () => {
    expect(logged('plain').err).toBe('plain');
    expect(logged(undefined).err).toBeUndefined();
    expect(logged({ cause: new DrizzleQueryError(QUERY, []) }).err).toHaveProperty('cause');
  });
});
