import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { FormType, Submission } from '@formio/react';
import { withFilesUploadOnly } from '@/src/features/formio-v5/filesUploadOnly';
import { ReadOnlyFormView } from '@/src/features/formio-v5/ui/ReadOnlyFormView';

vi.mock('@/src/features/formio-v5/ui/DynamicForm', async () => {
  const { Form } = await import('@formio/react');
  return { DynamicForm: Form };
});

const SCHEMA = {
  display: 'form',
  components: [
    { type: 'bcgov-file', key: 'photo', label: 'Photo', input: true, image: true },
    { type: 'file', key: 'doc', label: 'Document', input: true, storage: 'url', image: false },
  ],
} as unknown as FormType;

const SUBMISSION = {
  data: {
    photo: [
      { storage: 'chefs', name: 'photo.png', originalName: 'photo.png', url: '/files/1', size: 12 },
    ],
    doc: [{ storage: 'url', name: 'doc.pdf', originalName: 'doc.pdf', url: '/files/2', size: 34 }],
  },
} as unknown as Submission;

const settle = (ms = 800) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe('withFilesUploadOnly on the real Form.io', () => {
  beforeAll(async () => {
    const { Formio } = await import('@formio/js');
    const bcgov = (await import('formio-components@0.0.4')) as { default?: unknown };
    (Formio as unknown as { use: (plugin: unknown) => void }).use(bcgov.default ?? bcgov);
  });

  it('shows file names with no download links or image previews', async () => {
    const view = render(
      <ReadOnlyFormView
        schema={withFilesUploadOnly(SCHEMA)}
        submission={SUBMISSION}
        testId="upload-only"
      />,
    );
    await settle();

    const root = screen.getByTestId('upload-only');
    expect(root.textContent).toContain('photo.png');
    expect(root.textContent).toContain('doc.pdf');
    expect(root.querySelectorAll('a[ref="fileLink"]')).toHaveLength(0);
    expect(root.querySelectorAll('img[ref="fileImage"]')).toHaveLength(0);
    view.unmount();
  });

  it('renders file download links when the schema is unchanged', async () => {
    const nonImageSchema = {
      display: 'form',
      components: [{ type: 'file', key: 'doc', label: 'Document', input: true, storage: 'url' }],
    } as unknown as FormType;
    const view = render(
      <ReadOnlyFormView schema={nonImageSchema} submission={SUBMISSION} testId="with-links" />,
    );
    await settle();

    const root = screen.getByTestId('with-links');
    expect(root.querySelectorAll('a[ref="fileLink"]')).toHaveLength(1);
    view.unmount();
  });
});
