<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read `packages/convex/_generated/ai/guidelines.md` first**. These rules override general Convex advice.

Convex agent skills for common tasks can be installed by running `npx convex ai-files install`.
<!-- convex-ai-end -->

# Melo engineering rules

## Always on

- Keep work scoped. Verify current refs, app bindings and exact backend targets before acting. Never push directly to `v2`, `preview`, `pilot`, or `master`.
- Enforce tenant and branch isolation and explicit server-side capabilities. Keep `/gate` and `/ops` isolated from Admin chrome and routes. Gate projections never contain amounts, balances or sponsor data; contact reveals require online reauthentication and an audit event. Preserve offline scope, expiry and revocation.
- Keep Convex changes widen-only on populated tables until copied-data Preview and Production backfills are confirmed. Stage new indexes on large tables. Use existing domain schema modules. High-impact mutations need a dry-run, strict validation, RBAC, an idempotency key, audit and reversal or approval.
- Financial writes use the atomic single ledger writer, integer kobo, settlement and operator idempotency, explicit funding source and version-bound approval. Posted receipts are immutable. Corrections use compensating ledger entries. Never test with live money.
- Keep secrets out of commits, logs and evidence. Use `@school/observability/*` for runtime errors and approved static labels only. No raw K-12 data, payment payloads, raw URL paths, replay or autocapture.
- For school UI, use `@school/shared/theme` and semantic tokens. Only `primaryColor` and `accentColor` are tenant inputs; don't override status or grade semantics. Preserve readable print. Static Sites content is explicitly published, not automatically synced by Admin.

## Load what the task needs

| Change | Read before working |
| --- | --- |
| Convex, finance, Gate, schema, shared components or school-facing UI | Relevant sections of [engineering contracts](docs/v2/ENGINEERING_CONTRACTS.md). For new domain behavior, also read the relevant part of [architecture](docs/v2/ARCHITECTURE.md) and its domain references. |
| Admin UI | [Approved design references](docs/v2/design-explorations/README.md); for navigation and shell changes, [Admin IA](docs/v2/ADMIN_IA_CONTRACT.md). Use [UI copy guidance](.agents/skills/unslop-gpt-ui/SKILL.md) for changed screens. |
| Feature browser testing or review evidence | [verify-melo](.agents/skills/verify-melo/SKILL.md). Use [QA authority](docs/testing/AgentQaAuthority.md) for synthetic writes or maintenance and [publication rules](docs/testing/AgentQa.md) for PR evidence. |
| Preview promotion, release, or copied-data testing | [Preview workflow](docs/testing/PreviewWorkflow.md) and the target's release requirements. Keep `_w/preview-env` and its rollback archive private. |
| Setup, phase planning, or handoff | [Operations defaults](docs/v2/OPERATIONS_DEFAULTS.md), the assigned task and the matching [roadmap](docs/v2/ROADMAP.md) section. [Team onboarding](docs/v2/TEAM_ONBOARDING.md) is optional. |

For a net-new top-level Admin page or material IA redesign, show a clickable prototype and get explicit design approval before wiring the feature. Recheck the approved version. Routine fixes don't need a new design round. Verify actual acceptance paths, not just smoke checks.

## Authority

| Tier | Proceed or wait |
| --- | --- |
| A. Routine and within scope | Inspect, create an isolated worktree, edit development code, start a local app, run checks, recover local failures and capture authorized synthetic QA evidence. Don't ask again for these operations. |
| B. Controlled change | Review risk, test and document dependencies, shared infrastructure, architecture, schema and financial logic. Escalate unresolved product choices, material design changes, acceptance waivers and review blockers. Continue unrelated work. |
| C. Exact authorization required | Verify the target and obtain explicit authority for protected promotions or deployments, production data changes, live payments, real communications, destructive actions or credential/account administration. An approved PR or accessible environment is not permission. |

## Verification and release

- On Akanni use `python3 scripts/heavy-work.py -- <command>` for foreground builds, typechecks and large tests. Keep one heavy slot until measurements justify more. Use QA's own supervisor; check status before starting it.
- Normal local `dev`, `build:dev`, `start` and `prod` use Infisical `dev` and only `/vercel-<app>`. Use the README setup instructions; never apply normal-dev bootstrap to QA, Preview or Production. Run Convex CLI from repo root and verify its target. Deployment stays separate from app env injection.
- Vercel Git-triggered deployments are disabled where configured. Use the manual workflow only after exact approval. Check live bindings and choose the narrowest app scope.
- Before opening or merging a PR to `v2`, run the [Melo guard](.agents/skills/melo-v2-guard/SKILL.md) on `origin/v2...HEAD`. Record the reviewed SHA, findings and verification. Use an initial independent review and a focused recheck when needed. After two rounds, consolidate blockers rather than looping; no unresolved blocker is approved. Required CI, human and bot reviews still apply.
- Challenge noncompliant requests and offer a safer option. For an authorized exception, record the rule, approval, scope, risk and follow-up in the PR and link the existing [deviations policy](docs/v2/DEVIATIONS.md). Never waive protected target or safety checks.
