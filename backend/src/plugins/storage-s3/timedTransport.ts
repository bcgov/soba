import http from 'node:http';
import https from 'node:https';

/** Code of the error for an S3 request that moved no data for the profile's TIMEOUT_MS. */
export const S3_REQUEST_TIMEOUT = 'S3_REQUEST_TIMEOUT';

export class S3RequestTimeoutError extends Error {
  readonly code = S3_REQUEST_TIMEOUT;

  constructor(readonly timeoutMs: number) {
    super(`S3 request moved no data for ${timeoutMs} ms`);
    this.name = 'S3RequestTimeoutError';
  }
}

export const isS3RequestTimeout = (err: unknown): err is S3RequestTimeoutError =>
  err instanceof S3RequestTimeoutError;

/**
 * minio's transport, failing a request that sends or receives nothing for timeoutMs, from connecting
 * to the end of its response. minio has no timeout of its own and no other way to abort a request.
 * Each request sets its own timeout, so turning it off on one response does not carry over to the
 * next request on that connection.
 */
export function timedTransport(useSSL: boolean, timeoutMs: number): Pick<typeof http, 'request'> {
  const send = useSSL ? https.request : http.request;
  const request = (
    options: http.RequestOptions,
    callback?: (res: http.IncomingMessage) => void,
  ): http.ClientRequest => {
    // In the options, the timeout starts once the request has a socket, so it covers the DNS
    // lookup and connecting; req.setTimeout starts only once connected.
    const req = send({ ...options, timeout: timeoutMs }, callback);
    let response: http.IncomingMessage | undefined;
    req.once('response', (res: http.IncomingMessage) => {
      response = res;
    });
    req.on('timeout', () => {
      const err = new S3RequestTimeoutError(timeoutMs);
      // Destroying only the request ends an unread body early without an error, or reaches its
      // reader as a generic 'aborted' error.
      response?.destroy(err);
      req.destroy(err);
    });
    return req;
  };
  // minio calls request(options, callback) only.
  return { request: request as typeof http.request };
}
