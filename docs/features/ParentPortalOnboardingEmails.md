# Parent Portal Onboarding Emails

Issue: #149. Backend only. No Admin screen ships in this change.

## Goal

A school admin reviews which linked guardians can get a Family Portal setup email, then queues one batch. Each email carries a single-use setup link where the guardian chooses their own password. The email never contains a password, a student name or an amount.

## Who gets an email

`previewParentOnboardingEmails` reads every `familyMembers` link in the school (up to 1,500) and sorts each parent into one bucket:

| Bucket | Meaning |
| --- | --- |
| eligible | Deliverable email, linked to at least one active (non-archived) student, no portal login yet |
| `no_deliverable_email` | Missing, invalid or `.local` address |
| `no_active_student` | Linked only to archived students |
| `portal_active` | Already has a linked login, or a provisioned temporary-password login |
| `account_change_in_progress` | A password reset, email change or portal provisioning is running |
| `recently_invited` | A pending invitation was created in the last 24 hours |

Guardians who already have a login are excluded. They sign in and use **Change password** in the profile menu, or **Forgot password** on the sign-in page.

One batch holds at most 100 eligible guardians, ordered by user id. The preview returns `remainingEligibleCount`; send another batch after the first is queued.

## Flow

1. `previewParentOnboardingEmails({ schoolId, asOf })` returns counts, exclusion reasons, the exact recipients (name and email, visible to the admin only), the email copy, provider readiness flags and a `reviewedVersion` digest.
2. `queueParentOnboardingEmails({ schoolId, reviewedVersion, idempotencyKey })` repeats every check on the server. It refuses when provider settings are missing, when the review is stale, or when the school queued 5 batches in the last hour. Replaying the same key returns the first result. Reusing a key with a different review is an error.
3. For each recipient, the mutation revokes older pending invitations and inserts a `schoolInvitations` row with `onboardingBatchId`, a 72-hour expiry and an unusable placeholder digest. It writes one `auditEvents` row with a count-only summary.
4. `dispatchParentOnboardingEmail` (internal action) mints a random token, saves only its SHA-256 digest through `claimParentOnboardingEmail`, then calls Resend. The plaintext token exists only in the action and the provider request.
5. `finishParentOnboardingEmail` records `accepted` only when Resend returns an email id. That means the provider accepted the email, not that it reached the inbox.

The guardian opens `<portal>/invite/<token>`, the existing Family Portal invitation page, and chooses a password through `acceptInvitationAsNewUser`.

## Link safety

- Convex stores only `tokenHash`. Tokens are never stored in scheduler arguments, audit rows or telemetry.
- The link works once. Acceptance marks the invitation `accepted`.
- It expires after 72 hours.
- A new batch for the same guardian revokes the old link.
- Every retry mints a new token, so the link from an unconfirmed attempt stops working.
- Unlinking the guardian from all active students voids the link right away. `inspectInvitation`, `getPendingInvitationForClaimInternal`, `completeNewUserInvitationClaimInternal` and `acceptInvitationAsAuthenticatedUser` all check this for onboarding invitations.

## Delivery and retries

- Up to 5 attempts. Backoff starts at 1 minute and doubles. A 5-minute lease recovers crashed workers. Attempt-number fencing stops a late worker from finishing a newer attempt.
- 429, 5xx, network errors and 200 responses without an id are retried. Other 4xx responses end as `EMAIL_PROVIDER_REJECTED`.
- 5xx and network failures go to `reportConvexError` with a static `safeMessage` and no recipient data.
- If provider settings disappear between queueing and sending, the row becomes `not_configured` without using an attempt. The guardian becomes eligible again in the next preview.
- Resend `Idempotency-Key` is `parent-onboarding/<invitationId>/<attempt>`.

## Access

The caller needs `enrollment.intakes.manage` and `comms.parents.send` in the school, and the school needs the `familyPortal` module.

## Environment

| Variable | Use |
| --- | --- |
| `RESEND_API_KEY` | Resend API key |
| `MELO_EMAIL_FROM` | Verified sender, e.g. `School <notices@verified-domain>` |
| `PORTAL_APP_URL` (or `PORTAL_BASE_URL`) | Family Portal origin. Must be https, or http on localhost |

The preview reports each setting as a boolean only. There is no localhost fallback, so a missing portal URL shows as not configured.

## Data

- New table `parentOnboardingBatches` (`schema/v2ParentOnboarding.ts`): `schoolId`, `actorId`, `idempotencyKey`, `reviewedVersion`, `queuedCount`, `createdAt`. Indexes `by_school` and `by_school_and_key`. Included in the tenant purge.
- New optional field `schoolInvitations.onboardingBatchId`. Widen-only, so no backfill is needed.

## Operator runbook

1. Confirm the sender domain is verified in Resend and the three settings exist on the target deployment. This change does not set them.
2. Run the preview. Check `emailConfigured`, the recipient list and the exclusion counts.
3. Queue with a fresh UUID `idempotencyKey`. If the call times out, retry with the same key.
4. Check `schoolInvitations` rows for the batch. `accepted` means Resend took the email. `failed` with `EMAIL_RETRIES_EXHAUSTED` or `EMAIL_PROVIDER_REJECTED` needs a look at the address. After 24 hours that guardian can be queued again.
5. Before the first live send, test with one approved recipient.
