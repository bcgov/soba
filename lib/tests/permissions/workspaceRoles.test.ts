import {
  ApiErrorCodes,
  assignableWorkspaceRolesFor,
  canChangeWorkspaceRole,
  canRemoveWorkspaceMember,
  changeWorkspaceRoleStatusOf,
  isWorkspaceManageRole,
  isWorkspaceOwnerRole,
  isWorkspacePeopleReadRole,
  removeWorkspaceMemberStatusOf,
  WorkspaceMemberChangeStatus,
  type AssignableWorkspaceRole,
  type WorkspaceMemberFacts,
} from '../../src/permissions';

const ME = 'user-me';
const OTHER = 'user-other';

const facts = (
  actorRole: string | null,
  memberRole: string | null,
  memberUserId: string | null = OTHER,
): WorkspaceMemberFacts => ({
  actor: { userId: ME, role: actorRole },
  member: { userId: memberUserId, role: memberRole },
});

const allowed = { status: WorkspaceMemberChangeStatus.allowed };
const manageDenied = {
  status: WorkspaceMemberChangeStatus.denied,
  code: ApiErrorCodes.workspace_manage_denied,
};
const ownerDenied = {
  status: WorkspaceMemberChangeStatus.denied,
  code: ApiErrorCodes.owner_role_denied,
};
const selfProtected = {
  status: WorkspaceMemberChangeStatus.protected,
  code: ApiErrorCodes.member_protected,
};

describe('workspace role predicates', () => {
  it.each([
    ['owner', true, true, true],
    ['admin', false, true, true],
    ['member', false, false, true],
    ['viewer', false, false, false],
    [null, false, false, false],
    [undefined, false, false, false],
    ['unknown', false, false, false],
  ])('%s: owner %s, manage %s, people read %s', (role, owner, manage, peopleRead) => {
    expect(isWorkspaceOwnerRole(role)).toBe(owner);
    expect(isWorkspaceManageRole(role)).toBe(manage);
    expect(isWorkspacePeopleReadRole(role)).toBe(peopleRead);
  });
});

describe('changeWorkspaceRoleStatusOf', () => {
  it.each<[string, string | null, string | null, string | null, AssignableWorkspaceRole, object]>([
    ['a viewer changes no one', 'viewer', 'viewer', OTHER, 'admin', manageDenied],
    ['a member changes no one', 'member', 'viewer', OTHER, 'viewer', manageDenied],
    ['a caller with no role changes no one', null, 'viewer', OTHER, 'viewer', manageDenied],
    ['an admin does not change their own role', 'admin', 'admin', ME, 'viewer', selfProtected],
    ['an owner does not change their own role', 'owner', 'owner', ME, 'admin', selfProtected],
    ['an admin does not demote an owner', 'admin', 'owner', OTHER, 'viewer', ownerDenied],
    [
      'an admin does not touch an owner, even to owner',
      'admin',
      'owner',
      OTHER,
      'owner',
      ownerDenied,
    ],
    ['an admin does not make an admin owner', 'admin', 'admin', OTHER, 'owner', ownerDenied],
    ['an admin does not add an owner', 'admin', null, null, 'owner', ownerDenied],
    ['an admin makes a viewer admin', 'admin', 'viewer', OTHER, 'admin', allowed],
    ['an admin makes an admin viewer', 'admin', 'admin', OTHER, 'viewer', allowed],
    ['an admin changes a member', 'admin', 'member', OTHER, 'viewer', allowed],
    ['an admin adds an admin', 'admin', null, null, 'admin', allowed],
    ['an admin adds a viewer', 'admin', null, null, 'viewer', allowed],
    ['an admin gives a viewer the role they hold', 'admin', 'viewer', OTHER, 'viewer', allowed],
    ['an owner makes an admin owner', 'owner', 'admin', OTHER, 'owner', allowed],
    ['an owner demotes another owner', 'owner', 'owner', OTHER, 'admin', allowed],
    ['an owner makes another owner viewer', 'owner', 'owner', OTHER, 'viewer', allowed],
    ['an owner adds an owner', 'owner', null, null, 'owner', allowed],
  ])('%s', (_name, actorRole, memberRole, memberUserId, role, expected) => {
    const memberFacts = facts(actorRole, memberRole, memberUserId);
    expect(changeWorkspaceRoleStatusOf(memberFacts, role)).toEqual(expected);
    expect(canChangeWorkspaceRole(memberFacts, role)).toBe(expected === allowed);
  });
});

describe('removeWorkspaceMemberStatusOf', () => {
  it.each<[string, string | null, string | null, string, object]>([
    ['a viewer removes no one', 'viewer', 'viewer', OTHER, manageDenied],
    ['a member removes no one', 'member', 'viewer', OTHER, manageDenied],
    ['a caller with no role removes no one', null, 'viewer', OTHER, manageDenied],
    ['an admin does not remove themself', 'admin', 'admin', ME, selfProtected],
    ['an owner does not remove themself', 'owner', 'owner', ME, selfProtected],
    ['an admin does not remove an owner', 'admin', 'owner', OTHER, ownerDenied],
    ['an admin removes an admin', 'admin', 'admin', OTHER, allowed],
    ['an admin removes a member', 'admin', 'member', OTHER, allowed],
    ['an admin removes a viewer', 'admin', 'viewer', OTHER, allowed],
    ['an owner removes another owner', 'owner', 'owner', OTHER, allowed],
    ['an owner removes an admin', 'owner', 'admin', OTHER, allowed],
  ])('%s', (_name, actorRole, memberRole, memberUserId, expected) => {
    const memberFacts = facts(actorRole, memberRole, memberUserId);
    expect(removeWorkspaceMemberStatusOf(memberFacts)).toEqual(expected);
    expect(canRemoveWorkspaceMember(memberFacts)).toBe(expected === allowed);
  });
});

describe('assignableWorkspaceRolesFor', () => {
  it.each<[string, string | null, string | null, string | null, AssignableWorkspaceRole[]]>([
    ['an owner adding', 'owner', null, null, ['owner', 'admin', 'viewer']],
    ['an admin adding', 'admin', null, null, ['admin', 'viewer']],
    ['an owner on a viewer', 'owner', 'viewer', OTHER, ['owner', 'admin', 'viewer']],
    ['an admin on a member', 'admin', 'member', OTHER, ['admin', 'viewer']],
    ['an admin on an owner', 'admin', 'owner', OTHER, []],
    ['an owner on themself', 'owner', 'owner', ME, []],
    ['a viewer', 'viewer', 'viewer', OTHER, []],
  ])('%s', (_name, actorRole, memberRole, memberUserId, expected) => {
    expect(assignableWorkspaceRolesFor(facts(actorRole, memberRole, memberUserId))).toEqual(
      expected,
    );
  });
});
