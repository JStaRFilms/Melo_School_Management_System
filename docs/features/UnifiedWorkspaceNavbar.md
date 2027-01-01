# Unified Workspace Navbar

**Status:** Implemented at `3b391e3`
**Last verified:** 2026-09-14 against `3b391e3`

## Goal

Create one shared workspace navigation contract for the admin, teacher, and student-facing portal experiences so users see a consistent top navigation, keep the same area-switch entry point, and stop bouncing between mismatched route lists.

## Components

### Client

- `packages/shared/src/workspace-navigation.ts`
- `apps/admin/lib/navigation/WorkspaceNavbar.tsx`
- `apps/admin/lib/navigation/WorkspaceSwitchPanel.tsx`
- `apps/admin/app/switch-areas/page.tsx`
- `apps/admin/app/academic/layout.tsx`
- `apps/admin/app/assessments/layout.tsx`
- `apps/teacher/lib/navigation/WorkspaceNavbar.tsx`
- `apps/teacher/lib/navigation/WorkspaceSwitchPanel.tsx`
- `apps/teacher/app/switch-areas/page.tsx`
- `apps/teacher/app/enrollment/layout.tsx`
- `apps/teacher/app/assessments/exams/layout.tsx`

### Server

Admin and Teacher read the stored display name through `functions/auth:getViewerAccess`, which already resolves the active branch and viewer. Portal reads the name and role through `functions/portal:getPortalShellContext`.

## Data Flow

1. Shared workspace metadata defines the available areas, labels, route groups, and default destinations for admin, teacher, and portal.
2. Each app-level navbar reads the current pathname and active workspace, then resolves the correct local section links and workspace-switch destinations from the shared metadata.
3. Admin route-group layouts and teacher route-group layouts render app-local navbar views backed by the same shared navigation metadata instead of maintaining independent route lists.
4. The app-local `switch-areas` pages use the same shared metadata so users can move between workspaces from a single consistent screen.
5. Portal is now a live workspace destination in the navigation model, so the area switcher can route to the authenticated parent/student portal instead of a placeholder.
6. The admin workspace now includes a dedicated Finance/Billing link so school billing surfaces remain discoverable without mixing them into assessment routes.

### Active branch in Admin and Teacher

Each authenticated workspace page needs its own selected-school review in `WORKSPACE_ROUTE_REGISTRY`. A page can inherit a capability rule, but not a parent page’s branch approval. The filesystem test in `apps/admin/__tests__/workspace-route-registry.test.ts` checks both apps. Public and sign-in pages, Gate and Ops are outside this contract.

- **People:** Student import requires migration authority. Family records use enrollment access, with separate checks for fee visibility. Archive Audit retains its default-school rules; another branch requires a mapped administrator or school administrator with branch audit access. Restoring a record also requires the permission for that operation.
- **Academics:** Report extras use preview access for reading and assessment entry for saving. Neither permission grants publication. Teacher planning and assessment pages retain their role, module and assignment checks.
- **Settings and Finance:** Group Defaults resolves the current school from the viewer’s linked memberships, never the first school in the list. Viewing a balance does not grant checkout authority.

Confirming a switch removes old query and fragment context, apart from the report release view preference. An application detail returns to Admissions because the path contains a school-specific ID. Canceling a dirty-form prompt leaves the branch and URL unchanged.

The client sends the selected `schoolId` to Convex for every operation on those pages. Convex checks membership and authority for that school and checks the school on referenced records. Existing callers that omit a newly optional `schoolId` keep their legacy scope. School Group uses the selected branch to authorize access to its linked group. An operation on another branch in that group still checks the intended target and its existing permissions.

## Database Schema

No schema change.

Navigation uses existing branch, viewer and school records.

## Implemented Outcome

- Admin, teacher, and portal routes continue to share one navigation contract.
- The admin workspace now exposes a billing entry point alongside academic and assessment sections.
- The shared workspace switcher remains the single route catalog for all app shells.
- The admin workspace now exposes `/admin/admissions` under People and Operations, gated by `applications.list`, `applications.view_basic`, `enrollment.intakes.manage`, and `enrollment.decisions.record` in `packages/shared/src/workspace-capability-matrix.ts` and `packages/shared/src/workspace-route-access.ts`.

## Admin appearance

First Bell and the standalone Gate and Purchases workspaces share a Light, Dark and System preference on the Admin origin. Light is the default until a preference is saved on that browser. System follows the operating system. The active shell derives school colors for the selected mode; status and grade colors remain separate. Legacy layouts that do not mount these shells remain unchanged, and report print styles still apply.

## Regression Check

- Admin academic and assessment routes must still enforce admin-only access.
- Teacher enrollment and exam routes must still allow teacher and admin access.
- Existing deep links such as `/academic/teachers`, `/assessments/setup/exam-recording`, `/assessments/exams/entry`, and `/enrollment/subjects` must remain reachable.
- The new navbar must not hard-redirect users away from the section they are already using.
- Area switching should continue to preserve the current host/origin while sending users to the appropriate workspace root for admin, teacher, or portal.
