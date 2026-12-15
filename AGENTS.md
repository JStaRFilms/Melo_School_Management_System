<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read `packages\convex/_generated/ai/guidelines.md` first** for important guidelines on how to correctly use Convex APIs and patterns. The file contains rules that override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running `npx convex ai-files install`.
<!-- convex-ai-end -->

## Verify Live State Before Assuming

Treat branch names, domain bindings, app/skill inventories, rollout flags, and active deployment targets mentioned in this file as **starting pointers**, not static truth. Before acting on infrastructure, deployments, or cross-app boundaries, cross-check the live repository (`apps/`, `packages/`, `.agents/skills/`, `git branch -r`) and live provider state (e.g. `vercel api /v9/projects/<project>/domains`, Convex target checks) rather than assuming an older note is exhaustive.

## Melo V2 Blueprint & Orchestration

The collaborative Melo V2 integration line currently lives on `v2` (check `git branch -r` for active release/integration lines). Before designing or editing any V2 feature, read the relevant architecture docs under `docs/v2/`:
- [Melo V2 Operating Manual](docs/v2/README.md)
- [Melo V2 Architecture](docs/v2/ARCHITECTURE.md)
- [Admin IA & UX Contract](docs/v2/ADMIN_IA_CONTRACT.md)
- [Phased Roadmap](docs/v2/ROADMAP.md)
- [Team & Agent Onboarding](docs/v2/TEAM_ONBOARDING.md)
- [Takomi Master Plan](docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/master_plan.md)

For V2 Admin UI, check the current approved design reference in [docs/v2/design-explorations/README.md](docs/v2/design-explorations/README.md) (currently [Doop — Home · First Bell](https://doop.design/c/yDCUiwC-AF?page=7n8BlCdzqZ)). For each new or redesigned Admin page, brief the designer in [Melo V2 Design Thread](t3-thread://v2/523736d1-4feb-4a1f-b38b-47f78188c73e/409dc34b-0236-4d20-9a5f-7d224e13e01b), share the mockup with the user, and wait for an explicit go-ahead before implementation. At approval, recheck the latest mockups and user feedback in that thread before building.

## Shared UI System (`@school/ui`) & Cross-App Unification

- **Reuse before creating:** All reusable V2 UI primitives, layout shells, cards, metric tiles, badges, tables, drawers, and design tokens belong in `packages/ui` (`@school/ui`). Never create bespoke, one-off component duplicates inside a single app (`apps/*`) when a shared primitive exists or should be extracted.
- **Cross-check all workspace apps:** Before changing any shared component, theme token, route helper, or Convex contract, inspect `apps/` (such as `admin`, `portal`, `teacher`, `apply`, `sites`, `platform`, `www`) and `packages/*`, search references across all consuming workspaces, and unify rather than fork.
- **Presentational boundary:** `@school/ui` is purely presentational (zero Convex imports, zero domain route tables). Domain logic and the **single canonical route & capability registry** live in `@school/shared`.
- **Dark-mode-ready semantic tokens:** Every new or modified V2 surface MUST import `@school/ui/tokens.css` in its consuming layout, use semantic tokens (`--melo-*` / `--school-*`), and support Tailwind `darkMode: "class"` cleanly — no hardcoded light-only `bg-white`, `bg-slate-50`, or raw hex surfaces on V2 components. Check each app's current layout and theme toggle wiring rather than assuming Light-only defaults.
- **UI copy hygiene:** Apply [unslop-gpt-ui](.agents/skills/unslop-gpt-ui/SKILL.md) to every changed UI screen — zero developer jargon, zero unsupported claims, and honest loading/error/offline states (never show a payment or result publication as confirmed before the server confirms).

## Tenant theme tokens & Favicon hardening

- Melo's own brand (`apps/www`, `apps/platform`, and default fallback) uses **Forest & Cream** (`#173731`, `#146D59`, `#D5EC7D`, `#FAF6EB`).
- School-facing UI accepts only `primaryColor` and `accentColor`; derive all other tenant branding through `@school/shared/theme` (`deriveSchoolTheme(primary, accent, mode)`).
- Do not use tenant branding to replace status (`success`, `warning`, `error`, `info`) or grade-policy colours. These are protected domain semantics. Pair payment/readiness status colors with **text labels and distinct border styles** (`solid` / `dashed` / `dotted`) for accessibility.
- Use `--school-*-contrast` for text on a branded fill and preserve white paper plus readable/monochrome rules in print surfaces.
- Harden dynamic school favicons using metadata/server-first tenant resolution + cache-busting `?v=<updatedAt>` so browsers never fall back to Melo's default icon for a branded school.
- Static Sites data is an explicitly published configuration seam, not a live Admin or private Convex source. Do not imply an Admin save has synchronized it.
- For touched school-facing files, run `node scripts/audit-theme-colors.mjs`. It is informational: classify direct colours as tenant, semantic status/grade, product neutral, or print-only; do not perform global replacements.

## Admin IA, RBAC & Standalone Shell Isolation

- Keep `apps/admin` as one RBAC-governed application with `Home` + **5 stable domains** (`Finance`, `Academics`, `People`, `Admissions`, `Operations`) driven by the single canonical route registry in `@school/shared`. Never introduce duplicate sidebar or route maps.
- `/admin/dashboard` must require an explicit capability (never `required: []`).
- `/gate` (security) and `/ops` (support/inventory) live inside `apps/admin` as isolated `StandaloneRoleWorkspace` layouts with zero admin sidebar chrome, canonical membership + explicit capabilities (no unmanaged-legacy bypass), authorized sign-in callbacks, and deterministic `resolvePostSignInRoute(access)`.
- **Gate privacy invariant:** `gateRoster` must project **zero naira amounts, zero balances, and zero sponsor details**. Default gate view shows face photo, first name, class, and `Cleared | Hold`. Redacted last name and parent contact are **online-only**, sit behind a quiet, understated text link or subtle eye icon (never a prominent primary button), require PIN/password re-entry, and log every reveal to `auditEvents`. Scope gate IndexedDB caches by `(schoolId, branchId, sessionId, deviceId)`, suppress clearance on 12–24h lease expiry, purge on sign-out/branch switch/revocation, and recheck membership/capability on idempotent `clientEventId` replay.

## Convex V2 Schema, Ledger & Agent/MCP Readiness

- **Widen-only schema safety:** Every new field added to an existing populated Convex table MUST be `v.optional(...)` until backfilled on copied-data Preview (verify the active Preview target, e.g., `expert-giraffe-253`) and Production. Any new index on a large existing table MUST start with `{ fields: [...], staged: true }`.
- **Modular V2 schemas:** Place new V2 tables in domain files under `packages/convex/schema/v2*.ts` spread into `packages/convex/schema.ts` to minimize team merge conflicts.
- **Single-writer financial ledger:** Route all money, sponsor credit, waiver, and reversal writes through the authoritative atomic write-through ledger writer (`postLedgerEntry` — search `packages/convex/functions/billing*` for current writers) in **integer minor units (`amountMinor` kobo)**, enforcing `(schoolId, idempotencyKey)` plus canonical settlement identity `(schoolId, provider, externalSettlementRef)`, explicit `fundingSource` (`family | sponsor | grant | loan | waiver`), version-bound atomic `approvalRequests`, and immutable posted receipts (corrections via compensating `reversal` entries, never edits). Offline/bulk sponsor credits and manual waivers are allowed when documented with actor, timestamp, reason, and reference.
- **Always design for Agent Control (`#151`) / MCP:** Every new bulk or high-impact V2 mutation MUST ship a pure server-side `preview*` dry-run query, strict `v.*` structured arguments, an `idempotencyKey`, server-side RBAC, an `auditEvents` trail, and a clear reversal or `approvalRequests` path so AI/MCP operators plug straight in.
- **Convex CLI working directory & target safety:** Always run `npx convex deploy`, `dev`, or `export` from the **repository root** where `convex.json` lives (never from `packages/convex/`), and confirm the exact deployment target before pushing.

## Autonomous Pushback & Deviation Log (`docs/v2/DEVIATIONS.md`)

- **Challenge violations first:** If a user prompt asks for a change that breaks these V2 architecture, UI/UX, privacy, or schema safety rules, push back autonomously, explain the concrete risk, and propose a compliant alternative.
- **Document overrides:** If the user explicitly decides to override a rule anyway, implement it safely AND append a `DEV-XXX` entry to [docs/v2/DEVIATIONS.md](docs/v2/DEVIATIONS.md) (and reference `DEV-XXX` in the PR description) so leadership can audit every departure from the original plan.

## Bundled Skills & Mandatory Pre-PR Audit

Core team skills are bundled under `.agents/skills/` (check that directory for the current set — including `melo-v2-guard`, `delivery-loops`, `unslop-gpt-ui`, `frontend-ui`, `convex`, `engineering-principles`, `code-review`, `grill-me`, `sync-docs`, `takomi`, `security-audit`, `verify-melo`).
- **Mandatory before opening or merging any PR into `v2`:** Run [melo-v2-guard](.agents/skills/melo-v2-guard/SKILL.md) against `git diff origin/v2...HEAD` and include its verdict table in the PR description.
- **Git Flow A:** Branch feature work as `feat/v2-<slice>` or `fix/v2-<slice>` from `origin/v2` (avoid `v2/<slice>` because Git cannot hold both `v2` and `v2/*` refs), test on your own personal Convex dev deployment (`pnpm convex:dev` + `pnpm demo:seed`), and open PRs targeting `v2`. Never push directly to shared integration/release branches (`v2`, `preview`, `pilot`, `master` — check `git branch -r` for active lines).
- **Vercel builds & branch domains:** Automatic Git-triggered deployment creation is disabled via `vercel.json` (`git.deploymentEnabled: false`) across the repo root and workspace apps so normal PR pushes never consume Vercel's daily deployment-creation cap. Environment domains follow branch prefixes such as `pilot-*.meloschool.com` (`pilot`), `preview-*.meloschool.com` (`preview`, plus standalone preview projects like `melo-sites-preview`), and production domains (`master`). **Always cross-check live Vercel project domain bindings** (e.g. `vercel api /v9/projects/<project>/domains`) and changed files rather than assuming which apps are bound or need rebuilding. After explicit deployment approval, run `.github/workflows/deploy-vercel.yml` (`scripts/deploy-vercel.mjs`), choosing `target` (`preview` / `pilot` / `production`) and the leanest app scope (`changed` to auto-detect affected apps from the live workspace dependency graph, a comma-separated app list, a single app like `melo-portal`, or `all`). Requires `VERCEL_TOKEN` (and optional `VERCEL_TEAM_ID`) in GitHub Actions Secrets.
- **Review and worker routing:** Prefer the `takomi` harness with `openai/gpt-6.2-sol` for `sol-loop` and delegated code reviews or implementation work when available; check available providers/models (such as Antigravity `gemini-4-neon`) if quota-limited or directed by the user.

## Local development configuration

- Normal local app `dev`, `build:dev`, `start`, and `prod` commands use Infisical environment `dev`, reading only `/vercel-<app>` through `scripts/infisical-dev.mjs`. Plain `build` stays untouched for CI/hosting; see README.md for bootstrap setup and the explicit `dev:local` / `start:local` fallbacks.
- Keep `.env.infisical.local` and `tmp/local-env-archive/` private and ignored. Never log bootstrap credentials or fetched secret values. Do not restore archived app dotenv files into the default Infisical startup path.
- For a new PC use `pnpm setup:dev` and supply bootstrap values privately. For an ordinary development worktree use `pnpm setup:dev --from <configured-development-checkout>` after installing dependencies. Never apply this migration over QA, Preview, or production profiles. Git carries setup code, not private files.
- Root `.env.local` remains the development Convex target selector. App injection does not sync Convex environment variables, deploy backend code, change production configuration, or alter isolated QA/Preview profiles. Those operations need their existing target checks and authorization.

## Browser verification

For feature/UI testing, isolated QA startup, or review evidence, read [verify-melo](.agents/skills/verify-melo/SKILL.md). Verify the affected feature's acceptance criteria through real user paths and retain evidence; baseline smoke checks alone are partial coverage. Use its authority and exact-target maintenance procedure for the isolated backend.

## Preview integration

Before merging into `preview`, deploying its backend, or claiming a Preview feature is tested, read [the Preview testing and branch workflow](docs/testing/PreviewWorkflow.md). The synthetic QA backend and copied-data Preview have different write permissions. Keep `_w/preview-env` and its private rollback archives; an app loading there is not permission to test outbound or payment paths. A later merge to `master` needs its own reviewed scope and Production deployment approval.

## Error tracking

- Use `@school/observability/*` for runtime error reporting; never import `posthog-js`, `posthog-node`, or `@posthog/nextjs-config` directly in apps or Convex. See [ErrorTrackingObservability.md](docs/features/ErrorTrackingObservability.md).
- Unhandled browser errors, Next.js server/API `onRequestError` faults, and `app/global-error.tsx` crashes are wired automatically across workspace apps under `apps/*`. Any new route-level `error.tsx` must call `useReportErrorBoundary(error, { app, boundary })` from `@school/observability/react` (checked by `packages/observability/src/e2e-collector.test.ts`).
- New Convex HTTP, webhook, or AI/OCR actions that catch failures and return `5xx` or persist failed job states should report via `reportConvexError` from `@school/observability/convex` only (pure V8 `fetch`; never import `/client`, `/server`, `/react`, or `/next-config` into `packages/convex`).
- Telemetry is allowlist-first for K-12 privacy: pass only reviewed static `safeMessage` values and allowlisted code labels, never raw student/guardian PII, grades, files, payment payloads, AI prompts, or raw pathnames. Keep Session Replay, autocapture, and pageviews disabled.
- Local development and QA run without PostHog credentials; do not require PostHog variables in `scripts/infisical-dev.mjs`.
