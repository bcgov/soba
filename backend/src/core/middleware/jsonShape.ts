import type { RequestHandler } from 'express';
import { ApiErrorCodes } from '@soba/lib';
import { PayloadTooLargeError, ValidationError } from '../errors';

interface JsonShapeLimits {
  /** Levels of nesting, counting the body itself. */
  maxDepth: number;
  /** Object fields and list items at every level, counted together. */
  maxValues: number;
}

/**
 * Depth is far below the several thousand levels at which serializing a body overflows the call
 * stack. Values bound the heap a body takes and the rows Form.io validates. See docs/capacity.md.
 */
export const SUBMIT_JSON_LIMITS: JsonShapeLimits = { maxDepth: 64, maxValues: 30_000 };

const isContainer = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

/** Arrays are returned as they are rather than copied. */
const childrenOf = (container: object): unknown[] =>
  Array.isArray(container) ? container : Object.values(container);

/** The first limit a parsed JSON value passes. Walks without recursing, and reads no further. */
export function exceededJsonLimit(
  value: unknown,
  { maxDepth, maxValues }: JsonShapeLimits,
): keyof JsonShapeLimits | undefined {
  // Starts above the value, so `open` is as long as the child being read is deep.
  const open = [{ children: [value], next: 0 }];
  let values = 0;
  while (open.length > 0) {
    const cursor = open[open.length - 1];
    if (cursor.next === cursor.children.length) {
      open.pop();
      continue;
    }
    const child = cursor.children[cursor.next++];
    if (!isContainer(child)) continue;
    if (open.length > maxDepth) return 'maxDepth';
    const children = childrenOf(child);
    values += children.length;
    if (values > maxValues) return 'maxValues';
    open.push({ children, next: 0 });
  }
  return undefined;
}

const refusals = {
  maxDepth: () =>
    new ValidationError(
      `The request body is nested more than ${SUBMIT_JSON_LIMITS.maxDepth} levels deep.`,
      ApiErrorCodes.request_invalid,
    ),
  maxValues: () =>
    new PayloadTooLargeError(
      `The request body holds more than ${SUBMIT_JSON_LIMITS.maxValues} values.`,
      ApiErrorCodes.request_too_large,
    ),
};

/** Refuses a parsed submit body that is too costly to store, validate or print for its size. */
export const limitJsonShape: RequestHandler = (req, _res, next) => {
  const exceeded = exceededJsonLimit(req.body, SUBMIT_JSON_LIMITS);
  next(exceeded && refusals[exceeded]());
};
