import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  getSubmitterPrintFacts,
  printWithStoredTemplate,
  printWithUploadedTemplate,
} from '@/src/features/templates/data/printApi';

const documentResponse = (): Response =>
  new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } });

const refusal = (): Response =>
  new Response(JSON.stringify({ error: 'Denied', code: 'read_denied' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });

describe('printApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the rendered document from a stored template', async () => {
    const fetchMock = vi.fn().mockResolvedValue(documentResponse());
    vi.stubGlobal('fetch', fetchMock);

    const blob = await printWithStoredTemplate('design', 'tok', 's1', 't1', { convertTo: 'pdf' });

    expect(blob.size).toBe(4);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/design/submissions/s1/print');
    expect(JSON.parse(init.body)).toEqual({ templateId: 't1', options: { convertTo: 'pdf' } });
  });

  it('sends unsaved answers with a stored template print, and only when given', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => documentResponse());
    vi.stubGlobal('fetch', fetchMock);

    await printWithStoredTemplate('submit', undefined, 's1', 't1', {}, { name: 'Ada' });
    await printWithStoredTemplate('submit', undefined, 's1', 't1', {});

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      templateId: 't1',
      options: {},
      data: { name: 'Ada' },
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ templateId: 't1', options: {} });
  });

  it('sends the submission token only when provided for facts and print', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], renderAvailable: false })))
      .mockResolvedValueOnce(documentResponse())
      .mockResolvedValueOnce(documentResponse());
    vi.stubGlobal('fetch', fetchMock);
    await getSubmitterPrintFacts(undefined, 's1', 'access');
    await printWithStoredTemplate('submit', undefined, 's1', 't1', {}, undefined, 'access');
    await printWithStoredTemplate('submit', undefined, 's1', 't1', {});
    expect(fetchMock.mock.calls[0][1].headers['X-Submission-Token']).toBe('access');
    expect(fetchMock.mock.calls[1][1].headers['X-Submission-Token']).toBe('access');
    expect(fetchMock.mock.calls[2][1].headers).not.toHaveProperty('X-Submission-Token');
  });

  it('returns the rendered document from an uploaded template', async () => {
    const fetchMock = vi.fn().mockResolvedValue(documentResponse());
    vi.stubGlobal('fetch', fetchMock);

    const blob = await printWithUploadedTemplate('tok', 's1', new File(['x'], 't.docx'), {});

    expect(blob.size).toBe(4);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/design/print-upload/s1');
  });

  it('throws a refused render with its status and code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refusal()));

    await expect(
      printWithStoredTemplate('submit', undefined, 's1', 't1', {}),
    ).rejects.toMatchObject({ status: 403, code: 'read_denied' });
  });
});
