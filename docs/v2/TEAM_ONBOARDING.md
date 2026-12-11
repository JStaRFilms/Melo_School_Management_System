# Melo V2 — Team & Agent Onboarding Guide

Welcome to **Melo V2**. This guide gets every developer, designer, and AI coding agent running in under 15 minutes without stepping on Production (`master`) or Preview (`preview`).

---

## 1. Team Ownership Map (Who Runs What)

| Person | Role | V2 Ownership |
| --- | --- | --- |
| **John (Ipinrere)** | CEO / Technical Direction | Final architecture & high-risk approvals, `v2 -> preview -> master` promotions, core backend/PR reviews |
| **Sharon** | COO / HR | Daily ops, task assignments, deadlines, handovers, Thursday progress collection → Friday team recap |
| **Monjola** | Brand & Comms | Public brand voice, `apps/www` messaging, client acquisition, pilot school onboarding |
| **Justina** | Frontend / Backend / AI Eng | Primary UI/frontend implementation (`@school/ui`, `apps/www`, `apps/admin`), transitioning into Convex backend & AI seams |
| **Ifechukwude (EA2)** | Full-Stack & AI Tools | Backend Convex domains, collections/ledger APIs, search/profiles, AI/MCP readiness |
| **Johanan** | UI/UX Design | Banking-grade Admin & `apps/www` mockups, page-by-page UX craft (starting from [`design-explorations/`](design-explorations/README.md)) |
| **Michael** | Graphics & UI/UX | Brand assets, logo/graphics, UI/UX consulting |
| **Nengi** | Photography | Visual media & studio photography |
| **Olamide** | Legal, Contracts & IP | School client agreements, terms, compliance review (e.g. payroll/ledger legal proofs) |

---

## 2. Git Workflow — Flow A (Zero Extra Hosting Cost)

```text
origin/master (Production — live schools, hotfixes only)
      │
      ├──► v2 (Long-lived V2 integration branch; tagged baseline: v2-foundation-v0)
      │      ├──► feat/v2-www-rebuild       ──► PR into v2 (CI + melo-v2-guard + review)
      │      ├──► feat/v2-admin-shell       ──► PR into v2
      │      └──► feat/v2-collections       ──► PR into v2
      │
      └──► preview (Preview 1 — expert-giraffe-253; ONLY receives reviewed pilot milestones from v2)
```

### Daily Rules for Teammates & Agents
1. **Always branch from `origin/v2`** (never from `master` or `preview` for V2 work):
   ```bash
   git fetch origin
   git checkout -b feat/v2-<your-slice> origin/v2
   ```
2. **Keep feature branches small and scoped** to one slice from the [Takomi Master Plan](../tasks/orchestrator-sessions/orch-melo-v2-foundation/master_plan.md).
3. **Sync from `origin/v2` regularly** before opening a PR so schema and `@school/ui` stays current.
4. **Never push directly to `v2`, `preview`, or `master`.** Always open a PR targeting `v2`.
5. **Before opening a PR**, run:
   - `pnpm --filter @school/ui typecheck && pnpm --filter @school/ui test` (and affected app/package checks)
   - `node scripts/audit-theme-colors.mjs` (for touched school-facing UI files)
   - The **`.agents/skills/melo-v2-guard/SKILL.md`** compliance audit!
6. **Master hotfix syncs:** John (or a designated agent) periodically merges `origin/master -> v2` so V2 never drifts far from live fixes.
7. **Promotion to Preview & Prod (Exact Reviewed Commit-Set Rule):** `origin/preview` carries Preview-only commits diverged from `origin/master`. Never blindly fast-forward or wholesale-merge `v2 -> preview`. Promote only an **exact reviewed commit set** (following `docs/testing/PreviewWorkflow.md`), deploy staged indexes before dependent readers, prove payment writes on synthetic QA fixtures in Paystack TEST mode, and require separate review/approval before any write to copied-data Preview (`expert-giraffe-253`) or Production (`master`).

---

## 3. Local Environment & Personal Convex Dev Setup

Every developer works against their **own free personal Convex development deployment** — never against Preview (`expert-giraffe-253`) or Production!

### Step-by-Step Setup
1. **Install dependencies:**
   ```bash
   pnpm install
   ```
2. **Create your free Convex account** at [convex.dev](https://convex.dev) and initialize your personal dev deployment:
   ```bash
   pnpm convex:dev
   ```
   This writes your personal `CONVEX_DEPLOYMENT` / `NEXT_PUBLIC_CONVEX_URL` into root `.env.local` (ignored by Git).
3. **Configure local app secrets:**
   - If you have team Infisical dev credentials: run `pnpm setup:dev` (or `pnpm setup:dev --from <existing-checkout>` for a new git worktree).
   - Otherwise use the documented local `.env.local` fallback (`pnpm dev:local`) — see root `README.md`.
   - **Never commit** `.env.local`, `.env.infisical.local`, or secret keys.
4. **Seed your personal demo school** (once `pnpm convex:dev` has synced schema & functions):
   ```bash
   pnpm demo:seed
   ```
5. **Run only the app(s) you're working on** to stay fast:
   ```bash
   pnpm --filter @school/admin dev
   # or
   pnpm --filter @school/www dev
   ```

---

## 4. Setting Up Your AI Coding Agent for Success

This repo ships everything your agent (Claude Code, Codex, Cursor, Antigravity, Takomi, etc.) needs **inside the repository**:
- **`AGENTS.md` & `CLAUDE.md`** at the repo root enforce V2 architecture, `@school/ui` reuse, Convex additive-only rules, MCP readiness, and the Deviation Log.
- **`.agents/skills/`** permanently bundles all required skills so nobody has to hunt or install them separately:
  - `melo-v2-guard` (mandatory pre-PR & PR compliance auditor)
  - `delivery-loops` (`full-send`, `full-stop`, `sol-loop`, `council`)
  - `unslop-gpt-ui` (UI copy hygiene)
  - `frontend-ui`, `convex`, `engineering-principles`, `code-review`, `grill-me`, `sync-docs`, `takomi`, `verify-melo`
- **Takomi Task Files** in `docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/pending/` each start with an **`Agent Setup`** header — just tell your agent:
  > *"Read `AGENTS.md`, claim and execute `docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/pending/02_route_registry_and_admin_shell.task.md`, and run `melo-v2-guard` before finishing."*

---

## 5. Weekly Rhythm & Reviews

- **Direct collaboration:** Teammates coordinate directly across WhatsApp / GitHub while keeping Sharon informed of capacity or deadline changes.
- **Thursday update → Friday recap:** Drop a short text summary of completed work + blockers to Sharon every Thursday.
- **PR Evidence:** Include test output, affected routes/roles, any `docs/v2/DEVIATIONS.md` entries, and `melo-v2-guard` audit results in every PR description.
