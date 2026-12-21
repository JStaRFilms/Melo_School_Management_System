# Melo V2 — Autonomous Pushback & Deviation Log

This file is the auditable record of **deliberate human overrides** that depart from the locked Melo V2 Architecture, Admin IA Contract, Privacy Rules, or Engineering Standards.

## Protocol (Mandatory for All Agents Across All Phases)

1. **Challenge First (Autonomous Pushback):** Whenever a teammate or prompt requests a design, schema, UX, or security choice that contradicts `AGENTS.md`, `docs/v2/ARCHITECTURE.md`, or `docs/v2/ADMIN_IA_CONTRACT.md` (for example: putting a bright primary button on Gate break-glass contact reveal, duplicating a shared component inside one app, bypassing the ledger writer, or adding a required field to an existing Convex table):
   - **STOP and push back clearly.** Cite the specific V2 rule and explain the concrete risk (security, balance drift, mobile regression, Preview deploy breakage, etc.).
   - Offer a compliant alternative.
2. **Respect Final Human Decision — But Document It:** If the human explicitly confirms they still want the override:
   - Implement it as cleanly and safely as possible, **AND**
   - Append a structured `DEV-XXX` entry to the log below (and mention the `DEV-XXX` ID in the PR description).
3. **Auditability:** Leadership (John) can dispatch an auditing agent at any time to read this file and evaluate every departure from the original V2 plan — deciding whether to promote a good deviation into the permanent architecture or revert a risky one.

---

## Deviation Entry Template

```markdown
### DEV-XXX — Short Title
- **Date:** YYYY-MM-DD
- **Branch / PR:** `feat/v2-...` / `#...`
- **Requested By:** <Name>
- **Rule Overridden:** <Exact doc + section, e.g. `docs/v2/ARCHITECTURE.md §4 (Gate Break-Glass)`>
- **Agent Pushback Raised:** <1–2 sentences summarizing the risk the agent flagged>
- **Human Decision & Rationale:** <Why the human chose to proceed anyway>
- **Affected Files:** <paths>
- **Reversibility / Follow-Up:** <How to undo or revisit later>
- **Audit Status:** `Pending Review` | `Adopted into V2 Spec` | `Reverted`
```

---

## Active Log

### DEV-002 — Browser QA deferred
- **Date:** 2026-12-13
- **Branches:** `feat/v2-gate-attendance-ui`; `feat/v2-fee-clearance-policy-244` (#244).
- **Requested by:** John
- **Rule overridden:** `AGENTS.md` Browser verification and `.agents/skills/verify-melo/SKILL.md` browser evidence for `/gate` and the #244 Finance policy page.
- **Risk:** Automated tests do not verify real mobile layout or browser behavior during network loss.
- **Decision:** Proceed with the approved Doop designs and automated checks without blocking these PRs on browser QA. No dev server or deployment is part of this work.
- **Follow-up:** Verify phone and desktop guard flows, Finance policy updates, and offline expiry at a milestone on isolated QA before pilot rollout.
- **Audit status:** Pending review.

#### Billing email rollout

- **Branch:** `feat/v2-billing-emails-preferences-and-toggle`.
- **Decision:** Verify with schema, Convex integration, and component tests. This task forbids dev servers and deployment; no live email or hosted browser check is authorized.
- **Follow-up:** Run the [billing email browser acceptance checks](../features/ParentEmailNotifications.md#billing-email-browser-acceptance) on isolated synthetic QA before enabling any live school.

#### Admin subscription records (#294)

- **Branch:** `feat/v2-subscription-records`.
- **Decision:** Architecture approved the First Bell handoff and automated verification for this PR. No authenticated browser run, dev server, deployment, payment or send is authorized for this slice.
- **Follow-up:** Run the [Admin subscription acceptance checks](../features/MeloSplitBillingAndReceivables.md#admin-subscription-records-browser-acceptance-294) in separately authorized isolated QA before rollout. Component tests do not verify phone layout, native date entry, or authenticated request persistence.

#### Reviewed multi-class bills (#370)

- **Branch:** `feat/v2-multi-class-billing-admin`.
- **Decision:** Use the approved Doop handoff and automated checks for the `v2` PR. Defer authenticated browser testing; no deployment, copied-data testing, real payments, or sends are authorized.
- **Risk and follow-up:** Component tests do not verify hosted disconnect/reload behavior, authenticated role revocation, or phone layout and native focus. Run the [hosted synthetic acceptance checks](../features/MultiClassBillingRuns.md#hosted-synthetic-qa-before-rollout) before enabling the flow for a live school.

#### One-off bills (#290)

- **Branch:** `feat/v2-one-off-bill`.
- **Decision:** Architecture approved the Doop handoff and a focused automated pass for the `v2` PR. Defer the authenticated browser walkthrough; no dev server, deployment, or live billing changes are authorized.
- **Follow-up:** Run the [one-off billing acceptance steps](../features/Billing_Redesign.md#browser-acceptance) in isolated QA before rollout. Automated tests do not verify phone layout, native keyboard behavior, or a real disconnect during issuance.

#### First Bell toast styling (#299)

- **Branch:** `fix/v2-299-first-bell-toast-system`.
- **Decision:** Use focused automated checks and defer browser QA. No dev server or deployment is part of this PR.
- **Follow-up:** In isolated QA, verify toast appearance, keyboard dismissal, and action buttons at phone and desktop widths in light and dark mode. Check a theme switch while a toast is visible.

#### Portal payment return theme (#292)

- **Branch:** `fix/v2-292-portal-paystack-return-theme`.
- **Decision:** Verify with focused automated checks and defer browser QA. No dev server or deployment is part of this PR.
- **Follow-up:** In isolated QA, verify the Paystack return and Billing receipt link on desktop and phone, in light and dark mode. Include the signed-out callback and a family with children at different schools.

#### Wave 4B-1: Billing follow-ups

- **Branch:** `feat/v2-billing-followups-243-235-240`.
- **Decision:** John approved using the existing Doop drafts for #243, #235 and #240 and deferring browser verification. Run source review and automated checks for the `v2` PR. Do not start a dev server, deploy, enable live payments or enable billing email.
- **Follow-up:** Verify staff and family journeys on desktop and phone in isolated QA before rollout. Automated tests do not verify layout, focus, or Paystack round trips.

#### Wave 4B-3: Missing invoice transfer details (#239)

- **Branch:** `feat/v2-billing-transfer-fill-239`.
- **Decision:** John approved the independent second-approver policy and authorized implementation using the [run 50 Doop addendum](https://doop.design/c/yDCUiwC-AF?page=73Alvw-RWC) without waiting for separate UI sign-off or browser QA. The fill-missing guard, exact review, audited decision and automated checks still apply. No dev server, deployment or live write is authorized.
- **Follow-up:** Before rollout, verify requester and approver journeys on desktop and phone in isolated QA. Confirm the new details appear in regenerated invoices and the Family Portal, without changing prior PDFs or receipts.

#### Task 07b: School-to-Melo payments

- **Branch:** `feat/v2-school-pay-melo-v2`.
- **Rule overridden:** The same browser verification requirement applies to Billing Overview and the Melo subscription statement.
- **Risk:** Local tests do not verify phone layout, keyboard behavior, role journeys, or the real Paystack return. These checks remain open.
- **Decision and follow-up:** Use source review and automated checks for the `v2` PR. Defer the browser walkthrough to separately authorized QA before release. This exception does not authorize deployments, real payments, or changes to payment settings.

#### Task 05b: Operating costs and purchases

- **Branch:** `feat/v2-opex-and-ops-ui`
- **Requested by:** John
- **Rule overridden:** The same browser verification requirement applies to Monthly Operating Costs, the standalone purchase log and Admin Purchase Review.
- **Risk:** Automated tests do not verify real phone layouts, browser controls or end-to-end sign-in and persistence.
- **Decision:** Use the approved Doop designs and run automated checks without a browser session, dev server or deployment.
- **Follow-up:** Run the isolated browser acceptance steps in [Operating costs and purchases](../features/OperatingCostsAndPurchases.md#browser-acceptance) before pilot rollout.
- **Audit status:** Pending review.

#### Wave 3A: Maintenance and payroll

- **Branch:** `feat/v2-maintenance-and-payroll-ui`
- **Requested by:** John
- **Rule overridden:** The same browser verification requirement applies to Maintenance & Vendors and Payroll Obligations, including recurring drafts.
- **Risk:** Automated checks do not verify real phone layouts, browser controls or end-to-end sign-in and persistence.
- **Decision:** Build from the approved Doop designs and run automated checks without a browser session, dev server or deployment.
- **Follow-up:** Verify vendor and work-order history, separate payroll reviewer access, and draft review on phones and desktops in isolated QA before pilot rollout.
- **Audit status:** Pending review.

#### Wave 3B (06d): Cover Assistant and staff timetable

- **Branch:** `feat/v2-agent-control-and-staff-ops-ui`
- **Requested by:** John
- **Rule overridden:** Browser verification for the Class Cover pilot, staff arrivals, range absences, cover suggestions, and weekly templates.
- **Risk:** Automated tests do not check real browser clipboard and focus behavior, phone layouts, or end-to-end permissions and persistence.
- **Decision:** Build from the approved Doop designs and run automated checks without a browser session, dev server, or deployment.
- **Follow-up:** Verify staff and reviewer roles, one-time secret handling, and timetable confirmation flows on phone and desktop in isolated QA before pilot rollout.
- **Audit status:** Pending review.

#### Task 03d-waivers: Invoice discounts, waivers, and sibling reductions (#242)

- **Branch:** `feat/v2-billing-waivers-242`.
- **Rule overridden:** Browser verification for Billing reductions, approval and reversal flows, and sibling settings.
- **Risk:** Automated checks do not verify phone layout, keyboard focus, or the end-to-end staff experience in a real browser.
- **Decision and follow-up:** Use source review and automated checks for the `v2` PR. Run the [Billing acceptance checks](../features/Billing_Redesign.md#browser-acceptance) in separately authorized isolated QA before release. This exception does not authorize a dev server, deployment, or live payment or email changes.

#### Wave 4A: Appearance and staff permission review (#184, #229)

- **Branch:** `feat/v2-dark-mode-and-staff-permissions`.
- **Requested by:** John.
- **Rule overridden:** The Phase 2D visual QA gate and the Admin design approval and browser verification checkpoints for this slice.
- **Risk:** Automated checks do not verify real mobile layout, native keyboard behavior, print output, or contrast on every affected page.
- **Decision and follow-up:** Proceed with the existing First Bell design and automated checks. Verify those items and the staff review journey separately before pilot rollout. No dev server or deployment is authorized.

#### Task 03d-sponsors: Sponsor payments and multi-student allocations (#228)

- **Branch:** `feat/v2-billing-sponsors-228`.
- **Rule overridden:** Browser verification for sponsor deposit, allocation, recovery, and reversal in Billing.
- **Risk:** Automated checks do not verify phone layout, keyboard focus, or recovery in a real browser.
- **Decision and follow-up:** Use source review and automated checks for the `v2` PR. Run the [Billing acceptance checks](../features/Billing_Redesign.md#browser-acceptance) in separately authorized isolated QA before release. No dev server, deployment, or live payment or email changes are authorized.

#### Wave 4C: First Bell Admin navigation

- **Branch:** `feat/v2-first-bell-navigation-bc`.
- **Decision:** John approved the B and C designs with bold task headings and deferred browser verification. Run automated checks without a dev server or deployment.
- **Follow-up:** Verify phone layout, native dialog focus, and the cross-domain class journey with Back and a restricted staff account in isolated QA before pilot rollout.

#### Multi-bill oldest-first checkout & review modal (#289, #291)

- **Branch:** `feat/v2-289-291-oldest-first-multi-bill`.
- **Rule overridden:** Browser verification for `OldestFirstCheckoutReview` and end-to-end multi-bill / multi-term oldest-first Paystack checkout.
- **Risk:** Automated tests do not verify phone layout, native modal keyboard focus, or live Paystack redirect behavior in a real browser.
- **Decision and follow-up:** Verify with focused Convex integration tests, schema coverage checks, React Testing Library UI tests, TypeScript, ESLint, and theme token audits for the `v2` PR. Defer browser QA to isolated QA before rollout. No dev server, deployment, or live payment changes are part of this work.

### DEV-004 — Guardian default for billing emails

- **Branch:** `feat/v2-billing-emails-preferences-and-toggle`.
- **Rule overridden:** The prior [billing email release plan](../features/ParentEmailNotifications.md#school-billing-emails-03g) required each guardian to opt in to an email category.
- **Risk raised:** A verified guardian with no saved preference can receive a notice once the school enables billing email.
- **Human decision:** Use guardian opt-out for bill updates and fee reminders. Schools must still enable sending, staff must review each send, and saved opt-outs remain in force. School contribution preferences remain opt-in and their notices are not released by this change.
- **Reversibility:** Turn sending off by school or pause it for all schools with `MELO_BILLING_EMAILS_DISABLED=true`. Restore strict opt-in by changing the default for an absent choice. Stored choices do not need a data migration.
- **Audit status:** Pending review.

### DEV-003 — Pilot UI walkthrough after deployment

- **Date and scope:** 2026-12-17, `release/pilot-ui-93e5353b`, Pilot Admin, Portal, Platform and Teacher only.
- **Rule overridden:** For this release only, defer the agent browser checks in `AGENTS.md` and `verify-melo` until after Pilot deployment. DEV-002 alone did not authorize this.
- **Decision:** Architecture recommended isolated QA first because automated tests cannot establish phone layout, keyboard focus or Gate recovery. John requested deployment to Pilot for his own walkthrough. The walkthrough remains open. No Production or Preview deployment, backend change or live test writes are authorized by this exception.
- **Follow-up:** Check the affected phone and desktop workflows, restricted roles, Gate expiry and recovery. Use the previous verified Pilot deployment for each affected app if rollback is approved. Normal QA requirements resume on the next release.
