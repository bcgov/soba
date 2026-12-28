import { Permissions } from '../../core/db/codes';
import { requireFormPermissions } from '../../core/middleware/requireFormPermissions';

// Who may search, and make users for the people found, is who adds people in that scope. A
// workspace role grants nothing on a form, nor a form permission anything on the workspace. Both
// run after workspace resolution.

/** On a workspace: its owners and admins, who add people on its permission tabs. */
export { requireWorkspaceManage as requireWorkspaceUserSearch } from '../../core/middleware/requireWorkspaceRole';

/** On a form: team_update there, which opens the form's Permissions tab. */
export const requireFormUserSearch = requireFormPermissions([Permissions.team_update]);
