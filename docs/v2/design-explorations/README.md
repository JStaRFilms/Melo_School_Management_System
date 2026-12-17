# Admin Shell Design Explorations (Reference Pack)

These interactive HTML prototypes and PDF notes are **exploration material for the design & frontend team (Johanan, Michael, Justina)** — **not** final pixel specs.

Open any `.html` file directly in Chrome/Edge (they work completely offline with zero build step) to test role switching (**Proprietor / Bursar / Principal / Admissions**), **Light / Dark / System**, **Melo Forest & Cream vs custom school tenant branding**, and **Desktop / Tablet / Phone** layouts.

## Admin implementation handoff

[Home · First Bell](https://doop.design/c/yDCUiwC-AF?page=7n8BlCdzqZ) is the approved Admin design direction. It includes desktop and mobile, light and dark mockups for the Proprietor, Principal, Bursar and Admissions Officer. [Page 5 · C · Calm hierarchy](https://doop.design/c/yDCUiwC-AF?page=OkUi_of2vy), Page 3 · Version B and the other studies are historical references. For each new or redesigned Admin page, send a brief to the designer in [Design Role-Based Admin Home Screens](t3-thread://v2/523736d1-4feb-4a1f-b38b-47f78188c73e/409dc34b-0236-4d20-9a5f-7d224e13e01b). Describe the jobs the page must support and the constraints, and give the designer room to choose the layout. Share the Doop link for review and wait until the user says to build. The user may request revisions directly in the design thread; recheck the latest mockups and feedback before implementing with shared components.

- **Finance references:** [Collections](https://doop.design/c/yDCUiwC-AF?page=tTekpARw1y) and [Billing & Invoices](https://doop.design/c/yDCUiwC-AF?page=6UOvEFOiap) are approved as separate pages. Collections is read-only. Billing handles the existing authorized invoice and payment operations.
- **Academics reference:** The approved [Results & Report Cards](https://doop.design/c/yDCUiwC-AF?page=5-TZNSAc_7) design combines class readiness with full learner review. Previous and Next work in the review and the printable preview. Certification saves one report; class release is a separate action. The prototype’s branch picker does not expand the current route’s default-branch scope. Student 360°, the ring grid, and the Fees → Results shortcut are outside this build.
- **Student records reference:** The approved [Student drawer and full profile](https://doop.design/c/yDCUiwC-AF?page=eoGw9e1_ww) is the follow-up to the original Report Cards design. Use the same drawer in Students, Collections and Report Cards. The student’s name is the only link to the full profile; keep the existing invoice actions in place.
- **Staff permissions and branch switching:** Use the approved [Staff permissions and branch switcher board](https://doop.design/c/yDCUiwC-AF?page=5kwV-SRQyD). Built-in role previews open in a right drawer instead of expanding in the gallery so the cards stay the same height.
- **Hierarchy:** Keep one shared shell and put each role’s next action first. On mobile Home, put the work queue above the supporting metrics. The Home mockups illustrate priorities; they do not grant permissions or require features that have not shipped.
- **Approval boundary:** This approves the visual direction, not production behavior or live data. The frames contain illustrative records and states. Implement controls against authorized workflows and confirmed server state; do not copy sample claims into the live app. This selection does not change the marketing-site scope or the architecture contracts.

- **Mobile:** Use a bottom bar with a recognisable icon above each short visible label. Give the active item a distinct shape and `aria-current="page"`; hide decorative icons from assistive technology. Keep targets at least 44 × 44 CSS pixels, reserve space for the bar and device safe area, and use at most five items: Home, permitted role domains, More.
- **Appearance:** Follow First Bell’s Manrope typography, compact work lists, Cream canvas, Forest text, Pine controls and selective Lime emphasis. Ship light mode first and use the matching dark frames for adaptations. Forest & Cream is Melo’s brand and the unbranded fallback; a school’s primary and accent colours still drive its branded controls. Payment and readiness statuses keep their own semantic colours, labels and border styles.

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
