import net from 'node:net';
import type { ClamdEndpoint } from './instream';

const DAY_MS = 24 * 60 * 60 * 1000;
/** ClamAV publishes a new set most days. */
const MAX_AGE_DAYS = 3;

/**
 * clamd's version line, `ClamAV <engine>/<set>/<published, UTC>`. timeoutMs covers the whole exchange,
 * not each wait for data.
 */
export function clamdVersion({ host, port, timeoutMs }: ClamdEndpoint): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port, signal: AbortSignal.timeout(timeoutMs) });
    const reply: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => reply.push(chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      resolve(Buffer.concat(reply).toString('utf8').replaceAll('\0', '').trim());
    });
    socket.write('zVERSION\0');
  });
}

/**
 * What an operator should know about the age of clamd's signatures, or undefined when they are
 * recent. clamd leaves the set and date out of its version line when it has no daily signatures.
 */
export function signatureAgeProblem(version: string, now: number): string | undefined {
  const published = Date.parse(`${version.split('/')[2]} UTC`);
  if (Number.isNaN(published)) return 'ClamAV reports no date for its virus signatures';
  if (now - published <= MAX_AGE_DAYS * DAY_MS) return undefined;
  const day = new Date(published).toISOString().slice(0, 10);
  return `Virus signatures are from ${day}, more than ${MAX_AGE_DAYS} days ago`;
}
