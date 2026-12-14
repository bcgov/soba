import type { Request, Response } from 'express';
import {
  exceededJsonLimit,
  limitJsonShape,
  SUBMIT_JSON_LIMITS,
} from '../../../src/core/middleware/jsonShape';

/** JSON nested `depth` objects deep, built as text so nothing recurses. */
const nestedJson = (depth: number) => '{"a":'.repeat(depth - 1) + '{}' + '}'.repeat(depth - 1);

/** Fails the test when the walk opens it. */
const unread = {
  get a(): unknown {
    throw new Error('read past the limit');
  },
};

describe('exceededJsonLimit', () => {
  const depthOnly = (maxDepth: number) => ({ maxDepth, maxValues: Infinity });
  const valuesOnly = (maxValues: number) => ({ maxDepth: Infinity, maxValues });

  it.each([
    ['a number', 42],
    ['text', 'text'],
    ['null', null],
    ['no body', undefined],
  ])('accepts %s, which nests nothing', (_label, value) => {
    expect(exceededJsonLimit(value, { maxDepth: 0, maxValues: 0 })).toBeUndefined();
  });

  it.each([
    ['an empty object', {}, 1],
    ['a flat object', { a: 1, b: 'two', c: null }, 1],
    ['a flat list', [1, 2], 1],
    ['objects in a list', { rows: [{ c: 1 }] }, 3],
    ['the deeper of two branches', { a: { b: {} }, c: [1] }, 3],
    ['a deep branch after a shallow one', [[1], [[[]]]], 4],
  ])('counts the levels of %s', (_label, value, depth) => {
    expect(exceededJsonLimit(value, depthOnly(depth))).toBeUndefined();
    expect(exceededJsonLimit(value, depthOnly(depth - 1))).toBe('maxDepth');
  });

  it('accepts empty objects and lists, which hold no values', () => {
    expect(exceededJsonLimit({}, valuesOnly(0))).toBeUndefined();
    expect(exceededJsonLimit([], valuesOnly(0))).toBeUndefined();
  });

  it.each([
    ['the fields of an object', { a: 1, b: 'two', c: null }, 3],
    ['the items of a list, whatever they are', [1, 'two', null, {}, []], 5],
    ['the rows of a data grid and their fields', { rows: [{ c: 1, d: 2 }, { c: 3 }] }, 6],
    ['values on every branch', { a: [1, [2]], b: { c: [3] } }, 7],
  ])('counts %s', (_label, value, values) => {
    expect(exceededJsonLimit(value, valuesOnly(values))).toBeUndefined();
    expect(exceededJsonLimit(value, valuesOnly(values - 1))).toBe('maxValues');
  });

  it('walks a million levels without overflowing the call stack', () => {
    const deep = JSON.parse(nestedJson(1_000_000));
    expect(exceededJsonLimit(deep, depthOnly(1_000_000))).toBeUndefined();
  });

  it('reads nothing past either limit', () => {
    expect(exceededJsonLimit([[unread]], depthOnly(2))).toBe('maxDepth');
    expect(exceededJsonLimit([1, unread], valuesOnly(1))).toBe('maxValues');
  });
});

describe('limitJsonShape', () => {
  const run = (body: unknown) => {
    const next = jest.fn();
    limitJsonShape({ body } as Request, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    return next.mock.calls[0][0];
  };
  /** A body holding `values` in all: its one list, then the rows. */
  const withValues = (values: number) => ({ rows: Array(values - 1).fill(1) });

  it.each([
    ['no body', undefined],
    ['the most levels allowed', JSON.parse(nestedJson(SUBMIT_JSON_LIMITS.maxDepth))],
    ['the most values allowed', withValues(SUBMIT_JSON_LIMITS.maxValues)],
  ])('passes a request with %s', (_label, body) => {
    expect(run(body)).toBeUndefined();
  });

  it.each([
    [
      'one level too many',
      JSON.parse(nestedJson(SUBMIT_JSON_LIMITS.maxDepth + 1)),
      {
        statusCode: 400,
        code: 'request_invalid',
        message: 'The request body is nested more than 64 levels deep.',
      },
    ],
    [
      'one value too many',
      withValues(SUBMIT_JSON_LIMITS.maxValues + 1),
      {
        statusCode: 413,
        code: 'request_too_large',
        message: 'The request body holds more than 30000 values.',
      },
    ],
  ])('refuses a body with %s', (_label, body, refusal) => {
    expect(run(body)).toMatchObject(refusal);
  });
});
