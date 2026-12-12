import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import request from 'supertest';
import {
  checkedFileName,
  getStagedUpload,
  parseUpload,
  parseUploadToTemp,
} from '../../../src/core/middleware/parseUpload';
import { coreErrorHandler } from '../../../src/core/middleware/errorHandler';
import { createDiskTempStorageAdapter } from '../../../src/core/integrations/temp-storage/diskTempStorage';
import type { TempStorageAdapter } from '../../../src/core/integrations/temp-storage/TempStorageAdapter';

function uploadApp(): express.Express {
  const app = express();
  app.post('/upload', parseUpload(4), (req, res) => {
    const files = (req as express.Request & { files?: { originalname: string }[] }).files ?? [];
    res.json({ files: files.map((f) => f.originalname), submissionId: req.body?.submissionId });
  });
  app.use(coreErrorHandler);
  return app;
}

const MALFORMED = { error: 'Malformed multipart body', code: 'upload_invalid' };

describe('checkedFileName', () => {
  it('passes a name of up to 255 bytes', () => {
    const name = `${'\u00e9'.repeat(125)}.pdf`; // 250 + 4 bytes
    expect(checkedFileName(name)).toBe(name);
  });

  it('refuses a longer name with 400', () => {
    expect(() => checkedFileName(`${'a'.repeat(252)}.pdf`)).toThrow(
      expect.objectContaining({
        message: 'File name is longer than 255 bytes',
        code: 'upload_invalid',
      }),
    );
  });
});

describe('parseUpload', () => {
  const app = uploadApp();

  it('parses a file under any field name, with the form fields', async () => {
    const res = await request(app)
      .post('/upload')
      .field('submissionId', 'sub1')
      .attach('anyKey', Buffer.from('abc'), 'a.txt');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: ['a.txt'], submissionId: 'sub1' });
  });

  it('keeps a UTF-8 filename intact', async () => {
    const res = await request(app)
      .post('/upload')
      .attach('file', Buffer.from('ab'), 'r\u00e9sum\u00e9.txt');
    expect(res.status).toBe(200);
    expect(res.body.files).toEqual(['r\u00e9sum\u00e9.txt']);
  });

  it('passes a request that is not multipart through unparsed', async () => {
    const res = await request(app).post('/upload').send({ submissionId: 'sub1' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: [] });
  });

  it('returns 413 for a file over the size limit', async () => {
    const res = await request(app)
      .post('/upload')
      .attach('file', Buffer.from('too many bytes'), 'big.txt');
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'File too large', code: 'file_too_large' });
  });

  it('returns 400 for any other multer limit, such as a second file', async () => {
    const res = await request(app)
      .post('/upload')
      .attach('first', Buffer.from('a'), 'a.txt')
      .attach('second', Buffer.from('b'), 'b.txt');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Too many files', code: 'upload_invalid' });
  });

  it('returns 400 for more text fields than the parser allows', async () => {
    let req = request(app).post('/upload');
    for (let i = 0; i < 21; i++) req = req.field(`f${i}`, 'x');
    const res = await req.attach('file', Buffer.from('a'), 'a.txt');
    expect(res.status).toBe(400);
  });

  it('returns 400 for a text field over the size limit', async () => {
    const res = await request(app)
      .post('/upload')
      .field('submissionId', 'x'.repeat(64 * 1024 + 1))
      .attach('file', Buffer.from('a'), 'a.txt');
    expect(res.status).toBe(400);
  });

  it('returns 400 for a multipart body with no boundary', async () => {
    const res = await request(app)
      .post('/upload')
      .set('Content-Type', 'multipart/form-data')
      .send('not multipart');
    expect(res.status).toBe(400);
    expect(res.body).toEqual(MALFORMED);
  });

  it('returns 400 for a truncated multipart body', async () => {
    const res = await request(app)
      .post('/upload')
      .set('Content-Type', 'multipart/form-data; boundary=XYZ')
      .send('--XYZ\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nab');
    expect(res.status).toBe(400);
    expect(res.body).toEqual(MALFORMED);
  });
});

describe('parseUploadToTemp', () => {
  let base: string;
  let temp: TempStorageAdapter;
  let reached: boolean;

  const staged = (): string[] => (fs.existsSync(base) ? fs.readdirSync(base) : []);

  async function waitFor(check: () => boolean): Promise<void> {
    const deadline = Date.now() + 2000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  function stagingApp(maxFileBytes: number, adapter: () => TempStorageAdapter = () => temp) {
    const app = express();
    app.post('/upload', parseUploadToTemp(maxFileBytes, adapter), (req, res) => {
      reached = true;
      const file = getStagedUpload(req);
      res.json({
        originalname: file.originalname,
        size: file.size,
        name: path.basename(file.staged.path),
        content: fs.readFileSync(file.staged.path, 'utf8'),
        submissionId: req.body?.submissionId,
      });
    });
    app.use(coreErrorHandler);
    return app;
  }

  beforeEach(() => {
    base = path.join(os.tmpdir(), `soba-parse-upload-${process.pid}-${Date.now()}`);
    temp = createDiskTempStorageAdapter(base);
    reached = false;
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('writes the file under the upload prefix with its size, and parses the fields', async () => {
    const res = await request(stagingApp(16))
      .post('/upload')
      .field('submissionId', 'sub1')
      .attach('file', Buffer.from('twelve bytes'), 'a.txt');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      originalname: 'a.txt',
      size: 12,
      name: expect.stringMatching(/^upload-[0-9a-f-]{36}$/),
      content: 'twelve bytes',
      submissionId: 'sub1',
    });
    expect(staged()).toEqual([res.body.name]);
  });

  it('returns 413 for a file over the size limit and leaves nothing', async () => {
    const res = await request(stagingApp(4))
      .post('/upload')
      .attach('file', Buffer.from('too many bytes'), 'big.txt');

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'File too large', code: 'file_too_large' });
    expect(reached).toBe(false);
    expect(staged()).toEqual([]);
  });

  it('leaves nothing when the client drops in the middle of the file', async () => {
    const server = stagingApp(1024 * 1024).listen(0);
    try {
      await once(server, 'listening');
      const socket = net.connect((server.address() as AddressInfo).port, '127.0.0.1');
      await once(socket, 'connect');
      socket.write(
        [
          'POST /upload HTTP/1.1',
          'Host: localhost',
          'Content-Type: multipart/form-data; boundary=XYZ',
          'Content-Length: 100000',
          '',
          '--XYZ',
          'Content-Disposition: form-data; name="file"; filename="a.txt"',
          '',
          'a'.repeat(1000),
        ].join('\r\n'),
      );
      await waitFor(() => staged().length === 1);
      socket.destroy();
      await waitFor(() => staged().length === 0);
      expect(reached).toBe(false);
    } finally {
      server.close();
    }
  });

  it('returns 500 rather than 400 when temp storage cannot write the file, and leaves nothing', async () => {
    const unwritable: TempStorageAdapter = {
      ...createDiskTempStorageAdapter(base),
      reserve: () => ({ id: 'x', path: path.join(base, 'missing', 'upload-x') }),
    };
    fs.mkdirSync(base, { recursive: true });

    const res = await request(stagingApp(16, () => unwritable))
      .post('/upload')
      .attach('file', Buffer.from('abc'), 'a.txt');

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('internal_error');
    expect(reached).toBe(false);
    expect(staged()).toEqual([]);
  });

  it('returns 500 when temp storage is unavailable', async () => {
    const res = await request(
      stagingApp(16, () => {
        throw new Error('no temp storage plugin');
      }),
    )
      .post('/upload')
      .attach('file', Buffer.from('abc'), 'a.txt');

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('internal_error');
    expect(reached).toBe(false);
  });
});
