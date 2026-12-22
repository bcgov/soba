import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino, { type SerializedError } from 'pino';

/**
 * An error as it is logged: pino's own form, without the parameters a failed query puts in its
 * message, its stack and a field. They hold submitted values and addresses.
 */
export function serializeError(err: Error): SerializedError {
  const logged = pino.stdSerializers.err(err);
  // pino hands back a value that is not an error as it is.
  if ((logged as unknown) === err) return logged;
  // pino follows the whole chain of causes, stopping only at one it has seen.
  const params: string[] = [];
  const seen = new Set<unknown>();
  for (let e: unknown = err; e != null && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    if (e instanceof DrizzleQueryError) params.push(`\nparams: ${e.params}`);
  }
  if (params.length > 0) delete logged.params;
  // Longest first: one query's text can begin another's, and the text for no parameters begins all.
  params.sort((a, b) => b.length - a.length);
  for (const text of params) {
    logged.message = logged.message.replaceAll(text, '');
    logged.stack = logged.stack.replaceAll(text, '');
  }
  return logged;
}
