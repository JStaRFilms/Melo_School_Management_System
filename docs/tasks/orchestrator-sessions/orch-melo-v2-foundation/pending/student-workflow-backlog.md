# Student workflow — follow-up backlog

**Tracking:** [GitHub #287](https://github.com/JStaRFilms/Melo_School_Management_System/issues/287)

The [Doop study](https://doop.design/c/yDCUiwC-AF?page=melo-students-flow-study) and [interactive local sample](../../../../v2/design-explorations/student-workflow.html) informed the Admin implementation: subject assignments, a dedicated student editor and enrollment history, and a Family route opened from a student. See [the implementation and browser acceptance notes](../../../../features/Refactor_Students_Workbench.md).

| Follow-up | Boundary |
| --- | --- |
| Open a household directly by family ID | The implemented route is student-anchored. A future family-by-ID read must verify tenant, access, links, and branch scope on the server before returning contacts. |
| Email this parent | No exact-recipient send is wired. Billing notices address the invoice’s eligible audience, not a selected guardian. Do not substitute that flow or a generic composer. |

## Backend handoff: email one guardian

Add a server-side preview and explicit confirmation for one linked guardian. Verify the selected student and guardian are linked in the same school at preview and confirmation, check the exact address, permission and preferences, and return the subject and message for review. Bind confirmation to that recipient and content; use the existing outbox, quota, audit trail and idempotent retry. Reject a stale, unlinked, unauthorized, or opted-out recipient without queuing anything. Report a queued email as queued, not delivered. Confirm backend tests on isolated data before wiring the action. No provider send is needed for review.
