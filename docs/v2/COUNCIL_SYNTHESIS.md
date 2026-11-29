# Melo V2 Foundation — Architecture Council Synthesis

Before committing the `v2/foundation` baseline (`v2-foundation-v0`), the locked V2 blueprint was reviewed against the live codebase (`origin/master` `6a0cc734`) by the Architecture Council.

## Council Scorecard

| Delegate | Provider / Model | Round 1 Score | Status |
| --- | --- | --- | --- |
| **Claude Opus 5.5** | `antigravity_2` / `claude-opus-5-5` (high) | **6/10** | Completed — full codebase audit |
| **Gemini 4 Neon** | `antigravity_2` / `gemini-4-neon` (high) | **6.5/10** | Completed — full codebase audit |
| **GPT-6.2 Sol** | `codex` & `takomi` (`gpt-6.2-sol`) | `no score` | Unavailable during session — ChatGPT subscription quota limit reached (not silently substituted) |

*Synthesizer:* Gemini 4 Neon (orchestrator).

---

## Convergent Repo-Grounded Findings & Exact Resolutions Baked Into Option A

Both completed reviewers independently flagged the exact same six real-codebase landmines:

| # | Council Finding (Verified in Repo) | Resolution Baked Into `v2/foundation` |
| --- | --- | --- |
| **1** | **Dual-source ledger drift & required `feePlanId`:** `packages/convex/schema.ts` (`studentInvoices`) stores mutable float balances written in ~13 places across `billing.ts` / `billingShared.ts`, requires `feePlanId` (blocking ad-hoc bills), and rejects manual payments exceeding `balanceDue` (blocking bulk sponsor credits). | Locked **Single-Writer Atomic Write-Through** in `ARCHITECTURE.md §3`: `ledgerEntries` uses integer `amountMinor` (kobo) + `(schoolId, idempotencyKey)` index; `postLedgerEntry` atomically updates `studentInvoices` in the same mutation; `feePlanId` widens to `v.optional` + `origin: "fee_plan" | "adhoc"`; bulk sponsor credits flow through `paymentAllocations`. |
| **2** | **Non-admin lockout & route registry fragmentation:** `apps/admin/app/page.tsx`, `sign-in/page.tsx`, and `workspace-route-access.ts` hard-require `role === "admin"`, `/admin/dashboard` has `required: []` (leaking dashboard to gate accounts), and routes live across `workspace-navigation.ts`, `workspace-capability-matrix.ts`, and `product-modules.ts`. | Locked **Single Canonical Route & Capability Registry in `@school/shared`** (`ADMIN_IA_CONTRACT.md §3`, keeping `@school/ui` purely presentational), explicit dashboard capability, `resolvePostSignInRoute(access)`, separate `StandaloneRoleWorkspace` for `/gate` & `/ops`, and CI test checking every `page.tsx` is registered. |
| **3** | **Silent Tailwind purge & missing `transpilePackages` for `@school/ui`:** None of the 7 apps list `@school/ui` in `next.config.js` `transpilePackages` or scan `packages/ui/src` in `tailwind.config.js` `content`, and zero apps configure `darkMode: "class"`. | Wired `@school/ui` as **source-only TypeScript** (zero extra build step slowing Turbo `--concurrency=1`), exported a shared `tailwind-preset.js`, and wired `transpilePackages`, Tailwind `content` globs, and `darkMode: "class"` across the monorepo apps right inside `v2/foundation`. |
| **4** | **Light-only theme derivation & 6,600 legacy hardcoded slate classes:** `packages/shared/src/theme/themeDerivation.ts` hardcoded light-only surfaces/contrast (`CONTRAST_DARK_TEXT`), and legacy V1 screens have ~6,600 hardcoded slate/gray classes. | Extended `themeDerivation.ts` additively with `MELO_BRAND_PALETTE` (Forest & Cream), `PROTECTED_SEMANTIC_TOKENS_DARK`, and `deriveSchoolTheme(primary, accent, mode)` while keeping 100% backward compatibility. Documented honestly: all new/migrated V2 surfaces are dark-mode-ready from day 1; legacy screens stay light until migrated; dark toggle ships after visual QA. |
| **5** | **Schema merge conflicts & copied-data Preview breakage:** `packages/convex/schema.ts` (~4,764 lines) and `schemaCoverageRegistry.json` will thrash under 5 parallel devs, and any required new field on existing tables breaks `expert-giraffe-253` Preview deploys. | Mandated modular V2 schema files (`packages/convex/schema/v2*.ts`), **widen-only `v.optional(...)`** on all existing tables, and `staged: true` on large-table indexes — enforced in `AGENTS.md` and `melo-v2-guard`. |
| **6** | **Over-engineering risk on `#151` & `@school/ui` bloat:** Both reviewers independently recommended cutting a premature generic `undoSnapshot` framework (wrong for ledgers anyway!) and keeping Option A `@school/ui` lean rather than scaffolding 14 speculative components. | Scoped `#151` Phase 1–2 to **pure `preview*` dry-run queries + domain `approvalRequests` + idempotent reversible mutations** (evolving to MCP in Phase 3). Shipped `@school/ui` with **6 high-leverage primitives + tokens + preset** (`AppShell`, `DomainNav`, `ContextBar`, `PageHeader`, `StatusBadge`, `MetricCard`), letting real Phase 1 screens drive the next extractions (`DataTable`, `StatusGrid`, `RecordInspector`, `ActionQueue`). |
