# Task 05 — Phase 2: Admissions Seat Capacity / Waitlists + Monthly OpEx & Inventory (`/ops`)

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read `packages/convex/_generated/ai/guidelines.md`, root `AGENTS.md`, and `docs/v2/ARCHITECTURE.md` (§2, §7) + `docs/v2/ROADMAP.md` (Phase 2).
- Branch off `origin/v2` as `feat/v2-admissions-capacity-and-opex`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/convex/SKILL.md` | Modular schema (`v2Admissions.ts`, `v2Ops.ts`), atomic seat caps |
| `.agents/skills/frontend-ui/SKILL.md` | Clean capacity meters, waitlist queues & unit-economics cards using `@school/ui` |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |

---

## Objective
1. **Admissions Capacity & Waitlists:** Add class/term seat limits (`20 of 20 filled`), waitlist enquiry recording, and admissions-officer-confirmed offer promotion (preventing accidental over-enrollment) + term revenue projection (`capacity × tuition`).
2. **Monthly Operating Costs & Unit Economics:** Track monthly Staff, Facilities, and Other operating costs ÷ active student count = **cost per student per month**, helping schools price tuition sustainably.
3. **Inventory & Procurement (`/ops`):** Build RBAC-isolated `/ops` mobile-first layout for support staff to log quantities, unit prices, supplier, approval status, and receipts.

## Acceptance Criteria
- [ ] Enrolling past class capacity requires explicit waitlist/override confirmation logged to `auditEvents`.
- [ ] Cost-per-student view computes cleanly from recorded monthly budgets and active enrollment counts (integer minor units).
- [ ] Support-staff login with `ops.*` only lands cleanly in `/ops` without admin chrome.
- [ ] `melo-v2-guard` passes cleanly.
