# Melo verification map

Read this index before driving the app. These recipes cover the current synthetic Admin, Teacher, and Parent accounts. They are a starting map, not a claim that every Melo feature is tested.

## Preconditions and proof

- Use the intended worktree and the existing isolated deployment through `qa:doctor` and owned `qa:start` servers.
- Use the fixtures already named in each recipe. A missing fixture is a blocker rather than permission to reset the school.
- Start a separate browser context for each role; localhost cookies are not isolated by port alone.
- Use accessible names and inspect the current DOM when a control changes. Keep feature assertions tied to user-visible behavior rather than coordinates.
- Capture actions and end states. For writes, reload or reopen a second UI view to confirm persistence. Treat loading/error/empty and cancellation branches as real criteria, not decorative screenshots.
- Keep raw diagnostics, traces, and session data private. Publish only reviewed evidence with scope and revision metadata.

## Recipes

- [Template editor](template-editor.md): Admin starter preview, validation, inactive save, persistence, edit/discard, and mobile reopening.
- [Teacher roster](teacher-roster.md): dependent academic selectors, assigned pupils, reload context, and mobile rendering without score writes.
- [Parent learning](parent-learning.md): linked pupil, topic filtering, empty/clear state, detail navigation, and mobile list.
- [Workspace access](workspace-access.md): unsigned protected-route redirect and Teacher rejection from Admin editing. UI checks are not full endpoint authorization coverage.
- [Staff permissions and branch switching](../../../../docs/features/StaffPermissions.md#browser-acceptance): review permissions and role copies, check protected accounts and delegation, and cancel a branch switch with unsaved edits on desktop and phone.
- [Admin record search, profiles and bulk certification](../../../../docs/features/AdminRecordProfiles.md#browser-acceptance): search shortcuts, permitted records, drawer defaults in Students, Collections and Report Cards, fee-period changes, subject expansion and search, keyboard focus return, report round trip and read-only bulk review.
- [Admin class context](../../../../docs/features/FirstBellAdminNavigation.md#browser-acceptance): retain the class across permitted pages, reject mismatched branch and period links, and protect a local score draft when leaving.
- [Admin Classes](../../../../docs/features/AdminAcademicEditingControls.md#browser-acceptance): session and roster scope, restricted reads, class and teacher changes, dirty drawer close, and server-confirmed archiving.
- [Admin Home · First Bell](../../../../docs/features/AdminCalmHome.md#browser-acceptance): role-aware Home, search, alerts, theme persistence, phone navigation, and connection/draft states.
- [Agent Control](../../../../docs/features/AgentControlMcp.md#browser-acceptance): scoped page access, change review and undo, finance handoff, one-time token setup, revocation and Activity permissions. Use an isolated synthetic school and keep full tokens out of evidence.
- [Admin subscription records](../../../../docs/features/MeloSplitBillingAndReceivables.md#admin-subscription-records-browser-acceptance-294): pinned plan terms, invoice adjustments separate from the Melo balance, recurring payment status, and proprietor requests. Authenticated browser coverage is deferred under DEV-002.
- [Platform Commercial](../../../../docs/features/MeloSplitBillingAndReceivables.md#platform-commercial-browser-acceptance): per-school modes and balances, Live transfer review, unpaid invoices, usage, and the phone menu. Requires a separately approved isolated Platform fixture and exact-head evidence plan.
- [Platform standalone school governance](../../../../docs/features/PlatformSuperAdminSchoolProvisioning.md#browser-acceptance): initial roles, job titles, reviewed owner transfer, protected Admin access and group guidance. Requires isolated Platform fixtures.
- [Billing & Invoices · First Bell](../../../../docs/features/Billing_Redesign.md#browser-acceptance): payment and invoice inspection, add-on controls and permissions, payment recording and links on synthetic fixtures only, fee plans, settings, and read-only settlement evidence.
- [Admissions seat capacity and waitlists](../../../../docs/features/AdminAdmissionsCapacity.md#browser-acceptance): seat counts, scoped application round trip, fresh offer preview, reservation, and override checks on isolated fixtures.
- [Monthly operating costs and purchases](../../../../docs/features/OperatingCostsAndPurchases.md#browser-acceptance): month totals, expense confirmation and void, Ops-only sign-in, purchase submission and separate reviewer outcomes on isolated fixtures.
- [Admin Collections](../../../../docs/features/AdminCollections.md#browser-acceptance): Finance-only term selection, no partial totals for a term with more than 750 invoices, class and student drill-down, funding sources, mobile inspector and access denial. Requires an isolated school with both Collections queries and issued invoices.
- [Scoring and issued results](report-lifecycle.md): fresh-fixture scoring/certification/class-release/freeze/history/mobile/print path (`scripts/qa/school-workflow.mjs`), plus the archive-only/combined, later-term policy, and restore browser workflow (`scripts/qa/archive-result-workflow.mjs`). Stale-tuple/multi-school/rollback edge cases remain covered by local backend and component tests.
- [Family Portal billing](../../../../docs/features/BillingAndPaymentsFoundation.md#family-portal-billing-acceptance): optional add-on selection, payment review, quoted checkout action, transfer disclosure and transfer-only fallback. Stop before confirming a provider payment.
- [Family Portal report opens and reminders](../../../../docs/features/ArchiveAndResultReleaseWorkflow.md#family-portal-report-opens-and-reminders): follow a portal-only reminder, verify the issued report and server-cleared notice, and check print/export on synthetic data.
- [Dated timetable and manual cover](../../../../docs/features/V2MondayOpsAndPayroll.md#admin-timetable-and-manual-cover): use a tagged school with a timetable-only scheduler, two eligible synthetic teachers and an offered subject. Verify Day and Week, the absence preview and its affected lessons, a cover clash, assignment and removal, return filters, and phone review. Keep Demo Academy’s original cohort and active period unchanged.
- **Report add-on ratings**: On isolated QA with a test add-on linked to an unavailable scale, verify Admin setup shows no preview ratings and lets an admin select the only local scale. Save and reopen the add-on. In Admin Report Extras and the assigned form teacher's workbench, select different ratings and reload to confirm each save. Check that attendance still works and a non-form teacher cannot edit the ratings. Local tests cover reselecting a scale and admin/form-teacher saves; browser verification needs the isolated QA profile and fixture.

Each recipe separates the built-in verified path from other entry points needing feature-specific checks. A command passing for one path does not verify the others. For a changed feature outside this map, author its acceptance steps using [exploration](../references/exploration.md), then extend the map.

- [Identity and admission](identity-admission.md): unified admission, captured-field reopening, contacts, effective class/subjects, names, persisted credential states and new-student suffix policy. Component evidence exists; all browser acceptance remains blocked by the missing private profile.
- [Admin Students, subject assignments, and family](../../../../docs/features/Refactor_Students_Workbench.md#browser-acceptance): session totals, roster and quick search opening the same drawer, branch switch, empty profile search, subject selection, enrollment history, guardian selection and Finance-only amounts.
- [Fee clearance](../../../../docs/features/GateAttendanceV2.md#fee-clearance-admin-browser-acceptance): term schedule, current counts, focused edit and review, and view/edit access.
- [Parent profile corrections](parent-profile-corrections.md): initial admin permission, parent server drafts/review, one-shot immediate apply, acknowledgement reset, restricted history and student/staff denial. Local test evidence exists; browser acceptance is blocked by the missing isolated profile.

- [Managed Sites upkeep](managed-sites-upkeep.md): separate editor/reviewer/publisher controls, truthful approval duration, persistent TXT adoption, published tenant icons and explicit private Admin-logo copy. Local component/backend evidence exists; the Windows browser bridge remains blocked before provisioning. No live or Preview acceptance is claimed.

## Local renderer evidence

- [Melo public homepage](../../../../docs/features/PublicLandingPageRedesign.md#browser-acceptance): cold-load and image-failure checks, mobile invoice and Parent portal sequence, and the reading fallback. The [Results chapter](../../../../docs/features/PublicLandingPageRedesign.md#results-chapter-browser-acceptance) checks the illustrated route, phone bands and demo link. The [pricing checks](../../../../docs/features/PublicLandingPageRedesign.md#pricing-browser-acceptance) cover the rates, collection options and shared wordmark without submitting the demo form. These checks do not require a backend.

Olive's public `obhis-v1` renderer has a cold-mobile image-loading check in `apps/sites/e2e/image-loading.spec.ts`, run through the private local review route with repository assets. It checks initial requests and transfer bytes, deferred welcome selection and stable section positions. See [the results and setup limits](../../../../docs/tasks/olive-image-loading-results.md). This does not attest live public Sites configuration, image approval or backend delivery.

## Not covered by this cohort

Student-only navigation, Platform superadmin, guardian admissions signup, public WWW/Sites published configuration, payment settlement, AI generation, new narrative issuance, large/multi-class result release, and amendments require their own fixtures/configuration and criteria. Archive and exclusion paths use the fresh-fixture archive workflow, not baseline cohort proof. Individual release after class publication has a separate checklist in the report-lifecycle recipe. The runner currently attests only three app origins. The new upstream narrative/result/scoring code being deployed does not mean those complete workflows have browser proof.
