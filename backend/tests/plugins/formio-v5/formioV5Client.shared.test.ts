import type { PluginConfigReader } from '../../../src/core/config/pluginConfig';
import {
  FormioAuthError,
  FormioCommunityEditionAPIv5Client,
  getAuthenticatedFormioClient,
} from '../../../src/plugins/formio-v5/formioV5Client';
import { FakeFormio } from './fakeFormio';

describe('getAuthenticatedFormioClient', () => {
  let formio: FakeFormio;

  beforeEach(async () => {
    formio = new FakeFormio();
    await formio.start();
  });

  afterEach(() => formio.stop());

  // The client is cached for the process by URL and username, and every test has its own URL.
  const config = (values: Record<string, string | undefined> = {}): PluginConfigReader => {
    const all: Record<string, string | undefined> = {
      ADMIN_API_URL: formio.baseUrl,
      ADMIN_USERNAME: 'admin@test',
      ADMIN_PASSWORD: 'secret',
      ...values,
    };
    return {
      getOptional: (key: string) => all[key],
      getRequired: (key: string) => all[key] ?? '',
      getOptionalNumber: () => undefined,
    } as unknown as PluginConfigReader;
  };

  it.each(['ADMIN_API_URL', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'])(
    'is null without %s',
    async (key) => {
      await expect(getAuthenticatedFormioClient(config({ [key]: undefined }))).resolves.toBeNull();
      expect(formio.logins).toEqual([]);
    },
  );

  it('logs in once for concurrent first calls and shares the client', async () => {
    const [first, second] = await Promise.all([
      getAuthenticatedFormioClient(config()),
      getAuthenticatedFormioClient(config()),
    ]);
    expect(first).toBeInstanceOf(FormioCommunityEditionAPIv5Client);
    expect(second).toBe(first);
    await expect(getAuthenticatedFormioClient(config())).resolves.toBe(first);
    expect(formio.logins).toEqual(['/admin/login']);
  });

  it('gives every caller of a failed first login its error, and the next call tries again', async () => {
    formio.onLogin = () => [401, 'User or password was incorrect.'];
    const failures = await Promise.all(
      [1, 2, 3].map(() => getAuthenticatedFormioClient(config()).catch((err: unknown) => err)),
    );
    expect(failures[0]).toBeInstanceOf(FormioAuthError);
    expect(new Set(failures).size).toBe(1);
    expect(formio.logins).toEqual(['/admin/login', '/user/login']);

    formio.onLogin = () => undefined;
    await expect(getAuthenticatedFormioClient(config())).resolves.not.toBeNull();
  });

  it("stops waiting for the first login when the caller's signal fires", async () => {
    const abort = new AbortController();
    formio.onLogin = () => {
      abort.abort();
      return new Promise(() => undefined);
    };
    await expect(getAuthenticatedFormioClient(config(), abort.signal)).rejects.toThrow(
      'Formio login timed out',
    );
    expect(formio.logins).toEqual(['/admin/login']);
  });
});
