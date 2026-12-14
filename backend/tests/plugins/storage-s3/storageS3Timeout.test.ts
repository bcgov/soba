import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { createEnvReader } from '../../../src/core/config/env';
import { createStorageProfileConfigReaderFrom } from '../../../src/core/config/pluginConfig';
import type {
  StorageEngineAdapter,
  UploadFileInput,
} from '../../../src/core/integrations/storage-engine/StorageEngineAdapter';
import { log } from '../../../src/core/logging';
import { storagePluginDefinition } from '../../../src/plugins/storage-s3';
import { S3_REQUEST_TIMEOUT, timedTransport } from '../../../src/plugins/storage-s3/timedTransport';

const LIMIT_MS = 300;
const BUCKET = 'bucket';
const WORKSPACE_ID = '0199f6a0-0000-7000-8000-000000000001';
const FILE_NAME = 'private-name.txt';
const MIB = 1024 * 1024;
// One byte past the plugin's 16 MiB part, so a stream upload goes up in parts.
const MULTIPART_BYTES = 16 * MIB + 1;

type Stall = 'before-headers' | 'after-headers';
type StallRule = (req: http.IncomingMessage) => Stall | null;
type Reply = (status: number, text?: string, headers?: http.OutgoingHttpHeaders) => void;

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const neverStall: StallRule = () => null;

/** Reads a download to its end; the bytes read. */
async function readAll(stream: Readable | undefined): Promise<number> {
  let bytes = 0;
  for await (const chunk of stream ?? []) bytes += (chunk as Buffer).length;
  return bytes;
}

/** Bucket calls: the region lookup, the list of uploads in progress, and the bucket check. */
function answerBucket(q: URLSearchParams, send: Reply): void {
  if (q.has('location')) {
    send(200, xml('<LocationConstraint>us-east-1</LocationConstraint>'));
  } else if (q.has('uploads')) {
    send(
      200,
      xml(
        `<ListMultipartUploadsResult><Bucket>${BUCKET}</Bucket><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>`,
      ),
    );
  } else {
    send(200);
  }
}

/**
 * Just enough of the S3 API for the plugin's calls, path-style. `stallOn` picks requests to leave
 * unanswered, or to answer with headers and part of a body and then go quiet.
 */
function s3Stub() {
  const objects = new Map<string, Buffer>();
  const parts: Buffer[] = [];
  let opened = 0;
  const stub = { stallOn: neverStall, objects, parts, opened: () => opened };

  /** Multipart calls: create, part and complete. False when the request is not one. */
  function answerMultipart(
    req: http.IncomingMessage,
    key: string,
    q: URLSearchParams,
    body: Buffer,
    send: Reply,
  ): boolean {
    if (req.method === 'POST' && q.has('uploads')) {
      send(
        200,
        xml(
          `<InitiateMultipartUploadResult><Bucket>${BUCKET}</Bucket><Key>${key}</Key><UploadId>u1</UploadId></InitiateMultipartUploadResult>`,
        ),
      );
    } else if (req.method === 'PUT' && q.has('partNumber')) {
      parts.push(body);
      send(200, '', { etag: `"part-${q.get('partNumber')}"` });
    } else if (req.method === 'POST' && q.has('uploadId')) {
      objects.set(key, Buffer.concat(parts));
      send(
        200,
        xml(
          `<CompleteMultipartUploadResult><Location>/${BUCKET}/${key}</Location><Bucket>${BUCKET}</Bucket><Key>${key}</Key><ETag>"done"</ETag></CompleteMultipartUploadResult>`,
        ),
      );
    } else {
      return false;
    }
    return true;
  }

  /** Object calls: put, delete, stat and get. */
  function answerObject(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    key: string,
    body: Buffer,
    send: Reply,
  ): void {
    if (req.method === 'PUT') {
      objects.set(key, body);
      send(200, '', { etag: '"stored"' });
      return;
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      send(204);
      return;
    }
    const object = objects.get(key);
    if (!object) {
      send(404);
      return;
    }
    res.writeHead(200, {
      'content-length': String(object.length),
      'content-type': 'text/plain',
      etag: '"stored"',
      'last-modified': new Date().toUTCString(),
    });
    res.end(req.method === 'HEAD' ? undefined : object);
  }

  function answer(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer): void {
    const stall = stub.stallOn(req);
    if (stall === 'before-headers') return;
    if (stall === 'after-headers') {
      res.writeHead(200, { 'content-type': 'application/xml', 'content-length': '1000' });
      res.write('<');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://stub');
    const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'));
    const send: Reply = (status, text = '', headers = {}) => {
      res.writeHead(status, { 'content-length': String(Buffer.byteLength(text)), ...headers });
      res.end(text);
    };
    if (!key) answerBucket(url.searchParams, send);
    else if (!answerMultipart(req, key, url.searchParams, body, send)) {
      answerObject(req, res, key, body, send);
    }
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => answer(req, res, Buffer.concat(chunks)));
  });
  server.on('connection', () => {
    opened += 1;
  });
  return { server, stub };
}

describe('storage-s3 request timeout', () => {
  let server: http.Server;
  let stub: ReturnType<typeof s3Stub>['stub'];
  let adapter: StorageEngineAdapter;
  let warn: jest.SpyInstance;

  /** The adapter for profile 'test' against the stub, with the given TIMEOUT_MS. */
  function adapterFor(timeoutMs: string): StorageEngineAdapter {
    const { port } = server.address() as AddressInfo;
    const env = createEnvReader({
      STORAGE_PROFILE_TEST_ENDPOINT: `http://127.0.0.1:${port}`,
      STORAGE_PROFILE_TEST_ACCESS_KEY: 'access',
      STORAGE_PROFILE_TEST_SECRET_KEY: 'secret-key',
      STORAGE_PROFILE_TEST_BUCKET_NAME: BUCKET,
      STORAGE_PROFILE_TEST_TIMEOUT_MS: timeoutMs,
    });
    return storagePluginDefinition.createAdapter(
      createStorageProfileConfigReaderFrom(env, 'test'),
      'test',
    );
  }

  beforeEach(async () => {
    ({ server, stub } = s3Stub());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    adapter = adapterFor(String(LIMIT_MS));
    warn = jest.spyOn(log, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    warn.mockRestore();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const input = (
    payload: Pick<UploadFileInput, 'buffer' | 'stream' | 'open' | 'size'>,
  ): UploadFileInput => ({
    workspaceId: WORKSPACE_ID,
    prefix: 'attachments',
    filename: FILE_NAME,
    contentType: 'text/plain',
    ...payload,
  });

  const store = async (bytes: Buffer): Promise<string> =>
    (await adapter.uploadFile(input({ buffer: bytes, size: bytes.length }))).engineFileRef;

  /** How long the call took, and what it settled with. */
  async function timed<T>(call: () => Promise<T>): Promise<{ ms: number; result: T | unknown }> {
    const start = Date.now();
    let result: T | unknown;
    try {
      result = await call();
    } catch (err) {
      result = err;
    }
    return { ms: Date.now() - start, result };
  }

  const expectAtLimit = (ms: number) => {
    expect(ms).toBeGreaterThanOrEqual(LIMIT_MS - 20);
    expect(ms).toBeLessThan(LIMIT_MS * 5);
  };

  const expectTimeoutLogged = (operation: string) => {
    expect(warn).toHaveBeenCalledWith(
      { plugin: 'storage-s3', operation, timeoutMs: LIMIT_MS },
      'S3 request timed out',
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(WORKSPACE_ID);
    expect(logged).not.toContain(FILE_NAME);
  };

  it("names the profile's setting when its timeout is above the route timeout", () => {
    expect(() => adapterFor('60001')).toThrow(
      'STORAGE_PROFILE_TEST_TIMEOUT_MS must be a positive integer of milliseconds no greater than 60000, got 60001',
    );
  });

  it('fails a buffer upload S3 never answers, at the limit', async () => {
    stub.stallOn = (req) => (req.method === 'PUT' ? 'before-headers' : null);

    const { ms, result } = await timed(() =>
      adapter.uploadFile(input({ buffer: Buffer.from('hello'), size: 5 })),
    );

    expect(result).toMatchObject({ code: S3_REQUEST_TIMEOUT });
    expectAtLimit(ms);
    expectTimeoutLogged('upload');
  });

  it('fails an upload that opens afresh S3 never answers, at the limit', async () => {
    stub.stallOn = (req) => (req.method === 'PUT' ? 'before-headers' : null);

    const { ms, result } = await timed(() =>
      adapter.uploadFile(input({ open: () => Readable.from([Buffer.from('hello')]) })),
    );

    expect(result).toMatchObject({ code: S3_REQUEST_TIMEOUT });
    expectAtLimit(ms);
    expectTimeoutLogged('upload');
  });

  it('fails a stream upload whose part S3 never answers, at the limit', async () => {
    stub.stallOn = (req) =>
      req.method === 'PUT' && req.url?.includes('partNumber') ? 'before-headers' : null;

    const { ms, result } = await timed(() =>
      adapter.uploadFile(
        input({ stream: Readable.from([Buffer.alloc(MULTIPART_BYTES)]), size: MULTIPART_BYTES }),
      ),
    );

    expect(result).toMatchObject({ code: S3_REQUEST_TIMEOUT });
    expectAtLimit(ms);
    expectTimeoutLogged('upload');
  });

  it('fails with the timeout code when S3 goes quiet after the response headers', async () => {
    stub.stallOn = (req) =>
      req.method === 'POST' && req.url?.includes('uploads') ? 'after-headers' : null;

    const { ms, result } = await timed(() =>
      adapter.uploadFile(
        input({ stream: Readable.from([Buffer.alloc(MULTIPART_BYTES)]), size: MULTIPART_BYTES }),
      ),
    );

    expect(result).toMatchObject({ code: S3_REQUEST_TIMEOUT });
    expectAtLimit(ms);
    expectTimeoutLogged('upload');
  });

  it.each([
    { label: 'stat', method: 'HEAD' },
    { label: 'download', method: 'GET' },
  ])('returns no file when the $label request gets no answer', async ({ method }) => {
    const ref = await store(Buffer.from('hello'));
    stub.stallOn = (req) => (req.method === method ? 'before-headers' : null);

    const { ms, result } = await timed(() => adapter.getFile(ref));

    expect(result).toBeNull();
    expectAtLimit(ms);
    expectTimeoutLogged('download');
  });

  it('gives up on a delete S3 never answers, at the limit', async () => {
    const ref = await store(Buffer.from('hello'));
    stub.stallOn = (req) => (req.method === 'DELETE' ? 'before-headers' : null);

    const { ms, result } = await timed(() => adapter.deleteFile(ref));

    expect(result).toBeUndefined();
    expectAtLimit(ms);
    expectTimeoutLogged('delete');
  });

  it('reports not ready when the bucket check gets no answer', async () => {
    stub.stallOn = (req) => (req.method === 'HEAD' ? 'before-headers' : null);

    const { ms, result } = await timed(() => adapter.readinessCheck!());

    expect(result).toMatchObject({ ok: false });
    expectAtLimit(ms);
    expectTimeoutLogged('readiness');
  });

  it('starts the timeout when a request gets its socket, before it connects', async () => {
    const { port } = server.address() as AddressInfo;
    const req = timedTransport(false, LIMIT_MS).request({
      host: '127.0.0.1',
      port,
      method: 'HEAD',
      path: `/${BUCKET}`,
    });
    req.on('error', () => undefined);
    const socketTimeout = await new Promise<number | undefined>((resolve) => {
      req.once('socket', (socket) => resolve(socket.timeout));
    });
    req.destroy();

    expect(socketTimeout).toBe(LIMIT_MS);
  });

  it('fails a response left unread past the limit rather than ending it short', async () => {
    const { port } = server.address() as AddressInfo;
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = timedTransport(false, LIMIT_MS).request(
        { host: '127.0.0.1', port, method: 'GET', path: `/${BUCKET}?location` },
        resolve,
      );
      req.on('error', reject);
      req.end();
    });
    await sleep(LIMIT_MS * 2);

    await expect(readAll(response)).rejects.toThrow();
  });

  it('completes a download whose reader pauses longer than the limit', async () => {
    const bytes = Buffer.alloc(32 * MIB, 7);
    const ref = await store(bytes);

    const file = await adapter.getFile(ref);
    await sleep(LIMIT_MS * 3);

    expect(await readAll(file?.downloadStream)).toBe(bytes.length);
    expect(warn).not.toHaveBeenCalled();
  }, 15_000);

  it('completes a stream upload whose source pauses longer than the limit between parts', async () => {
    const chunk = 4 * MIB;
    let sent = 0;
    const source = new Readable({
      read() {
        if (sent >= MULTIPART_BYTES) {
          this.push(null);
          return;
        }
        const size = Math.min(chunk, MULTIPART_BYTES - sent);
        const pause = sent === 0 ? 0 : LIMIT_MS * 2;
        sent += size;
        setTimeout(() => this.push(Buffer.alloc(size, 3)), pause);
      },
    });

    const stored = await adapter.uploadFile(input({ stream: source, size: MULTIPART_BYTES }));

    expect(stored.engineFileRef).toMatch(/^s3:bucket:/);
    expect(stub.parts.map((part) => part.length)).toEqual([16 * MIB, 1]);
    expect(warn).not.toHaveBeenCalled();
  }, 15_000);

  it('times out the next request on a connection a download used, after it idles past the limit', async () => {
    const ref = await store(Buffer.from('hello'));
    expect(await readAll((await adapter.getFile(ref))?.downloadStream)).toBe(5);
    const connections = stub.opened();

    await sleep(LIMIT_MS * 2);
    expect(await readAll((await adapter.getFile(ref))?.downloadStream)).toBe(5);
    stub.stallOn = (req) => (req.method === 'DELETE' ? 'before-headers' : null);
    const { ms } = await timed(() => adapter.deleteFile(ref));

    expect(stub.opened()).toBe(connections);
    expectAtLimit(ms);
    expectTimeoutLogged('delete');
  });
});
