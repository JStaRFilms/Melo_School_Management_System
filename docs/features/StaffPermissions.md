# Staff permissions

Staff who can manage permissions open **Operations → Staff permissions**. The page lists active staff in the current branch; a link from Admin users can open a specific staff member. A membership ID from another branch does not open that account. Switching branches clears the selection and asks before discarding an unfinished edit.

## Review access

Choose the staff member, set their job title and starting roles, and use **Custom adjustments** for exceptions. A job title does not grant access. Turn off a permission included in a role to block it. Turn on a permission outside the roles to add it. **Reset to role default** removes the exception.

**Review changes** compares current access with the server’s preview. It lists the permissions added and removed before staff enter a reason and confirm. If access changed while they were editing, they must reload and review it again. The first save for a staff member on the older access setup requires a separate acknowledgement. Ownership, self-editing and protected accounts stay read only.

A proprietor can separately change the limits for an eligible permissions manager under **Can assign to others**. This changes what the manager can assign, not their own access. It cannot grant the right to appoint another permissions manager.

## Role templates

Built-in roles are read-only references. **Preview permissions** opens a drawer without expanding the gallery cards. The proprietor can copy a built-in role other than Proprietor into a branch version. Creating a version does not change anyone’s access. Whether it is available for assignment depends on the branch’s role template settings.

## Implementation

`@school/shared` holds the plain-English permission catalogue. Staff access, role previews and returning-staff reviews display canonical labels and count aliases once. The existing Convex RBAC endpoints remain authoritative. The workspace query projects directory labels and branch versions; the existing member query and candidate preview provide the before and after counts. The existing save calls write role assignments, exceptions, delegation limits or role templates with their existing audit trail and concurrency checks. No schema or access policy changed.

## Browser acceptance

Use an isolated school with a proprietor, a delegated manager, a staff member eligible for editing, and access to a second active branch. Open Staff permissions directly and from an Admin users deep link. Check search, read-only ownership, an extra permission and a removed role permission, reset, and the named server preview. Use an eligible older account to check the separate acknowledgement. Use a second session to confirm stale access must be reloaded. If authorized to make synthetic changes, save and reopen the same record; check that a branch template copy does not alter any existing assignment. Check that the proprietor preview has no copy button and the other preview drawers don’t change gallery row height.

Repeat the staff and branch pickers at phone width, and check light and dark on desktop. In the compact rail, check the 44px trigger, keyboard focus, Escape, and Current badge. Try switching from the phone More drawer with a dirty staff form: **Stay here** must keep the original branch and edits, while **Discard and leave** must clear the old membership selection. Verify the Teacher workspace switcher also stays on the original branch if departure is cancelled.
