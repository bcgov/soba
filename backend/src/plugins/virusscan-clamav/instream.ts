import net from 'node:net';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface ClamdEndpoint {
  host: string;
  port: number;
  /** Longest the connection may send or receive nothing before it fails. */
  timeoutMs: number;
}

/** clamd's reply, and whether the source ended and the terminator was queued after it. */
export interface InstreamReply {
  reply: string;
  sent: boolean;
}

const COMMAND = 'zINSTREAM\0';
const LENGTH_BYTES = 4;

/**
 * Frames each chunk with its length, as INSTREAM takes it, and ends with a zero length. An empty
 * chunk is dropped: clamd would read its zero length as the end.
 */
function framer(onSent: () => void): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (chunk.length === 0) {
        done();
        return;
      }
      const length = Buffer.alloc(LENGTH_BYTES);
      length.writeUInt32BE(chunk.length);
      this.push(length);
      done(null, chunk);
    },
    flush(done) {
      onSent();
      done(null, Buffer.alloc(LENGTH_BYTES));
    },
  });
}

/**
 * Send `source` to clamd with INSTREAM and read its reply to the end of the connection. The
 * command goes first, so an empty stream is scanned too, and the stream is read only as fast as
 * clamd takes it. Rejects a stream already read, of which only the rest would be scanned, and
 * rejects when the connection or the source fails before clamd replies.
 */
export function instreamScan(endpoint: ClamdEndpoint, source: Readable): Promise<InstreamReply> {
  return new Promise((resolve, reject) => {
    if (source.readableDidRead || source.readableEnded || source.destroyed) {
      reject(new Error('The stream was read before the scan'));
      return;
    }
    const socket = net.connect(endpoint.port, endpoint.host);
    const reply: Buffer[] = [];
    let sent = false;
    let failure: Error | undefined;

    socket.setTimeout(endpoint.timeoutMs, () => {
      socket.destroy(new Error(`ClamAV sent nothing for ${endpoint.timeoutMs} ms`));
    });
    socket.on('data', (chunk: Buffer) => reply.push(chunk));
    // clamd closes the connection once it has replied, so a write refused then does not hide a reply
    // already read.
    socket.on('error', (err) => {
      failure ??= err;
    });
    socket.on('end', () => socket.destroy());
    socket.on('close', () => {
      if (reply.length > 0) resolve({ reply: Buffer.concat(reply).toString('utf8'), sent });
      else if (failure) reject(failure);
      else resolve({ reply: '', sent });
    });
    socket.write(COMMAND);
    pipeline(
      source,
      framer(() => {
        sent = true;
      }),
      socket,
      { end: false },
    ).catch((err: Error) => {
      failure ??= err;
      socket.destroy();
    });
  });
}
