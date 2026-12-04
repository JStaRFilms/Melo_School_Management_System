# Parent email notifications

The Convex backend queues parent notifications for result releases, report card amendments, and calendar events, with Admin management surfaces, Family Portal revoked-state handling, and Platform super-admin observability. Parents sign in to the Family Portal for details. Emails contain no marks, grades, student names, or event titles.

## Data flow

1. A school admin previews linked guardian addresses for the current school, a class, or selected students. A class preview uses the session roster. For past sessions, supply the specific students instead of assuming today's roster. Result release callers should enqueue the exact student IDs approved for release.
2. A trusted school mutation enqueues a campaign. The queue snapshots all deliverable linked guardians, deduplicates normalized addresses, and records how many students had no deliverable guardian. It does not use a student's imported contact email as a fallback.
3. Convex claims up to 50 deliveries per Resend request. Each claim reserves space against the deployment-wide UTC daily cap before the action calls Resend. The 15-minute recovery job checks scheduled and paused work and expires abandoned claims. The normal daily resume is at 00:05 UTC; a per-second rate limit waits one minute.
4. Tenant outbox APIs show the school's campaigns and deliveries. Only platform super admins can see deployment-wide totals and resume paused campaigns across schools. A manual resume still checks the local cap. The test email uses the same queue and is rate-limited to one per account every five minutes.

## Result releases and calendar events

- A staff member can release a certified class immediately, start a cancelable 10-minute countdown, or set a future release time. Convex rechecks the approved roster, live report drift, and the school's release pause before a scheduled release goes live. If the check fails, it cancels the release and records why. No reports or emails go out.
- When a release goes live, Convex freezes the roster and enqueues emails only for certified students if requested. `releaseClassResults` treats an omitted `notifyParents` as `false` so older clients do not start sending email. The new Admin UI can opt in by default and pass its checkbox value explicitly. Scheduled and cancelled results are never visible to families.
- Revocation hides the released reports and removes them from family history. It cancels pending and paused deliveries for the linked release campaign. A batch already claimed for sending may still be accepted by Resend. Revoked publications and their frozen records remain for audit. A new review can release the class again without changing the prior snapshot.
- A post-release re-certification can notify only the amended student's linked guardians and links the campaign to the class release publication so revocation stops pending retries and dispatches. A calendar notification targets active families and carries only the start date and time. Updating a calendar event's start time, scheduling a replacement notification, or archiving the event advances `schoolEvents.notificationRevision` so older `commsCampaigns.sourceRevision` campaigns are immediately blocked from claiming or retrying while deliveries drain in the background.

## User surfaces

- **Admin School Settings (`#communications`)**: Configure school timezone, default release time, sender display name override, and reply-to email, preview the formatted sender, and send a rate-limited test email.
- **Admin Class Result Release & Re-certification**: Choose immediate release, 10-minute cooldown, or scheduled release with parent email opt-in and live audience/quota preview, cancel scheduled releases, revoke released classes with audit confirmation, and optionally notify affected guardians on post-release amendment.
- **Admin Calendar Events**: Opt into immediate or scheduled date/time-only parent teaser emails when creating or editing events, with audience and quota preview.
- **Admin Communications Outbox (`/admin/communications`)**: Inspect campaign statuses, delivery details, cancel pending/scheduled/paused campaigns, and retry confirmed provider rejections (gated on `comms.parents.send`).
- **Family Portal**: Displays a clear unavailable state when a previously released class result has been revoked and omits revoked or scheduled publications from result history.
- **Platform Services (`/services`)**: Super-admin visibility into deployment-wide Resend UTC daily/monthly usage, configuration flags, 30-day school breakdown, and manual quota-paused queue resume.

## Storage and configuration

- `commsCampaigns` holds school, source, template, schedule, status, audit fields, and recipient counts. `commsDeliveries` holds one row per address and its provider acceptance state. Both are removed by school purge and demo reset. `commsProviderUsageDaily` holds deployment-wide counters with no recipient information.
- `MELO_EMAIL_FROM` sets the address for parent emails, invitations, and account notices. Resend must verify the sender domain. Parent emails display the school's sender name and use its contact email for replies when valid. Parent emails also require `PORTAL_BASE_URL`. Calendar emails use the school's IANA timezone, defaulting to `Africa/Lagos`.
- `RESEND_DAILY_QUOTA_LIMIT` defaults to 100 and applies to this queue, including tests. `RESEND_MONTHLY_QUOTA_LIMIT` defaults to 3000 and is shown in observability. Invitations, account notices, and other sends outside this queue are not included in its counters. Resend's totals may therefore be higher.
- A `sent` delivery means Resend accepted the request. It does not confirm inbox delivery. If acceptance is ambiguous, the queue counts the message against that day's budget and leaves it for operator review instead of risking a duplicate. Confirmed rejections can be retried from the outbox.
- A single audience supports up to 1,000 student rows and 2,000 unique email addresses. If an audience exceeds a limit, the API rejects it rather than silently dropping recipients. The 30-day breakdown flags truncation when it reaches its 5,000-delivery read cap.
- `classResultPublications` stores release state, the approved review key, the schedule, and a link to the release email campaign. A row without a status is a legacy release. The tuple and status index separates active releases from audit history. The 15-minute release recovery job uses the status and schedule index to requeue due releases with no running job.
- School communications settings are stored on `schools`: timezone, local default release time, sender display name override, and contact email. The sender preview uses the same formatting as the queue. An omitted sender override or contact email leaves it unchanged; an empty value clears it.
