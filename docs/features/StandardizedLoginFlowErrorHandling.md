# Standardized Login Flow Error Handling

**Status:** Implemented

## Goal

Make admin and teacher sign-in behave the same way when credentials are wrong, an email is malformed, or a user is blocked from the workspace. The login flow should show a clear, consistent message instead of swallowing auth failures or using different copy in each app.

## Components

### Client

- `apps/admin/app/sign-in/page.tsx`
- `apps/admin/lib/AuthProvider.tsx`
- `apps/teacher/app/sign-in/page.tsx`
- `apps/teacher/lib/AuthProvider.tsx`
- `packages/auth/src/sign-in-errors.ts`

### Server

- Better Auth email/password sign-in endpoint
- Convex-backed auth session and role lookup

## Data Flow

1. The user submits email and password from the admin or teacher sign-in page.
2. The shared auth provider trims and validates the email before sending the request.
3. Better Auth returns a safe email/password failure for both "user not found" and "wrong password" cases.
4. The shared error helper normalizes the raw auth error into one consistent user-facing message.
5. Admin waits until Convex viewer access belongs to the new sign-in session. It honors a registered, same-origin relative destination only when the viewer may open it in the active branch. Otherwise it selects the first permitted route from the shared registry. If a saved branch has no permitted destination, the user can return to their default branch.

## Database Schema

No schema change.

The route registry uses the existing viewer access and school module settings. It does not grant capabilities or replace authorization on Convex endpoints. Gate and Ops destinations are reserved for later slices; their pages and server grants are not part of this foundation.

## Regression Check

- Admin restores authorized callbacks (including query strings) and ignores unregistered or external targets. Teacher sign-in is unchanged.
- Wrong email and wrong password cases must both render a consistent, user-friendly message.
- Empty email and password submissions should still fail locally before any auth request runs.
- Workspace access-denied redirects should keep using the same unauthorized copy on both surfaces.
