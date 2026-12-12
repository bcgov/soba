import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { createEnvReader } from '../../../src/core/config/env';
import { createPluginConfigReaderFrom } from '../../../src/core/config/pluginConfig';
import { virusScanPluginDefinition } from '../../../src/plugins/virusscan-clamav';
import { signatureAgeProblem } from '../../../src/plugins/virusscan-clamav/version';

const DAY_MS = 24 * 60 * 60 * 1000;

/** clamd's version line, with signatures published `days` ago, dated as clamd dates them. */
function versionLine(days: number): string {
  const [weekday, day, month, year, time] = new Date(Date.now() - days * DAY_MS)
    .toUTCString()
    .replace(',', '')
    .split(' ');
  return `ClamAV 1.4.6/28209/${weekday} ${month} ${day} ${time} ${year}`;
}

describe('signatureAgeProblem', () => {
  const version = 'ClamAV 1.4.6/28209/Sat Dec 12 06:27:29 2026';
  const published = Date.UTC(2026, 11, 12, 6, 27, 29);

  it('reads the date as UTC and allows exactly three days', () => {
    expect(signatureAgeProblem(version, published + 3 * DAY_MS)).toBeUndefined();
    expect(signatureAgeProblem(version, published + 3 * DAY_MS + 1)).toBe(
      'Virus signatures are from 2026-12-12, more than 3 days ago',
    );
  });

  it('reads a day of the month padded with a space', () => {
    const padded = 'ClamAV 1.4.6/28200/Thu Dec  3 06:27:29 2026';

    expect(signatureAgeProblem(padded, published)).toContain('from 2026-12-03');
  });
});

describe('virusscan-clamav readiness', () => {
  let server: Server;
  const sockets = new Set<Socket>();

  async function adapterFor(onCommand: (socket: Socket, command: string) => void) {
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('data', (chunk: Buffer) => onCommand(socket, chunk.toString('ascii')));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const env = createEnvReader({
      PLUGIN_VIRUSSCAN_CLAMAV_URL: `127.0.0.1:${(server.address() as AddressInfo).port}`,
      PLUGIN_VIRUSSCAN_CLAMAV_TIMEOUT_MS: '200',
    });
    return virusScanPluginDefinition.createAdapter(
      createPluginConfigReaderFrom(env, 'virusscan-clamav'),
    );
  }

  const answering = (line: string) => (socket: Socket, command: string) =>
    socket.end(command === 'zVERSION\0' ? `${line}\0` : 'UNKNOWN COMMAND\0');

  afterEach(async () => {
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('is ready with nothing to say when the signatures are recent', async () => {
    const adapter = await adapterFor(answering(versionLine(1)));

    await expect(adapter.readinessCheck?.()).resolves.toEqual({ ok: true });
  });

  it('stays ready but says so when the signatures are old', async () => {
    const adapter = await adapterFor(answering(versionLine(10)));

    await expect(adapter.readinessCheck?.()).resolves.toEqual({
      ok: true,
      message: expect.stringMatching(
        /^Virus signatures are from \d{4}-\d\d-\d\d, more than 3 days/,
      ),
    });
  });

  it('says so when clamd has no daily signatures to date', async () => {
    const adapter = await adapterFor(answering('ClamAV 1.4.6'));

    await expect(adapter.readinessCheck?.()).resolves.toEqual({
      ok: true,
      message: 'ClamAV reports no date for its virus signatures',
    });
  });

  it('is not ready when clamd accepts the connection but never answers', async () => {
    const adapter = await adapterFor(() => undefined);

    await expect(adapter.readinessCheck?.()).resolves.toEqual({
      ok: false,
      message: 'ClamAV did not answer',
    });
  });

  it('is not ready when clamd is still sending its answer at the timeout', async () => {
    const line = `${versionLine(1)}\0`;
    const adapter = await adapterFor((socket) => {
      let sent = 0;
      const timer = setInterval(() => {
        socket.write(line.charAt(sent));
        sent += 1;
        if (sent < line.length) return;
        clearInterval(timer);
        socket.end();
      }, 20);
      socket.on('close', () => clearInterval(timer));
    });

    await expect(adapter.readinessCheck?.()).resolves.toEqual({
      ok: false,
      message: 'ClamAV did not answer',
    });
  });

  it('does not give out the address of a clamd it cannot reach', async () => {
    const adapter = await adapterFor(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));

    await expect(adapter.readinessCheck?.()).resolves.toEqual({
      ok: false,
      message: 'ClamAV did not answer',
    });
  });
});
