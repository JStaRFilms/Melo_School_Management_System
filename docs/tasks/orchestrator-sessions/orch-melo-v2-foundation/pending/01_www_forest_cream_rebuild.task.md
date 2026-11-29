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
1. Rebuild `apps/www` in Melo's new **Forest & Cream** brand (`#173731`, `#146D59`, `#D5EC7D`, `#FAF6EB`) using `@school/ui` tokens — replacing the legacy gold & black palette.
2. Center the homepage narrative on the **end-to-end school payment story**: school sets/approves fees on a laptop → parent gets alert & pays on their phone → school sees clearance instantly, leading directly into **Book a School Demo**.
3. **Harden dynamic school favicons** across school-facing apps (`admin`, `portal`, `teacher`, `apply`, `sites`) so browsers reliably display the tenant's school logo instead of falling back to Melo's default icon.

## Acceptance Criteria
- [ ] `apps/www` adopts Forest & Cream semantic tokens (`@school/ui`) with zero dark-mode token violations and clean mobile/desktop responsiveness.
- [ ] Homepage clearly demonstrates the school-to-parent payment workflow and includes a working demo request path.
- [ ] Unsubstantiated marketing claims are audited and removed via `unslop-gpt-ui`.
- [ ] Tenant favicon resolution uses metadata/server-first + cache-busting `?v=<updatedAt>` and cleans competing `<link rel="icon">` tags on tenant load/switch.
- [ ] `pnpm --filter @school/www build`, `node scripts/audit-theme-colors.mjs`, and `melo-v2-guard` pass cleanly.
