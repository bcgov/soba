import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { createEnvReader } from '../../../src/core/config/env';
import { createStorageProfileConfigReaderFrom } from '../../../src/core/config/pluginConfig';
import type {
  StorageEngineAdapter,
  UploadFileInput,
} from '../../../src/core/integrations/storage-engine/StorageEngineAdapter';
import { storagePluginDefinition } from '../../../src/plugins/storage-s3';

const BUCKET = 'bucket';

interface Received {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * Just enough of the S3 API, path-style, in this process: the region lookup, and an object PUT
 * answered with `putStatus`. Every request is recorded as it arrives, its body once it has all come.
 */
function s3Stub() {
  const received: Received[] = [];
  const stub = { received, putStatus: 200 };
  const server = http.createServer((req, res) => {
    const record: Received = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.alloc(0),
    };
    received.push(record);
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      record.body = Buffer.concat(chunks);
      const location = new URL(req.url ?? '/', 'http://stub').searchParams.has('location');
      const status = location ? 200 : stub.putStatus;
      const text = location
        ? '<?xml version="1.0" encoding="UTF-8"?>\n<LocationConstraint>us-east-1</LocationConstraint>'
        : '';
      res.writeHead(status, { 'content-length': String(Buffer.byteLength(text)), etag: '"e"' });
      res.end(text);
    });
  });
  return { server, stub };
}

describe('storage-s3 upload of a payload that opens afresh', () => {
  let server: http.Server;
  let stub: ReturnType<typeof s3Stub>['stub'];
  let adapter: StorageEngineAdapter;

  beforeEach(async () => {
    ({ server, stub } = s3Stub());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const env = createEnvReader({
      STORAGE_PROFILE_TEST_ENDPOINT: `http://127.0.0.1:${port}`,
      STORAGE_PROFILE_TEST_ACCESS_KEY: 'access',
      STORAGE_PROFILE_TEST_SECRET_KEY: 'secret-key',
      STORAGE_PROFILE_TEST_BUCKET_NAME: BUCKET,
      // A request sent again with a spent stream declares a body that never comes.
      STORAGE_PROFILE_TEST_TIMEOUT_MS: '500',
    });
    adapter = storagePluginDefinition.createAdapter(
      createStorageProfileConfigReaderFrom(env, 'test'),
      'test',
    );
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const input = (open: () => Readable): UploadFileInput => ({
    workspaceId: '0199f6a0-0000-7000-8000-000000000001',
    prefix: 'attachments',
    filename: 'a.bin',
    contentType: 'application/pdf',
    open,
  });
  const puts = () => stub.received.filter((req) => req.method === 'PUT');

  it('sends it as one PUT carrying its length and digests, reading it twice', async () => {
    const bytes = randomBytes(256 * 1024 + 7);
    let opens = 0;

    await adapter.uploadFile(
      input(() => {
        opens += 1;
        return Readable.from([bytes.subarray(0, 1000), bytes.subarray(1000)]);
      }),
    );

    expect(opens).toBe(2);
    expect(stub.received.filter((req) => req.method === 'POST')).toEqual([]);
    const [put] = puts();
    expect(puts()).toHaveLength(1);
    expect(put.body.equals(bytes)).toBe(true);
    expect(put.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-length': String(bytes.length),
      'content-md5': createHash('md5').update(bytes).digest('base64'),
      // Over http minio signs the body's SHA-256.
      'x-amz-content-sha256': createHash('sha256').update(bytes).digest('hex'),
    });
  });

  it('sends an empty payload with a zero length', async () => {
    await adapter.uploadFile(input(() => Readable.from([])));

    const [put] = puts();
    expect(put.headers['content-length']).toBe('0');
    expect(put.body).toHaveLength(0);
  });

  it('fails on a 5xx without sending the spent stream again', async () => {
    stub.putStatus = 503;

    await expect(
      adapter.uploadFile(input(() => Readable.from([Buffer.from('hello')]))),
    ).rejects.toThrow();

    expect(puts()).toHaveLength(1);
  });

  it('fails when the payload fails while it is sent', async () => {
    let opens = 0;
    const open = (): Readable => {
      opens += 1;
      if (opens === 1) return Readable.from([Buffer.alloc(1024)]);
      return new Readable({
        read() {
          this.destroy(new Error('disk read failed'));
        },
      });
    };

    await expect(adapter.uploadFile(input(open))).rejects.toThrow('disk read failed');

    expect(puts()).toEqual([]);
  });
});
