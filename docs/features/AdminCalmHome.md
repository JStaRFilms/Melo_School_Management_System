# Admin shell and Home · First Bell

[Home · First Bell](https://doop.design/c/yDCUiwC-AF?page=7n8BlCdzqZ) is the Admin reference. The shared shell and `/admin/dashboard` follow its layout: a date and role, a greeting in school time, a Forest priority card, compact work lists, and grouped metrics. On phones the work queue comes before the metrics. The school’s logo, favicon, primary and accent colours remain in use. Light is the default; the header toggle remembers a dark preference in this browser.

At 1200 px and wider, the [sidebar toggle](https://doop.design/c/yDCUiwC-AF?page=melo-admin-sidebar) switches between the expanded sidebar and a 64 px icon rail. The browser remembers the choice across Admin pages and reloads. Narrower screens keep their existing navigation.

## Access and data

- `StaffWorkspace` verifies the active school before mounting content. The rail, mobile bar, More and search use the same permission-filtered route registry. Gate and Ops keep their own layouts. Draft actions still appear when needed, but a healthy connection no longer takes up a row. Offline and reconnecting states appear in the header.
- `/admin/dashboard` requires `settings.general.view` or `finance.reports.view`. The date and greeting use Lagos time. The term and week use the active calendar when the viewer can read it. The role label comes from verified workspace access, not inferred permissions. The Home route grants no additional record access.
- Home reads existing academic setup, calendar, billing and Admissions queue queries. Billing is labelled **All terms** and is not bank settlement. Overdue invoice buckets count invoices rather than combining currency values. Admissions uses a bounded page of submitted applications and only shows a count when the query returned the entire queue. Home stores only a browser-local visit timestamp per account and school, to identify recent timeline changes or confirmed payments.
- The bell opens the existing addressed leadership alerts for staff with audit access. No general notifications feed, delivery claim or unread badge is implied. Other accounts see that notifications aren’t available. No backend functions, schema or writes changed.

## Follow-ups that need approval

- [Universal record search (#153)](../tasks/orchestrator-sessions/orch-melo-v2-foundation/pending/02_route_registry_and_admin_shell.task.md#universal-search-follow-up-153): add a bounded, branch-scoped search for permitted record fields. The current header control is **Search pages** and continues to support Ctrl/⌘K.
- Home data: wire authorized destinations for waiver approvals and unmatched transfers before surfacing them as actions. Add small role-scoped reads for cross-class report readiness, admissions capacity and term-level collections instead of using the mockup’s figures or expanding the current full billing payload. A general notifications feed needs a separate recipient and read-state contract.

## Browser acceptance

Open `/admin/dashboard` on the confirmed isolated Admin origin. Compare the Proprietor, Principal, Bursar and Admissions Officer views against First Bell at desktop and phone widths, including a school with custom colours. Check:

1. Date, role and greeting match the signed-in workspace. The term chip appears only when the active calendar is readable. First priority and work links lead to allowed routes. The phone queue sits above the metrics.
2. Tap Search pages and try Ctrl/⌘K on desktop. A restricted page does not appear. Open and close Notifications, check addressed alerts and the restricted state, and check focus returns to the trigger.
3. Switch light/dark, reload, and confirm the preference persists and the school mark remains unchanged. At phone width, check the header, bottom navigation, More, and 44 px controls.
4. Check offline and reconnecting states, then restore the connection: healthy Home has no status strip. Open a form with draft controls to confirm they remain reachable when needed. Check print rules on an affected report route.
5. At 1280 px in light and dark mode, collapse and expand using Enter and Space. Focus stays on the toggle; Escape dismisses hover and focus labels. Open Finance from the compact rail, close it with Escape, and confirm focus returns to Finance. Reopen it and follow Collections; the rail stays compact and shows Finance as current. Check school and page labels, the account menu, and the branch selector where permitted. Toggle on an edited form and confirm its draft and selections stay in place without a departure prompt. At 900 px and phone widths, check that the toggle is absent and the existing navigation still works.

Focused component tests cover these controls and access rules. Live desktop and phone acceptance requires an attested QA profile; no live parity or deployment is claimed by this document.
