import { once } from 'node:events';
import net, { type AddressInfo, type Socket } from 'node:net';

const int32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
};
const message = (type: string, body: Buffer): Buffer =>
  Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);

const READY = message('Z', Buffer.from('I'));
const GREETING = Buffer.concat([message('R', int32(0)), READY]);
const DONE = Buffer.concat([message('C', Buffer.from('SELECT 0\0')), READY]);
const TERMINATED = message(
  'E',
  Buffer.from('SFATAL\0C57P01\0Mterminating connection due to administrator command\0\0'),
);

/** What the server does with a statement: answer it, say nothing, or close the connection. */
type Reply = 'answer' | 'ignore' | 'drop' | 'terminate';

/**
 * A server that speaks enough of Postgres's protocol for node-pg to connect and run statements
 * without parameters. Every statement it answers returns no rows.
 */
export async function startFakePostgres() {
  const open = new Set<Socket>();
  const statements: string[] = [];
  const replies = new Map<string, Reply>();
  let connections = 0;

  const run = (socket: Socket, statement: string): void => {
    statements.push(statement);
    const reply = replies.get(statement) ?? 'answer';
    if (reply === 'answer') socket.write(DONE);
    if (reply === 'drop') socket.destroy();
    if (reply === 'terminate') socket.end(TERMINATED);
  };

  const server = net.createServer((socket) => {
    connections += 1;
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => undefined);
    let started = false;
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      // The startup message has no type byte.
      for (let lengthAt = started ? 1 : 0; pending.length >= lengthAt + 4; lengthAt = 1) {
        const end = lengthAt + pending.readInt32BE(lengthAt);
        if (pending.length < end) return;
        const type = started ? String.fromCharCode(pending[0]) : 'startup';
        const body = pending.subarray(lengthAt + 4, end);
        pending = pending.subarray(end);
        started = true;
        if (type === 'startup') socket.write(GREETING);
        if (type === 'Q') run(socket, body.subarray(0, -1).toString());
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  return {
    connectionString: `postgres://tester:secret@127.0.0.1:${port}/soba`,
    statements,
    connections: () => connections,
    replyTo: (statement: string, reply: Reply) => replies.set(statement, reply),
    /** Close every connection the way `pg_terminate_backend` does: a message, then the socket. */
    terminateAll: () => open.forEach((socket) => socket.end(TERMINATED)),
    /** Close every connection without a word, as a killed pooler does. */
    dropAll: () => open.forEach((socket) => socket.destroy()),
    stop: async () => {
      open.forEach((socket) => socket.destroy());
      server.close();
      await once(server, 'close');
    },
  };
}
