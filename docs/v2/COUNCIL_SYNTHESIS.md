# Melo V2 Foundation — Architecture Council Synthesis

Before committing the `v2/foundation` baseline (`v2-foundation-v0`), the locked V2 blueprint was reviewed against the live codebase (`origin/master` `6a0cc734`) by the Architecture Council.

## Council Scorecard

| Delegate | Provider / Model | Round 1 Score | Status |
| --- | --- | --- | --- |
| **Claude Opus 5.5** | `antigravity_2` / `claude-opus-5-5` (high) | **6/10** | Completed — full codebase audit |
| **Gemini 4 Neon** | `antigravity_2` / `gemini-4-neon` (high) | **6.5/10** | Completed — full codebase audit |
| **GPT-6.2 Sol** | `codex` / `gpt-6.2-sol` (high) | **6/10** | Completed post-quota-reset against `v2-foundation-v0` (`7d5624f8`) |
| **Gemini 4 Neon (Live-Code Pass)** | `antigravity` / `gemini-4-neon` (high) | **6.5/10** | Completed post-quota-reset against live `v2` (`58f2857a`) |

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

---

## GPT-6.2 Sol Post-Baseline Hardening Additions (Baked Into `v2`)

Inspecting `v2-foundation-v0` (`7d5624f8`), GPT-6.2 Sol identified five additional repo-specific gaps now resolved in `ARCHITECTURE.md`, `ROADMAP.md`, `TEAM_ONBOARDING.md`, `AGENTS.md`, `melo-v2-guard`, and Tasks `01`–`04`:

| # | GPT-6.2 Sol Finding (Verified in Repo) | Resolution Baked Into `v2` |
| --- | --- | --- |
| **7** | **Legacy billing dual-path & sponsor-credit schema trap:** Manual payments & verified Paystack events already converge on `createPaymentAndAllocation` (`billing.ts:1080`), `billingPayments.invoiceId` is required (`schema.ts:2926`), invoice return validators/summaries assume a `feePlanId`, and request `idempotencyKey` alone can't reconcile cross-channel duplicate settlements. | Cut over `createPaymentAndAllocation` into `postLedgerEntry` (zero parallel write paths); add canonical settlement identity (`(schoolId, provider, externalSettlementRef)`) + unmatched-transfer reconciliation; widen `billingPayments.invoiceId` or introduce ledger-backed `sponsorCredits` for unallocated bulk credits; widen ad-hoc invoice return validators/summaries; bind `approvalRequests` to exact arguments + target version/hash and consume atomically on post. |
| **8** | **Unmanaged legacy account RBAC bypass (`workspace-route-access.ts:153`):** Default capability resolver bypasses the matrix for explicitly unmanaged legacy accounts. | Require canonical membership + explicit capabilities for `/gate` and `/ops` (no unmanaged-legacy bypass), authorize sign-in/redirect callbacks, and test direct URL navigation as every role. |
| **9** | **Gate lease must purge/suppress cache, not just show a banner:** Expired IndexedDB still holds photos/clearance; branch switch, sign-out, or revoked access on reconnect were underspecified. | Scope gate IndexedDB cache by `(schoolId, branchId, sessionId, deviceId)`; **suppress** clearance badges on lease expiry until refreshed; **purge** IndexedDB on sign-out, branch switch, or revocation; keep break-glass reveal strictly **online-only** and recheck current membership/capability on offline event replay. |
| **10** | **Token CSS import & exact favicon root cause (`WorkspaceNavbar.tsx:177`):** Consuming app layouts don't yet import `@school/ui/tokens.css`, `SchoolThemeProvider.tsx:40` still derives light legacy tokens, and Admin declares multiple static `<link rel="icon">` tags while `WorkspaceNavbar` only rewrites the first match. | Require importing `@school/ui/tokens.css` in the first consuming app layout (scoping resolved theme mode to migrated screens); give favicon metadata one tenant-aware owner, replace/remove ALL competing static icon links, and test switching back to a school without a logo. |
| **11** | **Preview divergence (28 Preview-only commits) & Phase 1 `www` focus:** Blind branch promotion `v2 -> preview` risks mixing unrelated ancestry; over-scoping `apps/www` steals QA time from core billing parity. | Require exact reviewed commit-set promotion (`docs/testing/PreviewWorkflow.md`) + staged indexes before dependent readers + synthetic Paystack TEST verification; focus Phase 1 `apps/www` on one sharp branded payment-story page + demo CTA first so QA prioritizes end-to-end bursar ↔ parent balance/receipt parity. |

---

## Gemini 4 Neon Live-Code Hardening Additions (Baked Into `v2`)

Auditing the live `v2` tree (`58f2857a`), Gemini 4 Neon (`antigravity`) caught four Day-1 runtime/wiring defects and three Phase-1 task boundary gaps that are now fixed directly in code and Takomi task specs:

| # | Gemini 4 Neon Live-Code Finding | Resolution Baked Into `v2` |
| --- | --- | --- |
| **12** | **Strict pnpm missing `@school/ui` dependency & non-Tailwind `apps/apply`:** Adding `@school/ui` to `next.config.js` `transpilePackages` without declaring `"@school/ui": "workspace:*"` in app `package.json` fails under strict pnpm resolution; `apps/apply` also has no Tailwind CSS installed yet. | Added `"@school/ui": "workspace:*"` to `apps/{admin,platform,portal,sites,teacher,www}/package.json` (plus lockfile sync) and removed premature `@school/ui` transpilation from `apps/apply/next.config.js`. |
| **13** | **Missing `@school/ui/tokens.css` imports in consuming layouts:** Neither `apps/admin/app/layout.tsx` nor `apps/www/app/layout.tsx` imported `@school/ui/tokens.css`, leaving `--melo-*` CSS variables unset on initial V2 screens. | Imported `@school/ui/tokens.css` before `./globals.css` in both `apps/admin/app/layout.tsx` and `apps/www/app/layout.tsx`. |
| **14** | **Dark-mode primary text contrast failure & light-locked `SchoolThemeProvider`:** Using raw `--school-primary` as foreground text (`text-ui-accent`) on dark surfaces (`#162420`) fails WCAG contrast for dark school brands (e.g. `#173731`, `#0f172a`), and `SchoolThemeProvider` didn't accept `mode`. | Added WCAG-checked `--school-primary-foreground` to `deriveSchoolTheme` (`packages/shared/src/theme/themeDerivation.ts`), exposed `mode?: ThemeMode` on `SchoolThemeProvider`, mapped `ui.accent-fg` in `packages/ui/tailwind-preset.js`, and switched `AppShell` active nav text to `text-ui-accent-fg`. |
| **15** | **Task-level Day-1 edge cases:** `apps/admin/app/icon.png` conflicts with static `metadata.icons`; `apps/admin/app/sign-in/page.tsx:36` pushes unvalidated `callbackUrl` (open-redirect risk); `billingShared.ts` major-unit Naira floats need one canonical boundary into V2 kobo integers. | Pinned `apps/admin/app/icon.png` removal in Task `01`, strict same-origin relative `callbackUrl` validation in Task `02`, and a single canonical `nairaToMinor` / `minorToNaira` conversion helper in `billingShared.ts` in Task `03`. |
