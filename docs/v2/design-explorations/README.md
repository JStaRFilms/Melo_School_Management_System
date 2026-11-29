# Admin Shell Design Explorations (Reference Pack)

These interactive HTML prototypes and PDF notes are **exploration material for the design & frontend team (Johanan, Michael, Justina)** — **not** final pixel specs.

Open any `.html` file directly in Chrome/Edge (they work completely offline with zero build step) to test role switching (**Proprietor / Bursar / Principal / Admissions**), **Light / Dark / System**, **Melo Forest & Cream vs custom school tenant branding**, and **Desktop / Tablet / Phone** layouts.

## Included Files

1. [`claude-admin-shell-concepts.html`](claude-admin-shell-concepts.html) — 4 interactive concepts (*Pillars + Pulse*, *Class Spine*, *Queue-first*, *Command Workbench*) with accessible status-ring border patterns (solid / dashed / dotted) and a 5-baseline critique table.
2. [`chatgpt-navigation-lab.html`](chatgpt-navigation-lab.html) — 4 interactive concepts (*School Atlas*, *Role Desk*, *Context Compass*, *Action Ledger*) with responsive desktop/tablet/phone container switching and `Ctrl/⌘K` overlay.
3. [`chatgpt-admin-workspace-exploration.pdf`](chatgpt-admin-workspace-exploration.pdf) — 10-page IA synthesis establishing the 4 architectural principles, mobile bottom-nav patterns, and shared component responsibility map.
4. [`opus-melo-admin-shell-lab.html`](opus-melo-admin-shell-lab.html) — Deep interactive shell lab exploring Class Matrix, Logbook, tenant swapping, and mobile views.

## What Is LOCKED vs OPEN for the Team

### LOCKED (Architecture & System Contracts — see `../ADMIN_IA_CONTRACT.md`)
- Single RBAC-governed `apps/admin` (no splitting Principal/Bursar into separate apps).
- `/gate` and `/ops` are strictly isolated standalone layouts with zero admin sidebar chrome.
- The **4 IA invariants**: stable 5-domain rail (RBAC-filtered), unified Class/Student/Staff 360° entities, role-adaptive Home Pulse/Decisions, and persistent entity context across module jumps.
- One canonical route & capability registry in `@school/shared`.
- Shared primitives built in `@school/ui` (`packages/ui`) with light/dark semantic tokens and protected semantic status colors (Green = Paid/Ready, Amber = Part-paid/Pending, Red = Unpaid/Urgent — never overridden by tenant branding).

### OPEN (Design Craft — Owned by Johanan, Michael & Justina)
- Visual hierarchy, typography pairings, spacing rhythm, card density, micro-interactions, and banking-app visual craft.
- Page-by-page layouts for Collections Boss View, Student Photo Grid, Results Certification, Admissions Waitlist, and `apps/www`.
- Refining or remixing the exact layout balance between sidebar, top bar, entity tabs, and slide-over drawers — so long as it obeys the locked invariants above (or logs an explicit architectural override in `../DEVIATIONS.md`).
