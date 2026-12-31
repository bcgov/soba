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
    ['listSchemaRefs', () => adapter.listSchemaRefs('v1')],
    ['createSubmission', () => adapter.createSubmission(input)],
    ['readSubmission', () => adapter.readSubmission('form-1', 'sub-1')],
    ['readSubmissions', () => adapter.readSubmissions('form-1', ['sub-1'])],
    ['deleteSubmission', () => adapter.deleteSubmission('form-1', 'sub-1')],
    ['listSubmissionRefs', () => adapter.listSubmissionRefs('form-1', 'rev-1')],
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

  const abortable: [string, (signal: AbortSignal) => Promise<unknown>][] = [
    ['upsertSchema', (signal) => adapter.upsertSchema({ ...schemaInput, signal })],
    ['readSubmissions', (signal) => adapter.readSubmissions('form-1', ['sub-1'], signal)],
    ['deleteSchema', (signal) => adapter.deleteSchema('form-1', signal)],
    ['listSchemaRefs', (signal) => adapter.listSchemaRefs('v1', signal)],
    ['deleteSubmission', (signal) => adapter.deleteSubmission('form-1', 'sub-1', signal)],
    ['listSubmissionRefs', (signal) => adapter.listSubmissionRefs('form-1', 'rev-1', signal)],
  ];

  it.each(abortable)(
    "%s stops waiting for a first login when the caller's signal fires",
    async (_name, call) => {
      const abort = new AbortController();
      formio.onLogin = () => {
        abort.abort();
        return new Promise(() => undefined);
      };
      await expect(call(abort.signal)).rejects.toThrow('Formio login timed out');
    },
  );

  it.each(abortable)(
    "%s abandons its request when the caller's signal fires",
    async (_name, call) => {
      const abort = new AbortController();
      formio.onRequest = () => {
        abort.abort();
        return [200, '[]'];
      };
      await expect(call(abort.signal)).rejects.toThrow('request timed out');
    },
  );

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

  const sent = () =>
    formio.requests.map(({ method, path }) => {
      const { pathname, searchParams } = new URL(path, formio.baseUrl);
      return { method, pathname, query: Object.fromEntries(searchParams) };
    });

  it('lists the ids of every document with the name of a form version', async () => {
    formio.onRequest = () => [
      200,
      '[{"_id":"form-1","name":"soba-v1"},{"_id":"form-2","name":"soba-v1"}]',
    ];
    await expect(adapter.listSchemaRefs('v1')).resolves.toEqual(['form-1', 'form-2']);
    expect(sent()).toEqual([
      {
        method: 'GET',
        pathname: '/form',
        query: { name: 'soba-v1', select: '_id,name', limit: '100' },
      },
    ]);
  });

  it('lists the ids of every submission written for a revision', async () => {
    const metadata = { soba_revision_id: 'rev-1' };
    const found = [
      { _id: 'sub-1', metadata },
      { _id: 'sub-2', metadata },
    ];
    formio.onRequest = () => [200, JSON.stringify(found)];
    await expect(adapter.listSubmissionRefs('form-1', 'rev-1')).resolves.toEqual([
      'sub-1',
      'sub-2',
    ]);
    expect(sent()).toEqual([
      {
        method: 'GET',
        pathname: '/form/form-1/submission',
        query: {
          'metadata.soba_revision_id': 'rev-1',
          select: '_id,metadata.soba_revision_id',
          limit: '100',
        },
      },
    ]);
  });

  it('lists no submissions for a form Form.io no longer has', async () => {
    formio.onRequest = () => [400, 'Error: Resource not found'];
    await expect(adapter.listSubmissionRefs('form-1', 'rev-1')).resolves.toEqual([]);
  });

  it('does not take a 404 as a form Form.io no longer has', async () => {
    formio.onRequest = () => [404, 'Not Found'];
    await expect(adapter.listSubmissionRefs('form-1', 'rev-1')).rejects.toMatchObject({
      name: 'FormioApiError',
      status: 404,
    });
  });

  describe.each<[string, () => Promise<string[]>]>([
    ['listSchemaRefs', () => adapter.listSchemaRefs('v1')],
    ['listSubmissionRefs', () => adapter.listSubmissionRefs('form-1', 'rev-1')],
  ])('%s', (_name, call) => {
    it.each([
      '',
      '<html></html>',
      '{}',
      '[{"name":"soba-v1","metadata":{"soba_revision_id":"rev-1"}}]',
      '[{"_id":"doc-1"}]',
      '[{"_id":"doc-1","name":"soba-v2","metadata":{"soba_revision_id":"rev-2"}}]',
    ])('fails on %j, which is not a list of the documents asked for', async (body) => {
      formio.onRequest = () => [200, body];
      await expect(call()).rejects.toMatchObject({ name: 'FormioListError' });
    });
  });

  const deletes: [string, () => Promise<void>][] = [
    ['deleteSchema', () => adapter.deleteSchema('form-1')],
    ['deleteSubmission', () => adapter.deleteSubmission('form-1', 'sub-1')],
  ];

  describe.each(deletes)('%s', (_name, call) => {
    it.each<[number, string]>([
      [400, 'Submission not found'],
      [400, 'Error: Resource not found'],
      [404, 'Not Found'],
    ])('counts a document answered as %i %s as deleted', async (status, body) => {
      formio.onRequest = () => [status, body];
      await expect(call()).resolves.toBeUndefined();
      expect(formio.requests).toHaveLength(1);
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    ...deletes,
    ['listSchemaRefs', () => adapter.listSchemaRefs('v1')],
    ['listSubmissionRefs', () => adapter.listSubmissionRefs('form-1', 'rev-1')],
  ])('%s throws any other failure', async (_name, call) => {
    formio.onRequest = () => [500, 'boom'];
    await expect(call()).rejects.toMatchObject({ name: 'FormioApiError', status: 500 });
    formio.onRequest = () => [400, 'Submission not found in the archive'];
    await expect(call()).rejects.toMatchObject({ name: 'FormioApiError', status: 400 });
  });

  it('reports a missing submission answered as 400 Submission not found', async () => {
    formio.onRequest = () => [400, 'Submission not found'];
    await expect(adapter.readSubmission('form-1', 'sub-1')).rejects.toMatchObject({
      statusCode: 500,
      code: 'engine_document_missing',
    });
  });
});
