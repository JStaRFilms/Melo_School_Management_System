# Proposed Revisions to Problematic Rules & Instructions (Deliverable #11)

**Strict Safeguard Conservation Rule:** Not a single defect-preventing control is removed without stating **(a) its original purpose** and **(b) its exact replacement control**. Every revision below is strictly proposed as documentation (zero repo files were modified during this read-only audit).

---

## 1. Control Effectiveness Triage (Keep vs Redesign vs Retire)

| Existing Control | Verdict | (a) Original Purpose | (b) Replacement / Retained Control |
|---|---|---|---|
| **Local `sol-loop` R1–R2 on medium/high-risk slices** | **KEEP (Cap at R2)** | Cross-model pre-PR bug detection (`86.8%` R1 hit rate; caught Paystack/RBAC bugs). | Keep R1–R2; hard-cap at R2 (escalate unresolved blockers instead of R3–R5 churn where R5 caught `0` High/Med). |
| **Convex widen-only schema + staged indexes + `postLedgerEntry` kobo ledger + `/gate` privacy + `@school/observability`** | **KEEP** | Prevent prod migrations, balance drift, naira/PII leaks. | Retained verbatim as Always-On Invariants in lean `AGENTS.md` + automated via `scripts/check-v2-guard.mjs` in CI. |
| **Isolated QA (`content-poodle-172`) target attestation & Opt-in `deploy-vercel.yml`** | **KEEP** | Block accidental writes to normal-dev/Preview/Prod & Vercel quota exhaustion. | Retained intact; decoupled from heavy local Playwright startup and `[skip vercel]` commit cargo-culting. |
| **14–16 file mandatory pre-read chain in `AGENTS.md` (`~35K–41K` tok)** | **REDESIGN** | Ensure agents know architecture, IA, Convex, UI & QA rules. | Lean `<=120`-line `AGENTS.md` (Always-On Invariants + **Task-to-Doc Routing Table**) + deterministic CI script `check-v2-guard.mjs`. |
| **Flat 10-gate manual `melo-v2-guard` (frozen Nov 29)** | **REDESIGN** | Prevent architecture/security drift under long context. | **Risk-Tiered Guard (`Lite` vs `Full`)** + scripted CI checks + updated refs (`pilot`, `@school/observability`). |
| **Per-PR local browser QA gate (`verify-melo` on 11.7 GiB VPS) + central `DEVIATIONS.md`** | **REDESIGN** | Verify real browser rendering/focus/auth; audit human overrides. | **2-Tier QA:** Automated CI RTL/Convex/theme per PR + ephemeral-port 7-app Playwright at pre-pilot gate. Per-PR overrides move to PR-body `## Deviation` + `deviation-approved` label (retiring `#5` conflict hotspot). |
| **Hardcoded synchronous `Melo V2 Design Thread` URI (`AGENTS.md:23`)** | **REDESIGN** | Prevent inconsistent Admin UI layouts without approval. | Mandatory clickable HTML prototype + Doop approval ONLY for net-new top-level pages / IA changes using fresh per-feature threads; existing-pattern updates ship with automated Pre-John UI screenshot gate. |
| **Unprotected GitHub `v2` merge + async Kilo bot** | **REDESIGN** | Automated external review net. | Required GitHub Actions `ci-pr.yml` (~2–4m) + Kilo routed ONLY on non-`sol-reviewed` PRs with mandatory wait/triage before merge. |
| **`docs/v2/TEAM_ONBOARDING.md` in mandatory `AGENTS.md` reads** | **RETIRE from mandatory reads** | Onboard human team (9-person org, Thursday Sharon recaps). | Move human org notes to optional `docs/TEAM.md`; keep 5-line Git Flow & `setup:dev` directly in `AGENTS.md` / `README.md`. |
| **10 global-duplicated skill folders in `.agents/skills/` (`244` files)** | **RETIRE duplicates** | Ensure contributors have standard Takomi skills. | Keep ONLY repo-specific `melo-v2-guard` & `verify-melo`; add `.agents/skills/required-global-skills.json` verified by `pnpm setup:dev`. |
| **Stale `[skip vercel]` rule in `PreviewWorkflow.md:30` & frozen `CLAUDE.md`** | **RETIRE / CONSOLIDATE** | Stop accidental Vercel deploys before `deploy-vercel.yml`; mirror rules for Claude. | Replace `PreviewWorkflow.md:30` with `vercel.json` + `deploy-vercel.yml` + 4-branch model; replace `CLAUDE.md` with `@AGENTS.md` pointer. |

---

## 2. Exact Proposed Revision 1: Lean Tiered `AGENTS.md` + `CLAUDE.md`

### BEFORE (`origin/v2:AGENTS.md:13-24`, chaining 14–16 files / ~35K–41K tokens)
```markdown
## Melo V2 Blueprint & Orchestration
Before designing or editing any V2 feature, read the relevant architecture docs under `docs/v2/`:
- [Melo V2 Operating Manual](docs/v2/README.md)
- [Melo V2 Architecture](docs/v2/ARCHITECTURE.md)
- [Admin IA & UX Contract](docs/v2/ADMIN_IA_CONTRACT.md)
- [Phased Roadmap](docs/v2/ROADMAP.md)
- [Team & Agent Onboarding](docs/v2/TEAM_ONBOARDING.md)
- [Takomi Master Plan](docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/master_plan.md)
For each new or redesigned Admin page, brief the designer in [Melo V2 Design Thread](t3-thread://v2/523736d1-4feb-4a1f-b38b-47f78188c73e/409dc34b-0236-4d20-9a5f-7d224e13e01b), share the mockup with the user, and wait for an explicit go-ahead before implementation.
```

### AFTER (Proposed `AGENTS.md` — `<=120` lines, cuts startup context tax ~65–75%)
```markdown
# Melo Engineering Rules (Single Source of Truth)

> **Verify live state first:** Treat branch names, apps, and targets here as pointers. Cross-check `git branch -r`, `apps/`, and live provider state before infra/deploy actions.

## 1. Always-On Invariants (Every Change)
- **Git Flow:** Branch `feat/v2-<slice>` or `fix/v2-<slice>` off `origin/v2`. Never push directly to `v2`, `pilot`, `preview`, or `master`. Never commit `.env*`, rollback archives, or secrets. Never create worktrees inside `<repo>/tmp/`.
- **Convex Safety:** New fields on populated tables MUST be `v.optional(...)`; new indexes on large tables MUST start `staged: true`; add new tables in domain modules under `packages/convex/schema/`; run Convex CLI from repo root against verified targets only.
- **Financial & Privacy Safety:** All money/credit/waiver/reversal writes go through `postLedgerEntry` in integer kobo (`amountMinor`) with `(schoolId, idempotencyKey)` + canonical settlement identity; posted receipts are immutable. `/gate` projects zero naira/balances/sponsors and enforces PIN/password break-glass + `auditEvents`.
- **UI & Observability:** Reuse `@school/ui` (presentational only, zero Convex/route imports); use semantic `--melo-*`/`--school-*` tokens (never override semantic status/grade colors with tenant brand); report errors only via `@school/observability/*` (allowlist-first, zero PII, no direct PostHog imports).
- **Deploys:** Auto Git Vercel builds are disabled (`vercel.json` `git.deploymentEnabled: false`). Do NOT put `[skip vercel]` in commits. Deploy only after Tier-C approval via `.github/workflows/deploy-vercel.yml` (`target: preview|pilot|production`, `app: changed`). Never block agent turns on `gh run watch`.

## 2. Task-Routed Context (Read ONLY Rows Matching Your Diff)
| If your task touches... | Read ONLY these files |
|---|---|
| `packages/convex/**` | `packages/convex/_generated/ai/guidelines.md` |
| `apps/admin/**` navigation, routes, or net-new top-level pages | `docs/v2/ADMIN_IA_CONTRACT.md` + `docs/v2/design-explorations/README.md` |
| Net-new top-level UI page or modal/checkout redesign (>3 routes) | Build a 15m clickable HTML prototype (`docs/v2/prototypes/`), pass `scripts/pre-review-ui.mjs`, and queue for John's Decision Digest before wiring Convex/Next (skip for bugfixes or existing-pattern updates). |
| Billing, Mode B, RBAC, or Academic state machines | `docs/v2/BUSINESS_RULES.md` + complete 10-Row Scenario Matrix before coding |
| UI copy / user-facing states | Global skill `unslop-gpt-ui` |
| Pre-pilot / milestone browser QA | `.agents/skills/verify-melo/SKILL.md` + `docs/testing/AgentQaAuthority.md` |
| Promotions to `preview` / `pilot` / `master` | `docs/testing/PreviewWorkflow.md` |

## 3. Three-Tier Authority Matrix (Eliminate Unnecessary Prompts)
- **Tier A — Fully Automatic (DO NOT ASK JOHN):** Creating/cleaning worktrees & scoped sub-threads; running `typecheck`/`lint`/unit tests; running `sol-loop` R1–R2; waiting for `ci-pr.yml`/Kilo & fixing findings; running synthetic-only QA on `dev:content-poodle-172` (ephemeral ports); auto-failing over providers (`takomi -> codex_2 -> antigravity_2`) on quota/network errors; updating `REPO_MAP.md` & feature docs; merging green `T1/T2` PRs into `v2`.
- **Tier B — Async Decision Digest (10:00 & 17:00 WAT; NO 23:00–08:00 WAT Blocks):** New business rules, net-new page prototypes, new schema domains, R2 review deadlocks, pre-pilot QA waivers. Queue a 10-line option card in `docs/v2/DECISION_DIGEST.md` and pivot to the next ready task.
- **Tier C — Explicit Human Deployment Authorization (Hard Gate):** Merging to `pilot`/`master`; deploying Convex/Vercel to Preview (copied data), Pilot, or Production; non-synthetic migrations; Paystack live keys or outbound production email flags.

## 4. Model Routing, Pre-PR Guard & Deviations
- **Routing:** Tier 0 (`gemini-flash`/`gpt-mini`) for docs, repo exploration, QA log triage, CSS/Doop appends, PR polls; Tier 1 (`gpt-6.2-sol` via `takomi`) for core coding & R1–R2 `sol-loop`; Tier 2 (`gemini-4-neon`/`gpt-6.3-astra`) for lane orchestration; Tier 3 (`claude-opus-5-5` via native `claudeAgent`, `<5%` vol) for Architecture Council & hardest perf/P0 bugs. Never use `gpt-6-astra`.
- **Guard & Reviews:** Run `melo-v2-guard` (`Lite` for `<=150 LOC` non-sensitive; `Full` for schema/billing/RBAC/auth/shared). Hard-cap `sol-loop` at **R2** (escalate unresolved R2 blockers in Digest). Tag locally reviewed PRs `sol-reviewed`; non-`sol-reviewed` PRs MUST wait for Kilo bot and resolve all inline comments before merge.
- **Deviations:** Record per-PR overrides in the PR description `## Deviation` block + label `deviation-approved`. Update `docs/v2/DEVIATIONS.md` ONLY for permanent policy changes.
```

### AFTER (Proposed `CLAUDE.md` — Eliminates Drift Forever)
```markdown
<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.
When working on Convex code, **always read `packages/convex/_generated/ai/guidelines.md` first**.
<!-- convex-ai-end -->

@AGENTS.md
Follow `AGENTS.md` verbatim as the single source of truth for all Melo rules. Do not duplicate policy text here.
```

---

## 3. Exact Proposed Revision 2: Risk-Tiered `melo-v2-guard/SKILL.md`

### BEFORE
Flat 10-gate manual checklist on every PR into `v2`, frozen Nov 29 with stale file:line refs (`billing.ts:1080`, `WorkspaceNavbar.tsx:177`, `workspace-route-access.ts:153`), hardcoded `Preview expert-giraffe-253`, omitting `pilot` and `@school/observability`.

### AFTER (Concise Tiered Replacement)
```markdown
# Melo V2 Guard (Risk-Tiered Compliance Audit)

## Step 1 — Classify Tier from `git diff --stat origin/v2...HEAD`
- **LITE TIER:** `<=150` changed LOC AND touches ZERO of `packages/convex/schema*`, `billing*`, `splitBilling*`, `rbac*`, `auth*`, `/gate`, `/ops`, `packages/ui`, `packages/shared`, `packages/observability`.
  - Automated baseline: `node scripts/check-v2-guard.mjs`, affected `typecheck` + `lint` + unit tests, `audit-theme-colors.mjs` (if UI).
  - Manual check 3 gates only: **G8 (UI Copy/Observability)**, **G9 (Branch/Secrets)**, **G10 (PR Deviation block if overridden)**.
- **FULL TIER:** Anything exceeding LITE criteria.
  - Run automated baseline + evaluate ONLY domain gates matching touched paths (mark untouched domains `N/A`):
    - **G1–G3 (UI / Tokens / Admin IA):** Touched `apps/*`, `packages/ui`, or route registry.
    - **G4 (Convex Schema & Bounded Queries):** Touched `packages/convex/**` (widen-only `v.optional`, `staged: true` on large tables, modular `schema/`, no `.collect().length`).
    - **G5 (Financial Ledger):** Touched billing/split/ledger/Paystack (`postLedgerEntry` single writer, integer kobo `amountMinor`, idempotency + canonical settlement key, immutable receipts).
    - **G6 (RBAC & Gate/Ops Privacy):** Touched auth/rbac/gate/ops (server-side identity, zero naira in `gateRoster`, quiet PIN break-glass + `auditEvents`).
    - **G7 (Agent/MCP Seam):** New bulk/high-impact mutations (`preview*`, `idempotencyKey`, `auditEvents`).
    - **G8 (UI Copy & Observability):** Honest server-confirmed states + `@school/observability/*` only (zero direct PostHog imports, zero PII).
    - **G9–G10 (Branch/Secrets/Deviations):** Valid target (`v2` features; reviewed promotion for `pilot`/`preview`/`master`), zero secrets, PR `## Deviation` block if overridden.
```

---

## 4. Exact Proposed Revision 3: `docs/testing/PreviewWorkflow.md` (Line 30 Contradiction)

### BEFORE (`origin/v2:docs/testing/PreviewWorkflow.md:30`)
> *"Confirm the Git-triggered build rule on the seven linked Vercel projects before pushing. Their intended rule builds eligible `master` and `preview` commits unless the message includes `[skip vercel]`."*

### AFTER
> *"Automatic Git-triggered Vercel deployments are disabled globally via `vercel.json` (`git.deploymentEnabled: false`). Do **not** add `[skip vercel]` to commit messages. After explicit Tier-C approval, deploy affected apps via `.github/workflows/deploy-vercel.yml` (`target: preview | pilot | production`, `app: changed`). Active branch progression is `feat/v2-* -> v2 -> pilot / preview -> master`."*

---

## 5. Exact Proposed Revision 4: `.agents/skills/` Deduplication Manifest

Delete the 10 duplicated global folders (`code-review`, `convex`, `delivery-loops`, `engineering-principles`, `frontend-ui`, `grill-me`, `security-audit`, `sync-docs`, `takomi`, `unslop-gpt-ui` — `244` files) and replace with `.agents/skills/required-global-skills.json`:
```json
{
  "projectLocalSkills": ["melo-v2-guard", "verify-melo"],
  "requiredGlobalSkills": [
    "code-review", "convex", "delivery-loops", "engineering-principles",
    "frontend-ui", "grill-me", "security-audit", "sync-docs", "takomi", "unslop-gpt-ui"
  ]
}
```
Checked automatically during `pnpm setup:dev` so every developer machine retains full skill coverage with zero git bloat or file drift.
