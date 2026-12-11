# Task 01 — `apps/www` Forest & Cream Rebuild + Dynamic School Favicon Hardening

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read root `AGENTS.md`, `docs/v2/ARCHITECTURE.md` (§6), and `docs/v2/TEAM_ONBOARDING.md`.
- Branch off `origin/v2` as `feat/v2-www-forest-cream-and-favicons`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/frontend-ui/SKILL.md` | Distinctive editorial & interactive marketing UI |
| `.agents/skills/unslop-gpt-ui/SKILL.md` | Keep public copy concrete, zero unsupported claims |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |
| `.agents/skills/verify-melo/SKILL.md` | Browser verification & responsive visual proof |

---

## Objective
1. Rebuild `apps/www` in Melo's new **Forest & Cream** brand (`#173731`, `#146D59`, `#D5EC7D`, `#FAF6EB`) using `@school/ui` tokens (importing `@school/ui/tokens.css` in the root layout) — replacing the legacy gold & black palette.
2. **Keep Phase 1 tightly scoped** to one sharp branded **payment-story homepage + demo CTA** (school sets/approves fees on a laptop → parent gets alert & pays on their phone → school sees clearance instantly) so maximum QA bandwidth stays on end-to-end bursar ↔ parent payment parity.
3. **Harden dynamic school favicons** across school-facing apps (`admin`, `portal`, `teacher`, `apply`, `sites`): give favicon metadata one tenant-aware owner, resolve the conflict between Next.js auto-injected `apps/admin/app/icon.png` and static `metadata.icons` in `apps/admin/app/layout.tsx:18-22`, fix `WorkspaceNavbar.tsx:177` (which currently rewrites only the first matching `<link>`), and test switching from a branded school to a school *without* a logo.

## Acceptance Criteria
- [ ] `apps/www` adopts Forest & Cream semantic tokens (`@school/ui`) with zero dark-mode token violations and clean mobile/desktop responsiveness.
- [ ] Homepage clearly demonstrates the school-to-parent payment workflow and includes a working demo request path.
- [ ] Unsubstantiated marketing claims are audited and removed via `unslop-gpt-ui`.
- [ ] Tenant favicon resolution uses metadata/server-first + cache-busting `?v=<updatedAt>` and cleans competing `<link rel="icon">` tags on tenant load/switch.
- [ ] `pnpm --filter @school/www build`, `node scripts/audit-theme-colors.mjs`, and `melo-v2-guard` pass cleanly.
