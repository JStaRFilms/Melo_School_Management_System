# Admissions seat capacity and waitlists

Staff can check open seats for a class in the active academic period and review what reserving one more seat would do. The grid pairs seat colors and border styles with counts for enrolled, reserved, and open seats. Without a seat limit, the page shows enrolled and reserved counts but does not guess how many seats are open. Expected tuition, when configured, produces a forecast rather than a billed or paid amount.

## Access and data flow

The Admin route `/admin/admissions/capacity` uses the First Bell shell. The server requires an active permission-managed school membership with `enrollment.applications.list` or `enrollment.intakes.manage` for capacity and academic context. Individual waitlist entries also require `enrollment.applications.view_sensitive`. The paged list returns a name, entry status, and added date, without contacts or notes. It only returns a linked application's public ID, state, and submission flag if the actor also has `enrollment.applications.view_basic`, the application belongs to that school, and its submitted snapshot belongs to that application.

The linked application opens the existing review page. That page still owns access to answers, files, and decisions. Its Back link accepts only the capacity route with the school, academic session, class, waitlist status, and exact entry. The destination checks that scope again and requests a fresh preview before enabling confirmation.

Confirmation uses the existing `promoteWaitlistOffer` mutation. The server rechecks current capacity and requires `enrollment.capacity.override` plus a reason for an extra seat. Confirming reserves a seat; it does not enroll anyone, change the application, or send a message. The UI shows a success toast only after the mutation confirms. Manual enrollment keeps its existing path and limits.

No new tables, fields, indexes, or application records are created by this feature. Capacity and entries still come from `classSeatCapacities` and `admissionsWaitlist`.

## Backend linking contract

Walk-ins can join the waitlist without an application. When a link is provided, the backend verifies the application and its latest submission belong to the same school and checks the intake's target class, if set.

Staff with `enrollment.decisions.record` can use `previewLinkWaitlistApplication` to validate a late link without saving it, then call `linkWaitlistApplication` with an idempotency key. Only waiting entries or entries with an open offer can be linked. The mutation checks the link again, rejects an application already linked to a student or to an active waitlist entry in any session, and records the link in `auditEvents`. Linking doesn't change the waitlist status or reserve a seat. The existing close operation can withdraw a waiting or offered entry without erasing the link. There is no Admin screen for late linking.

The staff application detail response includes the submitted form version number separately from the submission revision, plus the intake and programme names. Each new value is `null` if its source cannot be verified in the same school.

## Browser acceptance

Use the isolated synthetic school with an active session and term, one class with an open seat, one full class, and both linked submitted and unlinked waitlist entries. Use synthetic staff with and without override and application-review capabilities. Do not exercise merchant or outbound messaging.

1. Check the enclosed capacity counts against the synthetic fixtures. On a phone and in dark mode, the grid and counts remain readable and the offer review fits the screen.
2. Filter the list, open a linked application, and return. The same waitlist entry and filters reappear. Confirmation stays disabled until the current preview loads. No application link appears for an unlinked, unsubmitted, or unauthorized entry.
3. Cancel a review, then confirm a synthetic reservation. Check that the reserved count and waitlist status update, with no change to enrolled count or application status. Check that a full class blocks ordinary staff and an authorized override requires a reason. Verify the toast does not move the page or cover the phone dock.
4. Capture reviewed synthetic PNGs for the seat grid and offer review. Keep raw diagnostics private and record any missing fixtures or untested steps in the PR.
