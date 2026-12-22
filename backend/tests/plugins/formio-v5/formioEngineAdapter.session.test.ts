import type { PluginConfigReader } from '../../../src/core/config/pluginConfig';
import { log } from '../../../src/core/logging';
import { FormioEngineAdapter } from '../../../src/plugins/formio-v5/formioEngineAdapter';
import { FakeFormio, TOKEN_REFUSALS } from './fakeFormio';

const input = {
  engineFormRef: 'form-1',
  submissionId: 's1',
  revisionId: 'rev-1',
  workspaceId: 'ws1',
  data: { firstName: 'Ada' },
  validate: true,
};

const schemaInput = { formVersionId: 'v1', workspaceId: 'ws1', schema: {} };

/** The adapter with its real client, against a local server with Form.io's token rules. */
describe('FormioEngineAdapter session', () => {
  let formio: FakeFormio;
  let adapter: FormioEngineAdapter;

  beforeEach(async () => {
    formio = new FakeFormio();
    await formio.start();
    formio.onRequest = ({ method }) => (method === 'POST' ? [201, '{"_id":"sub-1"}'] : [200, '[]']);
    const values: Record<string, string> = {
      ADMIN_API_URL: formio.baseUrl,
      ADMIN_USERNAME: 'admin@test',
      ADMIN_PASSWORD: 'secret',
    };
    adapter = new FormioEngineAdapter({
      getRequired: (key: string) => values[key] ?? `val-${key}`,
      getOptional: (key: string) => values[key],
      getOptionalNumber: () => undefined,
    } as unknown as PluginConfigReader);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await formio.stop();
  });

  it('answers 503 while Form.io refuses SOBA, then recovers on the next write', async () => {
    const error = jest.spyOn(log, 'error').mockImplementation(() => undefined);
    await expect(adapter.createSubmission(input)).resolves.toEqual({ engineRef: 'sub-1' });

    formio.expireTokens();
    formio.refusal = TOKEN_REFUSALS.badToken;
    formio.onLogin = () => [503, 'restarting'];
    await expect(adapter.createSubmission(input)).rejects.toMatchObject({
      statusCode: 503,
      code: 'engine_unavailable',
    });
    expect(error).toHaveBeenCalledTimes(1);

    formio.onLogin = () => undefined;
    await expect(adapter.createSubmission(input)).resolves.toEqual({ engineRef: 'sub-1' });
  });

  it.each<[string, () => Promise<unknown>]>([
    ['upsertSchema', () => adapter.upsertSchema(schemaInput)],
    ['readSchema', () => adapter.readSchema('form-1')],
    ['deleteSchema', () => adapter.deleteSchema('form-1')],
    ['createSubmission', () => adapter.createSubmission(input)],
    ['readSubmission', () => adapter.readSubmission('form-1', 'sub-1')],
    ['readSubmissions', () => adapter.readSubmissions('form-1', ['sub-1'])],
    ['deleteSubmission', () => adapter.deleteSubmission('form-1', 'sub-1')],
  ])('%s answers 503 and logs why, for a first login and a new one', async (_name, call) => {
    const error = jest.spyOn(log, 'error').mockImplementation(() => undefined);
    const unavailable = {
      statusCode: 503,
      code: 'engine_unavailable',
      message: 'Form engine is unavailable',
    };
    const refuse = () => [401, 'User or password was incorrect.'] as const;

    formio.onLogin = refuse;
    await expect(call()).rejects.toMatchObject(unavailable);

    formio.onLogin = () => undefined;
    await adapter.readSubmissions('form-1', ['sub-1']);
    formio.expireTokens();
    formio.onLogin = refuse;
    await expect(call()).rejects.toMatchObject(unavailable);

    expect(error).toHaveBeenCalledTimes(2);
    for (const [entry] of error.mock.calls) {
      expect(entry).toMatchObject({ err: { name: 'FormioAuthError' }, plugin: 'formio-v5' });
    }
  });

  it.each<[string, (signal: AbortSignal) => Promise<unknown>]>([
    ['upsertSchema', (signal) => adapter.upsertSchema({ ...schemaInput, signal })],
    ['readSubmissions', (signal) => adapter.readSubmissions('form-1', ['sub-1'], signal)],
  ])("%s stops waiting for a first login when the caller's signal fires", async (_name, call) => {
    const abort = new AbortController();
    formio.onLogin = () => {
      abort.abort();
      return new Promise(() => undefined);
    };
    await expect(call(abort.signal)).rejects.toThrow('Formio login timed out');
  });

  it('rethrows a network failure after the login unchanged', async () => {
    await adapter.readSubmissions('form-1', ['sub-1']);
    await formio.stop();
    await expect(adapter.readSchema('form-1')).rejects.toMatchObject({
      name: 'TypeError',
      message: 'fetch failed',
    });
  });

  it('reports a validation failure as rejected data when an answer says "Resource not found"', async () => {
    const rejection = JSON.stringify({
      name: 'ValidationError',
      details: [{ message: 'Name is too long', context: { value: 'Resource not found' } }],
    });
    formio.onRequest = ({ method }) => (method === 'POST' ? [400, rejection] : [200, '[]']);
    await expect(adapter.createSubmission(input)).rejects.toMatchObject({
      statusCode: 400,
      code: 'engine_data_rejected',
    });
  });

  it.each(['Resource not found', 'Error: Resource not found', '"Resource not found"'])(
    'reports a missing form answered as 400 %s',
    async (body) => {
      formio.onRequest = () => [400, body];
      await expect(adapter.createSubmission(input)).rejects.toMatchObject({
        statusCode: 500,
        code: 'engine_document_missing',
      });
    },
  );
});
