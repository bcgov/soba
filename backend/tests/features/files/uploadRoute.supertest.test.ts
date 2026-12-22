import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import express, { type Router } from 'express';
import request from 'supertest';

const mockFindSubmitterSubmission = jest.fn();
jest.mock('../../../src/core/db/repos/submitterSubmissionRepo', () => ({
  findSubmitterSubmission: (...args: unknown[]) => mockFindSubmitterSubmission(...args),
}));

jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  isFeatureEnabledCached: jest.fn().mockResolvedValue(true),
}));

const mockUpload = jest.fn();
jest.mock('../../../src/features/files/service', () => ({
  filesService: { upload: (...args: unknown[]) => mockUpload(...args) },
}));

import { ApiErrorCodes } from '@soba/lib';
import { ConflictError } from '../../../src/core/errors';
import { UPLOAD_CLOSED } from '../../../src/core/messages';
import { coreErrorHandler } from '../../../src/core/middleware/errorHandler';
import { log } from '../../../src/core/logging';
import { inFlightUploads, takeUploadSlot } from '../../../src/features/files/uploadSlots';
import { getTempStorageAdapter } from '../../../src/core/integrations/plugins/PluginRegistry';
import { storedSubmission } from '../../core/api/submit/storedSubmission';

const SUBMISSION_ID = '0199f6a0-0000-7000-8000-000000000010';
const OTHER_SUBMISSION_ID = '0199f6a0-0000-7000-8000-000000000020';
const MAX_CONCURRENT = 2;
const MAX_FILE_BYTES = 1024;
const MAX_MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024;
const MULTIPART = 'multipart/form-data; boundary=---soba';
// Exceeds FILES_MAX_FILE_SIZE_MB=1/1024 (1024 bytes) so parseUpload returns 413 whenever it runs.
const OVERSIZED_BYTES = Buffer.alloc(2048, 'a');

// Uploads are staged by tempstorage-os under this subdirectory of the OS temp dir.
const TEMP_SUBDIR = `soba-upload-route-${process.pid}`;
const tempDir = path.join(os.tmpdir(), TEMP_SUBDIR);
const stagedUploads = (): string[] =>
  fs.existsSync(tempDir)
    ? fs.readdirSync(tempDir).filter((name) => name.startsWith('upload-'))
    : [];

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

/** Removal from temp storage takes a while, so an answer sent before it ends finds the file. */
function slowTempRemoval(): void {
  const temp = getTempStorageAdapter();
  const remove = temp.remove.bind(temp);
  jest.spyOn(temp, 'remove').mockImplementation(async (resource) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return remove(resource);
  });
}

const waitFor = async (predicate: () => boolean, attempts = 50): Promise<void> => {
  for (let i = 0; i < attempts && !predicate(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

let filesRouter: Router;

function buildApp(caller: 'signedIn' | 'anonymous' = 'signedIn'): express.Express {
  const app = express();
  app.use(
    '/files',
    (req, _res, next) => {
      if (caller === 'signedIn') {
        req.user = { providerCode: 'idir', profile: {} } as unknown as Express.User;
        req.actorId = 'u1';
      } else {
        req.actorId = 'public-user';
        req.idpType = 'public';
      }
      next();
    },
    filesRouter,
  );
  app.use(coreErrorHandler);
  return app;
}

async function withServer(
  app: express.Express,
  fn: (server: http.Server, port: number) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(server, port);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function sendRawPost(
  port: number,
  path: string,
  headers: http.OutgoingHttpHeaders,
  firstChunk: string,
): Promise<{ status: number | undefined; connection: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () =>
        resolve({ status: res.statusCode, connection: res.headers.connection, body }),
      );
    });
    req.on('error', reject);
    req.write(firstChunk);
  });
}

/** A POST written straight to the socket, so it carries no Content-Length or Transfer-Encoding. */
function sendBarePost(
  port: number,
  path: string,
): Promise<{ status: number; connection: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    let raw = '';
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n`);
    });
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      raw += chunk;
    });
    socket.on('end', () => {
      const [head, body = ''] = raw.split('\r\n\r\n');
      const [statusLine, ...headerLines] = head.split('\r\n');
      const connection = headerLines
        .find((line) => line.toLowerCase().startsWith('connection:'))
        ?.slice('connection:'.length)
        .trim();
      resolve({ status: Number(statusLine.split(' ')[1]), connection, body });
    });
    socket.on('error', reject);
  });
}

function postMultipart(
  port: number,
  agent: http.Agent,
  content: string,
  contentType: string = MULTIPART,
): Promise<{ status: number | undefined; connection: string | undefined; reusedSocket: boolean }> {
  const payload =
    '-----soba\r\n' +
    'Content-Disposition: form-data; name="file"; filename="doc.txt"\r\n' +
    'Content-Type: text/plain\r\n\r\n' +
    content +
    '\r\n-----soba--\r\n';
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/files?submissionId=${SUBMISSION_ID}`,
        agent,
        headers: {
          'content-type': contentType,
          'content-length': String(Buffer.byteLength(payload)),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            connection: res.headers.connection,
            reusedSocket: req.reusedSocket,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

describe('POST /files', () => {
  beforeAll(async () => {
    process.env.FILES_MAX_FILE_SIZE_MB = String(MAX_FILE_BYTES / (1024 * 1024));
    process.env.FILES_MAX_CONCURRENT_UPLOADS = String(MAX_CONCURRENT);
    process.env.TEMPSTORAGE_DEFAULT_CODE = 'tempstorage-os';
    process.env.PLUGIN_TEMPSTORAGE_OS_SUBDIR = TEMP_SUBDIR;
    ({ filesRouter } = await import('../../../src/features/files/route'));
  });

  // Whatever a test's upload came to, its temp copy is gone once the request is done.
  afterEach(async () => {
    await waitFor(() => stagedUploads().length === 0);
    expect(stagedUploads()).toEqual([]);
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    mockFindSubmitterSubmission.mockReset();
    mockUpload.mockReset();
    mockFindSubmitterSubmission.mockResolvedValue(storedSubmission());
    mockUpload.mockResolvedValue({
      id: '0199f6a0-0000-7000-8000-000000000099',
      filename: 'doc.txt',
      size: 5,
      contentType: 'text/plain',
    });
  });

  it('runs the parser and returns 413 for an oversized file on an allowed upload', async () => {
    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .set('Connection', 'keep-alive')
      .attach('file', OVERSIZED_BYTES, 'big.txt');

    expect(res.status).toBe(413);
    expect(res.body.code).toBe('file_too_large');
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'no query submissionId',
      path: '/files',
      caller: 'signedIn' as const,
      stored: storedSubmission(),
      status: 400,
      code: 'upload_invalid',
    },
    {
      label: 'malformed query submissionId',
      path: '/files?submissionId=not-a-uuid',
      caller: 'signedIn' as const,
      stored: storedSubmission(),
      status: 400,
      code: 'upload_invalid',
    },
    {
      label: 'anonymous caller without write access',
      path: `/files?submissionId=${SUBMISSION_ID}`,
      caller: 'anonymous' as const,
      stored: storedSubmission({ form: { permissions: [] } }),
      status: 401,
      code: 'write_denied',
    },
    {
      label: 'signed-in caller without a grant',
      path: `/files?submissionId=${SUBMISSION_ID}`,
      caller: 'signedIn' as const,
      stored: storedSubmission({ role: null }),
      status: 403,
      code: 'write_denied',
    },
    {
      label: 'unknown submission',
      path: `/files?submissionId=${SUBMISSION_ID}`,
      caller: 'signedIn' as const,
      stored: null,
      status: 404,
      code: 'submission_not_found',
    },
    {
      label: 'closed submission',
      path: `/files?submissionId=${SUBMISSION_ID}`,
      caller: 'signedIn' as const,
      stored: storedSubmission({ workflowState: 'submitted' }),
      status: 409,
      code: 'upload_closed',
    },
  ])(
    'refuses $label before parsing ($status $code) and keeps the connection',
    async ({ path, caller, stored, status, code }) => {
      mockFindSubmitterSubmission.mockResolvedValue(stored);

      const res = await request(buildApp(caller))
        .post(path)
        .set('Connection', 'keep-alive')
        .attach('file', OVERSIZED_BYTES, 'big.txt');

      expect(res.status).toBe(status);
      expect(res.body.code).toBe(code);
      expect(res.headers.connection).toBe('keep-alive');
      expect(mockUpload).not.toHaveBeenCalled();
    },
  );

  it('keeps the connection on a non-multipart 400 where the body was never read', async () => {
    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .set('Connection', 'keep-alive')
      .set('Content-Type', 'text/plain')
      .send('not a multipart body');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('upload_invalid');
    expect(res.headers.connection).toBe('keep-alive');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(inFlightUploads()).toBe(0);
  });

  it.each([
    { label: 'a refused caller', refuse: true, busy: false, contentType: MULTIPART, status: 403 },
    { label: 'a full pod', refuse: false, busy: true, contentType: MULTIPART, status: 503 },
    {
      label: 'a non-multipart body',
      refuse: false,
      busy: false,
      contentType: 'text/plain',
      status: 400,
    },
  ])(
    'discards the body after a $status for $label so the connection serves the next upload',
    async ({ refuse, busy, contentType, status }) => {
      if (refuse) {
        mockFindSubmitterSubmission.mockResolvedValueOnce(storedSubmission({ role: null }));
      }
      const release1 = busy ? takeUploadSlot(MAX_CONCURRENT) : null;
      const release2 = busy ? takeUploadSlot(MAX_CONCURRENT) : null;
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      try {
        await withServer(buildApp(), async (_server, port) => {
          const refused = await postMultipart(port, agent, 'a'.repeat(64 * 1024), contentType);
          expect(refused.status).toBe(status);
          expect(refused.connection).toBe('keep-alive');
          release1?.();
          release2?.();

          const allowed = await postMultipart(port, agent, 'hello');
          expect(allowed.status).toBe(200);
          expect(allowed.reusedSocket).toBe(true);
          expect(mockUpload).toHaveBeenCalledTimes(1);
        });
      } finally {
        release1?.();
        release2?.();
        agent.destroy();
      }
    },
  );

  it('keeps the connection for a refused body declared at exactly the size limit', async () => {
    mockFindSubmitterSubmission.mockResolvedValue(null);
    await withServer(buildApp(), async (_server, port) => {
      const result = await sendRawPost(
        port,
        `/files?submissionId=${SUBMISSION_ID}`,
        {
          connection: 'keep-alive',
          'content-type': MULTIPART,
          'content-length': String(MAX_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES),
        },
        '-----soba\r\n',
      );

      expect(result.status).toBe(404);
      expect(result.connection).toBe('keep-alive');
    });
  });

  it('closes the connection for a refused caller with an oversized declared body (404)', async () => {
    mockFindSubmitterSubmission.mockResolvedValue(null);
    await withServer(buildApp(), async (_server, port) => {
      const result = await sendRawPost(
        port,
        `/files?submissionId=${SUBMISSION_ID}`,
        {
          connection: 'keep-alive',
          'content-type': MULTIPART,
          'content-length': String(MAX_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES + 1),
        },
        '-----soba\r\n',
      );

      expect(result.status).toBe(404);
      expect(result.connection).toBe('close');
      expect(mockUpload).not.toHaveBeenCalled();
    });
  });

  it.each([
    {
      label: 'a chunked upload',
      send: (port: number) =>
        sendRawPost(
          port,
          `/files?submissionId=${SUBMISSION_ID}`,
          { connection: 'keep-alive', 'content-type': MULTIPART, 'transfer-encoding': 'chunked' },
          '-----soba\r\n',
        ),
    },
    {
      label: 'a POST with neither Content-Length nor Transfer-Encoding',
      send: (port: number) => sendBarePost(port, `/files?submissionId=${SUBMISSION_ID}`),
    },
  ])('refuses $label with 411 before reading the submission', async ({ send }) => {
    await withServer(buildApp(), async (_server, port) => {
      const result = await send(port);

      expect(result.status).toBe(411);
      expect(JSON.parse(result.body).code).toBe('length_required');
      expect(result.connection).toBe('close');
      expect(mockFindSubmitterSubmission).not.toHaveBeenCalled();
      expect(mockUpload).not.toHaveBeenCalled();
      expect(inFlightUploads()).toBe(0);
    });
  });

  it('re-checks submission state after parsing and refuses with 409 upload_closed if submitted mid-upload', async () => {
    mockFindSubmitterSubmission
      .mockResolvedValueOnce(storedSubmission({ workflowState: 'opened' }))
      .mockResolvedValueOnce(storedSubmission({ workflowState: 'submitted' }));

    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .set('Connection', 'keep-alive')
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('upload_closed');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(inFlightUploads()).toBe(0);
  });

  it('answers with 409 upload_closed and frees the slot when the link is refused', async () => {
    mockUpload.mockRejectedValueOnce(new ConflictError(UPLOAD_CLOSED, ApiErrorCodes.upload_closed));

    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('upload_closed');
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(inFlightUploads()).toBe(0);
  });

  it.each([
    ['differs from the query submissionId', OTHER_SUBMISSION_ID],
    ['is empty', ''],
  ])('rejects a multipart submissionId that %s with 400', async (_label, bodySubmissionId) => {
    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .set('Connection', 'keep-alive')
      .field('submissionId', bodySubmissionId)
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('upload_invalid');
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('returns 503 upload_busy with Retry-After without parsing when all slots are taken', async () => {
    const warn = jest.spyOn(log, 'warn').mockImplementation(() => undefined);
    const release1 = takeUploadSlot(MAX_CONCURRENT);
    const release2 = takeUploadSlot(MAX_CONCURRENT);
    try {
      const res = await request(buildApp())
        .post(`/files?submissionId=${SUBMISSION_ID}`)
        .set('Connection', 'keep-alive')
        .attach('file', OVERSIZED_BYTES, 'big.txt');

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('upload_busy');
      expect(res.headers['retry-after']).toBe('5');
      expect(res.headers.connection).toBe('keep-alive');
      expect(mockUpload).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        { inFlight: MAX_CONCURRENT, max: MAX_CONCURRENT },
        'Upload rejected: concurrent upload limit reached',
      );
    } finally {
      release1?.();
      release2?.();
    }
  });

  it.each([
    {
      label: 'caller without a grant',
      stored: storedSubmission({ role: null }),
      status: 403,
      code: 'write_denied',
    },
    {
      label: 'unknown submission',
      stored: null,
      status: 404,
      code: 'submission_not_found',
    },
  ])(
    'refuses $label ($status) before taking a slot even when every slot is taken',
    async ({ stored, status, code }) => {
      mockFindSubmitterSubmission.mockResolvedValue(stored);
      const release1 = takeUploadSlot(MAX_CONCURRENT);
      const release2 = takeUploadSlot(MAX_CONCURRENT);
      try {
        const res = await request(buildApp())
          .post(`/files?submissionId=${SUBMISSION_ID}`)
          .set('Connection', 'keep-alive')
          .attach('file', Buffer.from('hello'), 'doc.txt');

        expect(res.status).toBe(status);
        expect(res.body.code).toBe(code);
        expect(res.headers.connection).toBe('keep-alive');
      } finally {
        release1?.();
        release2?.();
      }
    },
  );

  it('rejects an oversized Content-Length with 413 and Connection: close without taking a slot', async () => {
    const release1 = takeUploadSlot(MAX_CONCURRENT);
    const release2 = takeUploadSlot(MAX_CONCURRENT);
    try {
      await withServer(buildApp(), async (_server, port) => {
        const result = await sendRawPost(
          port,
          `/files?submissionId=${SUBMISSION_ID}`,
          {
            connection: 'keep-alive',
            'content-type': 'multipart/form-data; boundary=---soba',
            'content-length': String(MAX_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES + 1),
          },
          '-----soba\r\n',
        );

        expect(result.status).toBe(413);
        expect(result.connection).toBe('close');
        expect(JSON.parse(result.body).code).toBe('file_too_large');
        expect(mockUpload).not.toHaveBeenCalled();
      });
    } finally {
      release1?.();
      release2?.();
    }
  });

  it('frees its upload slot when the client disconnects mid-upload', async () => {
    await withServer(buildApp(), async (server, port) => {
      expect(inFlightUploads()).toBe(0);
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/files?submissionId=${SUBMISSION_ID}`,
        headers: {
          'content-type': 'multipart/form-data; boundary=---soba',
          'content-length': '500',
        },
      });
      req.on('error', () => undefined);
      try {
        req.write(
          '-----soba\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n',
        );

        await waitFor(() => inFlightUploads() === 1);
        expect(inFlightUploads()).toBe(1);

        req.destroy();

        await waitFor(() => inFlightUploads() === 0);
        expect(inFlightUploads()).toBe(0);

        const followUp = await request(server)
          .post(`/files?submissionId=${SUBMISSION_ID}`)
          .set('Connection', 'keep-alive')
          .attach('file', Buffer.from('hello'), 'doc.txt');
        expect(followUp.status).toBe(200);
        expect(followUp.headers.connection).toBe('keep-alive');
      } finally {
        req.destroy();
      }
    });
  });

  it('keeps the upload slot until storage finishes even if the client disconnects after sending the body', async () => {
    let finishUpload!: () => void;
    const uploadStarted = new Promise<void>((resolve) => {
      mockUpload.mockImplementation(
        () =>
          new Promise((resolveUpload) => {
            resolve();
            finishUpload = () =>
              resolveUpload({
                id: '0199f6a0-0000-7000-8000-000000000099',
                filename: 'doc.txt',
                size: 5,
                contentType: 'text/plain',
              });
          }),
      );
    });

    await withServer(buildApp(), async (_server, port) => {
      const payload =
        '-----soba\r\n' +
        'Content-Disposition: form-data; name="file"; filename="doc.txt"\r\n' +
        'Content-Type: text/plain\r\n\r\n' +
        'hello\r\n' +
        '-----soba--\r\n';
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/files?submissionId=${SUBMISSION_ID}`,
        headers: {
          'content-type': 'multipart/form-data; boundary=---soba',
          'content-length': String(Buffer.byteLength(payload)),
        },
      });
      req.on('error', () => undefined);
      try {
        req.end(payload);
        await uploadStarted;
        expect(inFlightUploads()).toBe(1);

        req.destroy();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(inFlightUploads()).toBe(1);

        finishUpload();
        await waitFor(() => inFlightUploads() === 0);
        expect(inFlightUploads()).toBe(0);
      } finally {
        req.destroy();
      }
    });
  });

  it('frees every slot when stalled storage calls fail, so the next upload is stored rather than refused as busy', async () => {
    jest.spyOn(log, 'warn').mockImplementation(() => undefined);
    const unhandled = jest.spyOn(log, 'error').mockImplementation(() => undefined);
    const fail: Array<() => void> = [];
    mockUpload.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail.push(() => reject(new Error('storage request failed')));
        }),
    );

    await withServer(buildApp(), async (_server, port) => {
      const stalled = Array.from({ length: MAX_CONCURRENT }, () =>
        postMultipart(port, new http.Agent(), 'hello'),
      );
      await waitFor(() => fail.length === MAX_CONCURRENT);
      expect(inFlightUploads()).toBe(MAX_CONCURRENT);

      const busy = await request(buildApp())
        .post(`/files?submissionId=${SUBMISSION_ID}`)
        .attach('file', Buffer.from('hello'), 'doc.txt');
      expect(busy.body.code).toBe('upload_busy');

      for (const failUpload of fail) failUpload();
      const failed = await Promise.all(stalled);
      expect(failed.map((result) => result.status)).toEqual([500, 500]);
      expect(unhandled).toHaveBeenCalledTimes(MAX_CONCURRENT);
      expect(inFlightUploads()).toBe(0);

      mockUpload.mockResolvedValue({
        id: '0199f6a0-0000-7000-8000-000000000099',
        filename: 'doc.txt',
        size: 5,
        contentType: 'text/plain',
      });
      const next = await postMultipart(port, new http.Agent(), 'hello');
      expect(next.status).toBe(200);
      expect(inFlightUploads()).toBe(0);
    });
  });

  it('takes no slot when the client disconnects while access is being checked', async () => {
    let finishAccess!: () => void;
    const accessStarted = new Promise<void>((resolve) => {
      mockFindSubmitterSubmission.mockImplementation(
        () =>
          new Promise((resolveAccess) => {
            resolve();
            finishAccess = () => resolveAccess(storedSubmission());
          }),
      );
    });

    await withServer(buildApp(), async (_server, port) => {
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/files?submissionId=${SUBMISSION_ID}`,
        headers: {
          'content-type': 'multipart/form-data; boundary=---soba',
          'content-length': '500',
        },
      });
      req.on('error', () => undefined);
      try {
        req.write(
          '-----soba\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n',
        );
        await accessStarted;

        req.destroy();
        await new Promise((resolve) => setTimeout(resolve, 50));

        finishAccess();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(inFlightUploads()).toBe(0);
        expect(mockUpload).not.toHaveBeenCalled();
      } finally {
        req.destroy();
      }
    });
  });

  it('stores and links an allowed upload with no multipart submissionId and keeps the connection alive', async () => {
    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID.toUpperCase()}`)
      .set('Connection', 'keep-alive')
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(200);
    expect(res.headers.connection).toBe('keep-alive');
    expect(mockUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'ws1',
        actorId: 'u1',
        submissionId: SUBMISSION_ID,
        filename: 'doc.txt',
      }),
    );
    expect(inFlightUploads()).toBe(0);
  });

  it('stores and links an allowed upload when the multipart submissionId matches the query', async () => {
    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .set('Connection', 'keep-alive')
      .field('submissionId', SUBMISSION_ID.toUpperCase())
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(200);
    expect(res.headers.connection).toBe('keep-alive');
    expect(mockUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: SUBMISSION_ID,
        filename: 'doc.txt',
      }),
    );
    expect(inFlightUploads()).toBe(0);
  });

  it('streams the staged upload into the store', async () => {
    let stored = '';
    let stagedDuringStore: string[] = [];
    mockUpload.mockImplementation(async (params: { open: () => Readable; size: number }) => {
      stagedDuringStore = stagedUploads();
      stored = await readAll(params.open());
      return { id: '0199f6a0-0000-7000-8000-000000000099', filename: 'doc.txt', size: params.size };
    });
    slowTempRemoval();

    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .attach('file', Buffer.from('hello'), 'doc.txt');

    expect(res.status).toBe(200);
    expect(stagedDuringStore).toHaveLength(1);
    expect(stored).toBe('hello');
    expect(mockUpload).toHaveBeenCalledWith(expect.objectContaining({ size: 5 }));
    expect(stagedUploads()).toEqual([]);
  });

  it.each([
    { label: 'a blocked file type', name: 'run.exe', outcome: undefined, status: 415 },
    { label: 'an infected file', name: 'doc.txt', outcome: 'infected', status: 422 },
    {
      label: 'a file the scan could not check',
      name: 'doc.txt',
      outcome: 'scan-unavailable',
      status: 503,
    },
  ])('removes the staged upload after $label ($status)', async ({ name, outcome, status }) => {
    if (outcome) mockUpload.mockResolvedValue(outcome);
    slowTempRemoval();

    const res = await request(buildApp())
      .post(`/files?submissionId=${SUBMISSION_ID}`)
      .attach('file', Buffer.from('hello'), name);

    expect(res.status).toBe(status);
    expect(stagedUploads()).toEqual([]);
    expect(inFlightUploads()).toBe(0);
  });
});
