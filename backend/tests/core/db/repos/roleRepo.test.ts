const txSelectMock = jest.fn();
const txUpdateMock = jest.fn();

jest.mock('../../../../src/core/db/client', () => ({
  db: {
    transaction: (run: (tx: unknown) => Promise<unknown>) =>
      run({
        select: (...args: unknown[]) => txSelectMock(...args),
        update: (...args: unknown[]) => txUpdateMock(...args),
      }),
  },
}));

import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { ApiErrorCodes } from '@soba/lib';
import { updateWorkspaceRole } from '../../../../src/core/db/repos/roleRepo';
import { ROLE_NAME_TAKEN } from '../../../../src/core/messages';

const chain = (rows: unknown[]) => {
  const end = Promise.resolve(rows) as Promise<unknown[]> & Record<string, jest.Mock>;
  for (const name of ['from', 'where', 'for', 'limit']) {
    end[name] = jest.fn(() => end);
  }
  return end;
};

const CTX = { workspaceId: 'ws1', actorDisplayLabel: 'Actor' };
const OWN_ROLE = { code: 'custom-1', name: 'Auditor', workspaceId: 'ws1', status: 'active' };

describe('roleRepo', () => {
  beforeEach(() => {
    txSelectMock.mockReset();
    txUpdateMock.mockReset();
  });

  it('refuses a rename to a name another role or a fixed role has, in any case', async () => {
    const nameCheck = chain([{ code: 'form_designer' }]);
    txSelectMock.mockReturnValueOnce(chain([OWN_ROLE])).mockReturnValueOnce(nameCheck);

    await expect(
      updateWorkspaceRole(CTX as never, 'custom-1', { name: 'form DESIGNER' }),
    ).rejects.toMatchObject({ message: ROLE_NAME_TAKEN, code: ApiErrorCodes.role_name_taken });

    const where = new PgDialect().sqlToQuery(nameCheck.where.mock.calls[0][0] as SQL);
    expect(where.sql).toContain('ilike');
    // The role being renamed doesn't count against itself.
    expect(where.params).toEqual(expect.arrayContaining(['ws1', 'form DESIGNER', 'custom-1']));
    expect(txUpdateMock).not.toHaveBeenCalled();
  });
});
