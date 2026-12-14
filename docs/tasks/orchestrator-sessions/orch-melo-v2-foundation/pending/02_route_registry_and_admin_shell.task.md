# Task 02 — Unified Route Registry, Admin Shell Overhaul & Global Search / 360° Profiles (`#153`, `#163`)

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read root `AGENTS.md`, `docs/v2/ADMIN_IA_CONTRACT.md`, `docs/v2/ARCHITECTURE.md` (§2, §6), and inspect `docs/v2/design-explorations/README.md`.
- Branch off `origin/v2` as `feat/v2-admin-shell-and-profiles`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/frontend-ui/SKILL.md` | Banking-grade clarity across desktop & mobile |
| `.agents/skills/engineering-principles/SKILL.md` | Single canonical route registry, zero duplicate nav sources |
| `.agents/skills/unslop-gpt-ui/SKILL.md` | Clean UI labels and empty/error states |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |
| `.agents/skills/verify-melo/SKILL.md` | Multi-role browser verification |

---

## Objective
1. **Unify the Route & Capability Registry in `@school/shared`:** Merge `workspace-navigation.ts` and `workspace-capability-matrix.ts` into one canonical registry mapping all `apps/admin` routes to the 5 stable domains (`Finance`, `Academics`, `People`, `Admissions`, `Operations`) + `Home`, supporting `workspace: "admin" | "teacher" | "gate" | "ops"`.
2. **Close RBAC Shell Leaks:** Give `/admin/dashboard` explicit capability requirements (remove `required: []`), block the unmanaged-legacy bypass (`workspace-route-access.ts:153`) for standalone routes, add `resolvePostSignInRoute(access)` + validate `callbackUrl` in `apps/admin/app/sign-in/page.tsx:36` as a same-origin relative path only (closing the open redirect), test direct URL navigation as every role, and ensure every `apps/admin/app/**/page.tsx` is verified by a CI test against the registry. Keep Next.js redirects for any moved legacy paths.
3. **Adopt `@school/ui` `AppShell` in `apps/admin`:** Import `@school/ui/tokens.css` in the consuming layout, scope resolved theme mode via `SchoolThemeProvider` to migrated screens, and implement the 4 converged IA invariants (role-adaptive Home Pulse + Action Queue, stable 5-domain rail, mobile bottom nav ≤ 5 items + More, persistent Class/Term context). Extract `DataTable` and `RecordInspector` into `@school/ui` from real screens as needed.
4. **Global Search (`#153`) & 360° Profiles:** Build RBAC-filtered `⌘K` + tappable topbar Global Search across Students, Staff, Classes, and permitted routes, linking directly to unified Student 360°, Staff 360°, and Class 360° pages (`Fees | Results | Attendance | Roster` tabs). Fold in `#163` (RBAC bulk report-card certification view) cleanly under Academics.

## Acceptance Criteria
- [ ] Single canonical route registry in `@school/shared` drives both navigation and route authorization; CI test fails if any `page.tsx` is unregistered.
- [ ] `/admin/dashboard` requires explicit capability; `resolvePostSignInRoute` routes each role cleanly.
- [ ] Admin shell uses `@school/ui` primitives with semantic light/dark tokens (Light Mode default for pilot; zero new hardcoded light-only slate colors).
- [ ] Global Search returns only caller-permitted records/routes; Class 360° preserves class context across Fees / Results / Attendance / Roster tabs.
- [ ] Existing `packages/shared` tests (including `WorkspaceNavbar` tests) remain green or cleanly migrated; `melo-v2-guard` passes.
