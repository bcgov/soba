import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createEnvReader } from '../../../src/core/config/env';
import { createPluginConfigReaderFrom } from '../../../src/core/config/pluginConfig';
import { virusScanPluginDefinition } from '../../../src/plugins/virusscan-clamav';

const MIB = 1024 * 1024;

interface Received {
  command: string;
  lengths: number[];
  payload: Buffer;
}

/**
 * Reads one INSTREAM request: the command, then length-framed chunks to the zero length. Resolves
 * with what arrived, or with what had arrived when the client closed.
 */
function readInstream(socket: Socket): Promise<Received> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const received: Received = { command: '', lengths: [], payload: Buffer.alloc(0) };
    const parts: Buffer[] = [];
    const done = () => {
      received.payload = Buffer.concat(parts);
      resolve(received);
    };
    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (!received.command) {
        const end = buf.indexOf(0);
        if (end === -1) return;
        received.command = buf.subarray(0, end + 1).toString('ascii');
        buf = buf.subarray(end + 1);
      }
      while (buf.length >= 4) {
        const length = buf.readUInt32BE(0);
        if (length === 0) {
          done();
          return;
        }
        if (buf.length < 4 + length) return;
        received.lengths.push(length);
        parts.push(buf.subarray(4, 4 + length));
        buf = buf.subarray(4 + length);
      }
    });
    socket.on('close', done);
  });
}

/** A source of `total` bytes made as it is read, counting how many have been read. */
function countingSource(total: number): { stream: Readable; pulled: () => number } {
  let pulled = 0;
  const stream = new Readable({
    read() {
      if (pulled >= total) {
        this.push(null);
        return;
      }
      const chunk = Buffer.alloc(Math.min(64 * 1024, total - pulled), 'a');
      pulled += chunk.length;
      this.push(chunk);
    },
  });
  return { stream, pulled: () => pulled };
}

describe('virusscan-clamav INSTREAM client', () => {
  let server: Server;
  const sockets = new Set<Socket>();

  async function clamd(onConnection: (socket: Socket) => void): Promise<number> {
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      onConnection(socket);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  }

  function adapterFor(port: number, timeoutMs = 2000) {
    const env = createEnvReader({
      PLUGIN_VIRUSSCAN_CLAMAV_URL: `127.0.0.1:${port}`,
      PLUGIN_VIRUSSCAN_CLAMAV_TIMEOUT_MS: String(timeoutMs),
    });
    return virusScanPluginDefinition.createAdapter(
      createPluginConfigReaderFrom(env, 'virusscan-clamav'),
    );
  }

  afterEach(async () => {
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends the command, each chunk framed with its length, then a zero length', async () => {
    let received: Promise<Received> = Promise.resolve({
      command: '',
      lengths: [],
      payload: Buffer.alloc(0),
    });
    const port = await clamd((socket) => {
      received = readInstream(socket);
      void received.then(() => socket.end('stream: OK\0'));
    });

    const res = await adapterFor(port).scanStream(
      Readable.from([Buffer.from('abc'), Buffer.alloc(0), Buffer.from('defg')]),
    );

    expect(res.verdict).toBe('clean');
    const { command, lengths, payload } = await received;
    expect(command).toBe('zINSTREAM\0');
    expect(lengths).toEqual([3, 4]);
    expect(payload.toString()).toBe('abcdefg');
  });

  it('scans an empty stream: the command still goes first', async () => {
    let received: Promise<Received> = Promise.resolve({
      command: '',
      lengths: [],
      payload: Buffer.alloc(0),
    });
    const port = await clamd((socket) => {
      received = readInstream(socket);
      void received.then(() => socket.end('stream: OK\0'));
    });

    const res = await adapterFor(port).scanStream(Readable.from([]));

    expect(res.verdict).toBe('clean');
    expect(await received).toEqual({
      command: 'zINSTREAM\0',
      lengths: [],
      payload: Buffer.alloc(0),
    });
  });

  it('has no verdict when clamd answers before the whole stream is sent', async () => {
    const port = await clamd((socket) => {
      socket.once('data', () => socket.end('INSTREAM size limit exceeded. ERROR\0'));
    });

    const res = await adapterFor(port).scanStream(countingSource(64 * MIB).stream);

    expect(res).toEqual({
      verdict: 'error',
      viruses: [],
      scannerCode: 'virusscan-clamav',
      message: 'ClamAV scan ended without a verdict: INSTREAM size limit exceeded. ERROR',
    });
  });

  it('is never clean when clamd says OK before the whole stream is sent', async () => {
    const port = await clamd((socket) => {
      socket.once('data', () => socket.end('stream: OK\0'));
    });

    const res = await adapterFor(port).scanStream(countingSource(64 * MIB).stream);

    expect(res).toMatchObject({ verdict: 'error' });
  });

  it('is never clean when clamd says OK with most of a one-chunk buffer still unsent', async () => {
    const port = await clamd((socket) => {
      socket.once('data', () => {
        socket.pause();
        socket.end('stream: OK\0');
      });
    });

    const res = await adapterFor(port).scanBuffer(Buffer.alloc(32 * MIB, 'a'));

    expect(res).toMatchObject({
      verdict: 'error',
      message: 'ClamAV scan ended without a verdict: stream: OK',
    });
  });

  it.each([
    {
      label: 'drained',
      read: async (stream: Readable) => {
        for await (const chunk of stream) void chunk;
      },
    },
    {
      label: 'partly read',
      read: async (stream: Readable) => {
        await once(stream, 'readable');
        stream.read();
      },
    },
  ])(
    'refuses a stream already $label, of which only the rest would be scanned',
    async ({ read }) => {
      let connections = 0;
      const port = await clamd((socket) => {
        connections += 1;
        void readInstream(socket).then(() => socket.end('stream: OK\0'));
      });
      const stream = Readable.from([Buffer.from('X5O!P%@AP'), Buffer.from('rest')]);
      await read(stream);

      const res = await adapterFor(port).scanStream(stream);

      expect(res).toMatchObject({
        verdict: 'error',
        message: 'The stream was read before the scan',
      });
      expect(connections).toBe(0);
    },
  );

  it('is never clean when the stream fails while it is sent', async () => {
    const port = await clamd((socket) => {
      void readInstream(socket).then(() => socket.end('stream: OK\0'));
    });
    let reads = 0;
    const failing = new Readable({
      read() {
        reads += 1;
        if (reads === 1) this.push(Buffer.alloc(1024));
        else this.destroy(new Error('disk read failed'));
      },
    });

    const res = await adapterFor(port).scanStream(failing);

    expect(res).toMatchObject({ verdict: 'error', message: 'disk read failed' });
  });

  it('fails when clamd sends nothing within the timeout', async () => {
    const port = await clamd(() => undefined);

    const start = Date.now();
    const res = await adapterFor(port, 300).scanBuffer(Buffer.from('payload'));

    expect(res).toMatchObject({ verdict: 'error', message: 'ClamAV sent nothing for 300 ms' });
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('reads the stream no faster than clamd takes it', async () => {
    const port = await clamd((socket) => socket.pause());
    const source = countingSource(256 * MIB);

    const scan = adapterFor(port, 5000).scanStream(source.stream);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const pulled = source.pulled();
    sockets.forEach((socket) => socket.destroy());

    expect(pulled).toBeLessThan(32 * MIB);
    await expect(scan).resolves.toMatchObject({ verdict: 'error' });
  });
});
