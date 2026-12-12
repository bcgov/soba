import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// The record write is stubbed at the repo; storage, temp files and streams are real.
const mockCreateFileRecord = jest.fn();
jest.mock('../../../src/core/db/repos/fileRepo', () => ({
  createFileRecord: (...args: unknown[]) => mockCreateFileRecord(...args),
}));
jest.mock('../../../src/core/db/repos/featureRepo', () => ({
  isFeatureEnabledCached: jest.fn(),
}));
const mockScanner = jest.fn();
jest.mock('../../../src/core/integrations/plugins/PluginRegistry', () => ({
  ...jest.requireActual('../../../src/core/integrations/plugins/PluginRegistry'),
  getVirusScanAdapter: () => mockScanner(),
}));

import { fileStore, type StagedFileInput } from '../../../src/core/services/fileStore';
import { getStorageAdapter } from '../../../src/core/integrations/plugins/PluginRegistry';
import { isFeatureEnabledCached } from '../../../src/core/db/repos/featureRepo';
import { createDiskTempStorageAdapter } from '../../../src/core/integrations/temp-storage/diskTempStorage';
import type {
  ScanVerdict,
  VirusScanAdapter,
} from '../../../src/core/integrations/virus-scan/VirusScanAdapter';
import { virusScanPluginDefinition as noopScanner } from '../../../src/plugins/virusscan-noop';
import { createPluginConfigReader } from '../../../src/core/config/pluginConfig';

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-store-put-'));
process.env.STORAGE_PROFILES = 'putdisk';
process.env.STORAGE_PROFILE_PUTDISK_BACKEND = 'storage-local';
process.env.STORAGE_PROFILE_PUTDISK_BASE_PATH = storeDir;

const tempDir = path.join(os.tmpdir(), `file-store-put-temp-${process.pid}`);
const temp = createDiskTempStorageAdapter(tempDir);
const CONTENT = 'staged upload bytes';

const featureEnabled = jest.mocked(isFeatureEnabledCached);

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function storedFiles(dir = storeDir): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? storedFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    );
}

/** A scanner that reads its whole stream, records what it read, and answers `verdict`. */
function readingScanner(verdict: ScanVerdict, seen: string[]): VirusScanAdapter {
  const fail = (): never => {
    throw new Error('not used');
  };
  return {
    scanStream: async (stream) => {
      seen.push(await readAll(stream));
      return {
        verdict,
        viruses: verdict === 'infected' ? ['Eicar-Test'] : [],
        scannerCode: 'test',
      };
    },
    scanBuffer: fail,
    scanFile: fail,
    ping: async () => true,
  };
}

describe('fileStore.put with a staged file', () => {
  let opened: Readable[];
  let input: StagedFileInput;

  beforeEach(async () => {
    jest.clearAllMocks();
    fs.rmSync(storeDir, { recursive: true, force: true });
    fs.mkdirSync(storeDir, { recursive: true });
    const staged = await temp.write(Buffer.from(CONTENT), { prefix: 'upload' });
    opened = [];
    input = {
      workspaceId: 'ws1',
      actorId: 'actor1',
      profile: 'putdisk',
      prefix: 'attachments',
      filename: 'a.txt',
      contentType: 'text/plain',
      size: CONTENT.length,
      open: () => {
        const stream = temp.createReadStream(staged);
        opened.push(stream);
        return stream;
      },
    };
    mockCreateFileRecord.mockImplementation(async (row: { backendRef: string }) => ({
      id: 'file-1',
      ...row,
    }));
    featureEnabled.mockResolvedValue(true);
  });

  afterAll(() => {
    fs.rmSync(storeDir, { recursive: true, force: true });
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('gives the scan and the store a stream each, stores the bytes, and closes both', async () => {
    const scanned: string[] = [];
    mockScanner.mockReturnValue(readingScanner('clean', scanned));

    const record = await fileStore.put(input, jest.fn());

    expect(record).toEqual(expect.objectContaining({ id: 'file-1', size: CONTENT.length }));
    expect(scanned).toEqual([CONTENT]);
    expect(opened).toHaveLength(2);
    expect(opened.every((stream) => stream.destroyed)).toBe(true);
    const [stored] = storedFiles();
    expect(fs.readFileSync(stored, 'utf8')).toBe(CONTENT);
  });

  it("closes a scanner's stream it never read, as the noop scanner's", async () => {
    mockScanner.mockReturnValue(
      noopScanner.createAdapter(createPluginConfigReader(noopScanner.code)),
    );

    await fileStore.put(input, jest.fn());

    expect(opened).toHaveLength(2);
    expect(opened.every((stream) => stream.destroyed)).toBe(true);
    expect(storedFiles()).toHaveLength(1);
  });

  it('never stores an infected file', async () => {
    const scanned: string[] = [];
    mockScanner.mockReturnValue(readingScanner('infected', scanned));

    await expect(fileStore.put(input, jest.fn())).resolves.toBe('infected');

    expect(scanned).toEqual([CONTENT]);
    expect(opened).toHaveLength(1);
    expect(opened[0].destroyed).toBe(true);
    expect(storedFiles()).toEqual([]);
    expect(mockCreateFileRecord).not.toHaveBeenCalled();
  });

  it('stores nothing when the scanner fails, and closes its stream', async () => {
    mockScanner.mockReturnValue({
      ...readingScanner('clean', []),
      scanStream: async () => {
        throw new Error('clamd went away');
      },
    });

    await expect(fileStore.put(input, jest.fn())).resolves.toBe('scan-unavailable');

    expect(opened).toHaveLength(1);
    expect(opened[0].destroyed).toBe(true);
    expect(storedFiles()).toEqual([]);
  });

  it('deletes the stored bytes when the row write fails', async () => {
    mockScanner.mockReturnValue(readingScanner('clean', []));
    mockCreateFileRecord.mockRejectedValue(new Error('row write failed'));

    await expect(fileStore.put(input, jest.fn())).rejects.toThrow('row write failed');

    expect(storedFiles()).toEqual([]);
    expect(opened.every((stream) => stream.destroyed)).toBe(true);
  });

  it('destroys every stream the store opened, read or not, when the store fails', async () => {
    mockScanner.mockReturnValue(readingScanner('clean', []));
    jest
      .spyOn(getStorageAdapter('putdisk'), 'uploadFile')
      .mockImplementationOnce(async (upload) => {
        upload.open?.();
        upload.open?.();
        throw new Error('store failed');
      });

    await expect(fileStore.put(input, jest.fn())).rejects.toThrow('store failed');

    expect(opened).toHaveLength(3);
    expect(opened.every((stream) => stream.destroyed)).toBe(true);
    expect(storedFiles()).toEqual([]);
  });

  it('fails the scan, without crashing, when the staged file cannot be opened', async () => {
    // A scanner that never settles, as one left waiting on a stream already gone.
    mockScanner.mockReturnValue({
      ...readingScanner('clean', []),
      scanStream: () => new Promise(() => undefined),
    });
    const missing: StagedFileInput = {
      ...input,
      open: () => fs.createReadStream(path.join(tempDir, 'upload-missing')),
    };

    await expect(fileStore.put(missing, jest.fn())).resolves.toBe('scan-unavailable');

    expect(storedFiles()).toEqual([]);
  });

  it('fails the store, without crashing, when the staged file cannot be opened', async () => {
    featureEnabled.mockResolvedValue(false);
    // An adapter that opens and then awaits before it reads, as storage-s3 looks up the region.
    jest
      .spyOn(getStorageAdapter('putdisk'), 'uploadFile')
      .mockImplementationOnce(async (upload) => {
        const stream = upload.open?.();
        await new Promise((resolve) => setTimeout(resolve, 20));
        await pipeline(stream as Readable, new PassThrough().resume());
        throw new Error('not reached');
      });
    const missing: StagedFileInput = {
      ...input,
      open: () => fs.createReadStream(path.join(tempDir, 'upload-missing')),
    };

    await expect(fileStore.put(missing, jest.fn())).rejects.toMatchObject({ code: 'ENOENT' });

    expect(storedFiles()).toEqual([]);
    expect(mockCreateFileRecord).not.toHaveBeenCalled();
  });

  it('opens one stream, for the store, when the antivirus feature is off', async () => {
    featureEnabled.mockResolvedValue(false);

    await fileStore.put(input, jest.fn());

    expect(mockScanner).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
    expect(opened[0].destroyed).toBe(true);
    expect(storedFiles()).toHaveLength(1);
  });
});
