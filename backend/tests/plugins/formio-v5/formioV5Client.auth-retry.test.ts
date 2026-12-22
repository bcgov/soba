import {
  FormioAuthError,
  FormioCommunityEditionAPIv5Client,
} from '../../../src/plugins/formio-v5/formioV5Client';
import { FakeFormio, TOKEN_REFUSALS } from './fakeFormio';

describe('FormioCommunityEditionAPIv5Client 440 recovery', () => {
  const baseUrl = 'http://formio.test';
  const origFetch = global.fetch;

  afterEach(() => {
    global.fetch = origFetch;
    jest.restoreAllMocks();
  });

  it('re-logs in and retries once when admin JWT returns 440', async () => {
    const client = new FormioCommunityEditionAPIv5Client({
      baseUrl,
      username: 'admin@test',
      password: 'secret',
    });
    (client as unknown as { token: string | null }).token = 'stale-jwt';

    const loginHeaders = new Headers();
    loginHeaders.set('x-jwt-token', 'fresh-jwt');

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 440,
        text: () => Promise.resolve('Token expired'),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: loginHeaders,
        text: () => Promise.resolve(''),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify([{ _id: 'form1', title: 'One' }])),
      } as Response);

    const forms = await client.loadForms();
    expect(forms).toEqual([{ _id: 'form1', title: 'One' }]);

    expect(jest.mocked(global.fetch)).toHaveBeenCalledTimes(3);
    const urls = jest.mocked(global.fetch).mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toBe(`${baseUrl}/form`);
    expect(urls[1]).toBe(`${baseUrl}/admin/login`);
    expect(urls[2]).toBe(`${baseUrl}/form`);
  });

  it('fails after one re-login when the retry is also refused with 440', async () => {
    const client = new FormioCommunityEditionAPIv5Client({
      baseUrl,
      username: 'admin@test',
      password: 'secret',
    });
    (client as unknown as { token: string | null }).token = 'stale-jwt';

    const loginHeaders = new Headers();
    loginHeaders.set('x-jwt-token', 'fresh-jwt');
    const expired = {
      ok: false,
      status: 440,
      text: () => Promise.resolve('Token expired'),
    } as Response;

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: loginHeaders,
        text: () => Promise.resolve(''),
      } as Response)
      .mockResolvedValueOnce(expired);

    const refused = client.loadForms();
    await expect(refused).rejects.toBeInstanceOf(FormioAuthError);
    await expect(refused).rejects.toMatchObject({ cause: { status: 440 } });
    expect(jest.mocked(global.fetch)).toHaveBeenCalledTimes(3);
  });
});

describe('FormioCommunityEditionAPIv5Client session against a server', () => {
  const PASSWORD = 'do-not-print-me';
  let formio: FakeFormio;

  beforeEach(async () => {
    formio = new FakeFormio();
    await formio.start();
  });

  afterEach(() => formio.stop());

  const newClient = (timeoutMs?: number) =>
    new FormioCommunityEditionAPIv5Client({
      baseUrl: formio.baseUrl,
      username: 'admin@test',
      password: PASSWORD,
      timeoutMs,
    });

  /** A client whose token the server no longer accepts; the login that gave it is not counted. */
  const clientWithRefusedToken = async (timeoutMs?: number) => {
    const client = newClient(timeoutMs);
    await client.login();
    formio.expireTokens();
    formio.logins = [];
    return client;
  };

  const until = async (condition: () => boolean): Promise<void> => {
    const deadline = Date.now() + 2000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('The condition did not come true');
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  const tokens = () => formio.requests.map((request) => request.token);

  it('shares one login between concurrent refusals and never sends a request without a token', async () => {
    const client = await clientWithRefusedToken();
    const login = Promise.withResolvers<undefined>();
    formio.onLogin = () => login.promise;

    const calls = [client.loadForms(), client.loadForms()];
    await until(() => formio.logins.length === 1);
    // Starts while the login runs.
    calls.push(client.loadForms());
    await until(() => formio.requests.length === 3);
    login.resolve(undefined);

    await expect(Promise.all(calls)).resolves.toEqual([[], [], []]);
    expect(formio.logins).toEqual(['/admin/login']);
    expect(tokens()).toEqual(['token-1', 'token-1', 'token-1', 'token-2', 'token-2', 'token-2']);
  });

  it('retries with the new token when another request has already logged in', async () => {
    const client = await clientWithRefusedToken();
    const lateRefusal = Promise.withResolvers<void>();
    formio.refusalGate = lateRefusal.promise;
    const late = client.loadForms();
    await until(() => formio.requests.length === 1);

    formio.refusalGate = Promise.resolve();
    await client.loadForms();
    lateRefusal.resolve();

    await expect(late).resolves.toEqual([]);
    expect(formio.logins).toEqual(['/admin/login']);
    expect(tokens()).toEqual(['token-1', 'token-1', 'token-2', 'token-2']);
  });

  it('waits for a login already running when the changed token is refused too', async () => {
    const client = await clientWithRefusedToken();
    const lateRefusal = Promise.withResolvers<void>();
    formio.refusalGate = lateRefusal.promise;
    const late = client.loadForms();
    await until(() => formio.requests.length === 1);

    formio.refusalGate = Promise.resolve();
    await client.loadForms();
    formio.expireTokens();
    const login = Promise.withResolvers<undefined>();
    formio.onLogin = () => login.promise;
    const joins = jest.spyOn(client, 'login');
    const other = client.loadForms();
    await until(() => joins.mock.calls.length === 1);
    lateRefusal.resolve();
    await until(() => joins.mock.calls.length === 2);
    login.resolve(undefined);

    await expect(Promise.all([late, other])).resolves.toEqual([[], []]);
    expect(formio.logins).toHaveLength(2);
  });

  it('sends a refused write again with the same body', async () => {
    const client = await clientWithRefusedToken();
    await client.saveForm({ title: 'Form' });
    const write = { method: 'POST', path: '/form', body: '{"title":"Form"}' };
    expect(formio.requests).toEqual([
      { ...write, token: 'token-1' },
      { ...write, token: 'token-2' },
    ]);
  });

  it('logs in at /user/login when /admin/login refuses', async () => {
    const client = newClient();
    formio.onLogin = (path) =>
      path === '/admin/login' ? [401, 'User or password was incorrect.'] : undefined;
    await client.login();

    await expect(client.loadForms()).resolves.toEqual([]);
    expect(formio.logins).toEqual(['/admin/login', '/user/login']);
  });

  it('does not start a login for a caller that has already given up', async () => {
    await expect(newClient().ensureLoggedIn(AbortSignal.abort())).rejects.toThrow(
      'Formio login timed out',
    );
    expect(formio.logins).toEqual([]);
  });

  it('keeps the old token after a failed login, and the next call recovers', async () => {
    const client = await clientWithRefusedToken();
    formio.onLogin = () => [500, 'restarting'];
    await expect(client.loadForms()).rejects.toBeInstanceOf(FormioAuthError);

    formio.onLogin = () => undefined;
    await expect(client.loadForms()).resolves.toEqual([]);
    expect(tokens()).toEqual(['token-1', 'token-1', 'token-2']);
  });

  it.each(Object.entries(TOKEN_REFUSALS))(
    'logs in once and retries once when the token is refused as %s',
    async (_name, refusal) => {
      const client = await clientWithRefusedToken();
      formio.refusal = refusal;

      await expect(client.loadForms()).resolves.toEqual([]);
      expect(formio.logins).toEqual(['/admin/login']);
      expect(tokens()).toEqual(['token-1', 'token-2']);
    },
  );

  it.each(Object.entries(TOKEN_REFUSALS))(
    'fails with FormioAuthError when the new token is also refused as %s',
    async (_name, refusal) => {
      const client = await clientWithRefusedToken();
      formio.refusal = refusal;
      formio.honourNewTokens = false;

      const refused = client.loadForms();
      await expect(refused).rejects.toBeInstanceOf(FormioAuthError);
      await expect(refused).rejects.toMatchObject({ cause: { status: refusal[0] } });
      await expect(refused).rejects.not.toHaveProperty('status');
      expect(formio.logins).toEqual(['/admin/login']);
      expect(tokens()).toEqual(['token-1', 'token-2']);
    },
  );

  it.each([
    [400, 'The Path must be unique per Project.'],
    [400, 'Label: "Bad Token" is not valid'],
    [403, 'Forbidden'],
  ])('does not log in for a %i that is not about the token', async (status, body) => {
    const client = newClient();
    await client.login();
    formio.logins = [];
    formio.onRequest = () => [status, body];

    await expect(client.saveForm({ title: 'Form' })).rejects.toMatchObject({
      name: 'FormioApiError',
      status,
    });
    expect(formio.logins).toEqual([]);
    expect(formio.requests).toHaveLength(1);
  });

  it('keeps the login running for the others when the caller that started it is aborted', async () => {
    const client = await clientWithRefusedToken();
    const login = Promise.withResolvers<undefined>();
    formio.onLogin = () => login.promise;
    const abort = new AbortController();

    const starter = client.loadForms(undefined, abort.signal);
    await until(() => formio.logins.length === 1);
    const other = client.loadForms();
    await until(() => formio.requests.length === 2);
    abort.abort();

    // The caller ended the wait, so this is not an auth failure.
    await expect(starter).rejects.toThrow('Formio login timed out');
    await expect(starter).rejects.not.toBeInstanceOf(FormioAuthError);
    login.resolve(undefined);
    await expect(other).resolves.toEqual([]);
    expect(formio.logins).toEqual(['/admin/login']);
  });

  it('fails with FormioAuthError when a login hangs past the budget of the call', async () => {
    const client = await clientWithRefusedToken(300);
    formio.onLogin = (path) =>
      path === '/admin/login' ? [500, 'restarting'] : new Promise(() => undefined);
    const hung = client.loadForms();
    await expect(hung).rejects.toBeInstanceOf(FormioAuthError);
    await expect(hung).rejects.toMatchObject({
      message: 'Formio login did not finish within the budget of the call',
      cause: { message: '/admin/login answered 500' },
    });
  });

  it('reports why each login path failed, without the submitted login', async () => {
    formio.onLogin = (path) =>
      path === '/admin/login'
        ? [401, 'You must wait 29 minutes before you can login.']
        : [400, `{"details":[{"context":{"value":"${PASSWORD}"}}]}`];
    const failure: unknown = await newClient()
      .login()
      .catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(FormioAuthError);
    const { message, cause } = failure as FormioAuthError;
    expect(message).toBe(
      'Formio login failed: /admin/login answered 401: You must wait 29 minutes before you can login.; /user/login answered 400',
    );
    expect(String(cause)).not.toContain(PASSWORD);
  });
});
