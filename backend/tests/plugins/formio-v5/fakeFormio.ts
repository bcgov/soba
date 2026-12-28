import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the server refuses a token with, as Form.io 4.11 words it. */
export const TOKEN_REFUSALS = {
  expired: [440, 'Token Expired'],
  noUser: [401, 'Unauthorized'],
  badToken: [400, 'Bad Token'],
} as const;

export interface FakeRequest {
  method: string;
  path: string;
  token: string | undefined;
  body: string;
}

type Answer = readonly [status: number, body: string];

/**
 * A local HTTP server with Form.io's token rules: every login gives a new token, and a request is
 * answered only with a token that is still valid. A request without one gets a 401.
 */
export class FakeFormio {
  baseUrl = '';
  /** Requests other than logins, in the order they arrived. */
  requests: FakeRequest[] = [];
  logins: string[] = [];
  /** How a token that is not valid is refused. */
  refusal: Answer = TOKEN_REFUSALS.expired;
  /** Answers a login instead of giving a token; undefined gives one. A promise holds the login. */
  onLogin: (path: string) => Answer | undefined | Promise<Answer | undefined> = () => undefined;
  /** Awaited before a refusal is sent. */
  refusalGate: Promise<void> = Promise.resolve();
  /** Answers a request whose token is valid. */
  onRequest: (request: FakeRequest) => Answer = () => [200, '[]'];
  /** False gives tokens the server then refuses. */
  honourNewTokens = true;

  private readonly valid = new Set<string>();
  private issued = 0;
  private readonly server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => void this.answer(req, res, body));
  });

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Every token given so far stops being valid. */
  expireTokens(): void {
    this.valid.clear();
  }

  private async answer(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: string,
  ): Promise<void> {
    const path = req.url ?? '';
    if (path.endsWith('/login')) {
      this.logins.push(path);
      const refused = await this.onLogin(path);
      if (refused) {
        res.writeHead(refused[0]).end(refused[1]);
        return;
      }
      this.issued += 1;
      const token = `token-${this.issued}`;
      if (this.honourNewTokens) this.valid.add(token);
      res.writeHead(200, { 'x-jwt-token': token }).end('{}');
      return;
    }
    const token = req.headers['x-jwt-token'] as string | undefined;
    const request = { method: req.method ?? '', path, token, body };
    this.requests.push(request);
    if (token === undefined || !this.valid.has(token)) {
      const [status, text] = token === undefined ? TOKEN_REFUSALS.noUser : this.refusal;
      await this.refusalGate;
      res.writeHead(status).end(text);
      return;
    }
    const [status, text] = this.onRequest(request);
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(text);
  }
}
