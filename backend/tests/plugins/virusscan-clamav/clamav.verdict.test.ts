import { createServer, type AddressInfo, type Socket } from 'node:net';
import { createEnvReader } from '../../../src/core/config/env';
import { createPluginConfigReaderFrom } from '../../../src/core/config/pluginConfig';
import { virusScanPluginDefinition } from '../../../src/plugins/virusscan-clamav';

type StreamHandler = (socket: Socket) => void;

const INSTREAM_PREFIX = 'zINSTREAM\0';
const CHUNK_HEADER_BYTES = 4;

interface FakeClamd {
  port: number;
  setHandler: (handler: StreamHandler) => void;
  close: () => Promise<void>;
}

/**
 * Fake clamd: answers PING with PONG, reads zINSTREAM chunks to the zero-length terminator,
 * then calls the active handler.
 */
async function startFakeClamd(): Promise<FakeClamd> {
  let onStream: StreamHandler = () => undefined;
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    let inStream = false;
    let handled = false;

    const drainStreamChunks = (): void => {
      while (buf.length >= CHUNK_HEADER_BYTES) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          handled = true;
          onStream(socket);
          return;
        }
        if (buf.length < CHUNK_HEADER_BYTES + len) return;
        buf = buf.subarray(CHUNK_HEADER_BYTES + len);
      }
    };

    socket.on('data', (chunk) => {
      if (handled) return;
      buf = Buffer.concat([buf, chunk]);

      if (!inStream) {
        if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'PING') {
          handled = true;
          socket.end('PONG');
          return;
        }
        if (buf.length < INSTREAM_PREFIX.length) return;
        if (buf.subarray(0, INSTREAM_PREFIX.length).toString('ascii') !== INSTREAM_PREFIX) {
          handled = true;
          socket.end();
          return;
        }
        buf = buf.subarray(INSTREAM_PREFIX.length);
        inStream = true;
      }

      drainStreamChunks();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    setHandler(handler: StreamHandler) {
      onStream = handler;
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function adapterForPort(port: number) {
  const source = {
    PLUGIN_VIRUSSCAN_CLAMAV_URL: `127.0.0.1:${port}`,
    PLUGIN_VIRUSSCAN_CLAMAV_TIMEOUT_MS: '2000',
  };
  const config = createPluginConfigReaderFrom(createEnvReader(source), 'virusscan-clamav');
  return virusScanPluginDefinition.createAdapter(config);
}

describe('virusscan-clamav verdicts', () => {
  let clamd: FakeClamd;

  beforeAll(async () => {
    clamd = await startFakeClamd();
  });

  afterAll(async () => {
    await clamd.close();
  });

  it('returns error when clamd closes without replying', async () => {
    clamd.setHandler((socket) => socket.end());

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res).toEqual({
      verdict: 'error',
      viruses: [],
      scannerCode: 'virusscan-clamav',
      message: 'ClamAV scan ended without a verdict (empty reply)',
    });
  });

  it('returns error with clamd reply on COMMAND READ TIMED OUT', async () => {
    clamd.setHandler((socket) => socket.end('COMMAND READ TIMED OUT\0'));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res.verdict).toBe('error');
    expect(res.viruses).toEqual([]);
    expect(res.scannerCode).toBe('virusscan-clamav');
    expect(res.message).toBe('ClamAV scan ended without a verdict: COMMAND READ TIMED OUT');
    expect(res.message).not.toContain('\0');
  });

  it('returns error with clamd reply when reply is unrecognised', async () => {
    clamd.setHandler((socket) => socket.end('UNEXPECTED STATUS\0'));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res.verdict).toBe('error');
    expect(res.viruses).toEqual([]);
    expect(res.scannerCode).toBe('virusscan-clamav');
    expect(res.message).toBe('ClamAV scan ended without a verdict: UNEXPECTED STATUS');
  });

  it('caps unrecognised clamd reply in error message at 200 characters', async () => {
    const longReply = 'X'.repeat(250);
    clamd.setHandler((socket) => socket.end(`${longReply}\0`));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res.verdict).toBe('error');
    expect(res.message).toBe(`ClamAV scan ended without a verdict: ${'X'.repeat(200)}`);
  });

  it('returns clean on stream: OK', async () => {
    clamd.setHandler((socket) => socket.end('stream: OK\0'));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res).toEqual({
      verdict: 'clean',
      viruses: [],
      scannerCode: 'virusscan-clamav',
    });
  });

  it('has no verdict for an OK cut short before its NUL', async () => {
    clamd.setHandler((socket) => socket.end('stream: OK'));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res).toMatchObject({
      verdict: 'error',
      message: 'ClamAV scan ended without a verdict: stream: OK',
    });
  });

  it('returns infected with virus name on FOUND reply', async () => {
    clamd.setHandler((socket) => socket.end('stream: Win.Test.EICAR_HDB-1 FOUND\0'));

    const res = await adapterForPort(clamd.port).scanBuffer(Buffer.from('payload'));

    expect(res).toEqual({
      verdict: 'infected',
      viruses: ['Win.Test.EICAR_HDB-1'],
      scannerCode: 'virusscan-clamav',
    });
  });
});
