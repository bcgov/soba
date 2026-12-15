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
  const seen = new Set<unknown>();
  for (let e: unknown = err; e != null && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    if (e instanceof DrizzleQueryError) {
      const params = `\nparams: ${e.params}`;
      logged.message = logged.message.replaceAll(params, '');
      logged.stack = logged.stack.replaceAll(params, '');
      delete logged.params;
    }
  }
  return logged;
}
