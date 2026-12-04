# Full Class Report Card Printing

**Status:** Implemented

## Goal

Add a clear `Print Full Class` action to the class report-card screen so admins and teachers can print every student report card in the selected class, session, and term in one run.

## Canonical Boundary

This document owns the batch-print entry flow, query behavior, and print lifecycle for admin and teacher report-card pages.

- For the shared preview and print rendering architecture, use `docs/features/UnifiedReportCardPrintSystem.md` as the source of truth.
- If this document and the unified print doc disagree about toolbar placement, scaling, or print CSS, the unified print doc wins.

## Why This Feature Exists

The current class-level batch flow improved navigation:

- jump to any student
- move with previous/next
- print one student at a time

That is much better than reopening report cards individually, but it still falls short of the earlier Excel-style workflow where staff could print the whole class in one go once results were ready.

## Scope

- Admin and Teacher use `Print Full Class` to open the PDF view for the selected class, session, and term.
- The class query and roster order stay the same. Multi-class jobs, custom ordering, and per-student zip downloads are out of scope.
- Missing prior-term scores, unrecorded subjects, or an unversioned current grading policy exclude only the affected reports by default. Staff can print the rest of the class or explicitly include affected reports as marked drafts.

## Components

### Client

`ReportCardBatchNavigator` adds `printClass=1` to the existing report link. Both graded routes verify the selected class before loading its batch. Admin still routes narrative batches to their separate issued-report print flow.

`ReportCardBatchPreflight` lists ready reports and the reasons other reports need attention. Selection resets with the class, session, or term. `ReportCardPdfPrintView` shows the PDF for the current selection, its page count, layout, and duplex controls. It does not open the browser print dialog automatically or leave the batch when that dialog closes.

### Server

- extend `packages/convex/functions/academic/reportCards.ts`
  - add `getClassReportCards`
  - reuse the existing single-student report-card composition rules
  - enforce the same admin/teacher access rules for the selected class

## Data Flow

### 1. Start Full-Class Print

1. User opens a student report card inside a class run.
2. User clicks `Print Full Class`.
3. Client switches the report-card page into class-print mode for the selected class/session/term.
4. Client requests the full class report-card stack from Convex.

### 2. Build the class PDF

1. Convex validates access to the class, session, and term. It builds a report-card payload for each student in roster order.
2. The client classifies each report and selects the ready students in roster order. If staff opt into an incomplete report, each of that student's content pages shows `Draft / Incomplete` and the reasons. An empty selection does not build a PDF.
3. With duplex enabled, the client inserts a blank back after odd-length reports when another student follows. The live count includes those blanks.

### 3. Export or return

Staff choose **Print** or **Download PDF** when ready. If any selected issued report has a scoring-policy warning, they must acknowledge it before that action. **Back** removes `printClass=1` and returns to the class report-card screen.

## Error handling and acceptance

- Unauthorized or unverified class links must not open the PDF view.
- Loading, a missing roster, and an empty selection must not offer PDF export. An incomplete cumulative report still cannot be printed in the single-student view.
- A complete batch shows the exact page count before export. Layout and duplex updates rebuild the same ordered reports and invalidate stale export actions.

## Implementation Notes

### Backend

- `packages/convex/functions/academic/reportCards.ts` now exposes:
  - `getClassReportCards`
  - shared class-access validation for report-card batch flows
  - a shared student report-card builder used by both single-student and full-class queries
- the full-class query reuses the same report-card composition rules as single-student export so comments, next-term date, student photo, and school logo stay consistent

### Frontend

Both staff pages wrap the search-parameter-driven content in `Suspense` for Next.js prerendering. Narrative class printing and the compatibility export `ReportCardBatchPrintStackV2` do not use the graded PDF path.

## Documentation Note

- Treat this file as the authoritative doc for class-print orchestration only.
- Treat `docs/features/UnifiedReportCardPrintSystem.md` as the authoritative doc for shared print rendering behavior.

## Historical verification

The entries below describe the legacy DOM print stack, not the current graded PDF path.

- `convex dev --once --typecheck enable`
- `corepack pnpm -C packages/convex exec tsc --noEmit --incremental false --pretty false`
- `corepack pnpm -C apps/admin exec tsc --noEmit --incremental false --pretty false`
- `corepack pnpm -C apps/teacher exec tsc --noEmit --incremental false --pretty false`

### 2026-05-04 Batch Print Isolation Pass

- Added `ReportCardBatchPrintStackV2` as a batch-only wrapper around the existing `ReportCardSheet`.
- Admin and teacher `printClass=1` now render through the V2 batch stack.
- Single-student printing was intentionally left on the existing `ReportCardToolbar` + `ReportCardPreview` flow.
- Verification run:
  - `corepack pnpm -C packages/shared exec tsc --noEmit --incremental false --pretty false`
  - `corepack pnpm -C apps/admin exec tsc --noEmit --incremental false --pretty false`
  - `corepack pnpm -C apps/teacher exec tsc --noEmit --incremental false --pretty false`

### 2026-05-04 Batch Print CSS Ordering Fix

- Corrected `ReportCardBatchPrintStackV2` so its batch-only print CSS is inserted after the shared sheet print CSS.
- This prevents the shared single-print `.rc-print-root { position: fixed; }` rule from overlaying every class report card onto one printed page.
- Batch pages now use isolated `.rc-batch-print-v2-page` rules with one A4 page per report card and sizing aligned with the existing single-print A4 path.
- Single-student printing remains unchanged.

### 2026-05-06 Batch Print Pagination Fix (Flex Ancestor Isolation)

**Problem:** Batch print was rendering a blank page, then a single page with mixed content from two students, despite data loading correctly (7 report cards confirmed via debug badge). Three bugs were stacked:

1. **`body > *:not(.rc-batch-print-v2-root) { display: none }`** hid `#__next` (the Next.js root), which contains the batch root itself → blank page.
2. **Removing the single-print style tag** via `document.getElementById().remove()` was immediately undone because `ReportCardSheet.ensurePrintStyles()` re-injects it during every render (the guard checks `getElementById`, finds nothing, re-creates the tag).
3. **`page-break-after: always` was silently ignored** because every ancestor of the batch root was `display: flex` or had `overflow: hidden` (from `WorkspaceNavbar`'s sidebar layout: `div.flex.h-screen.overflow-hidden > div.flex.flex-col.flex-1 > main.flex-1.overflow-y-auto`). Chrome does not honor CSS page-break rules inside flex/grid containers.

**Solution:** Replaced the CSS-only isolation approach with a JavaScript DOM-walk strategy (same technique as `react-to-print`):

- **`isolateForPrint(element)`** walks from the batch root up to `document.body`:
  - Every **sibling** at each level gets `.rc-batch-print-hide` (hidden via `display: none` in `@media print`).
  - Every **ancestor** gets `.rc-batch-print-ancestor` which forces `display: block !important; overflow: visible !important; position: static !important; height: auto !important` in `@media print`.
- This flattens the entire flex ancestor chain to plain block layout during print, enabling Chrome to correctly paginate `page-break-after: always` on each `.rc-batch-print-v2-page`.
- The batch root stays in **normal document flow** (no `position: absolute/fixed`), so the browser sees N distinct 297mm-tall blocks and creates N print pages.
- On cleanup (unmount), all added classes are removed, restoring the normal flex sidebar layout.

**Key design decisions:**
- Single-print styles are **left untouched** — no removal, no race conditions. The batch print CSS overrides `.rc-print-root` with higher specificity (`.rc-batch-print-v2-page .rc-print-root`) and `!important`.
- The `onReady` callback uses a **double `requestAnimationFrame`** to ensure the browser has fully painted all pages before triggering `window.print()`.
- Single-student printing remains completely unaffected — the DOM-walk classes are only present while the batch component is mounted.

**Files modified:**
- `packages/shared/src/components/ReportCardBatchPrintStackV2.tsx` — complete rewrite with `isolateForPrint()` DOM walk
- `apps/admin/app/assessments/report-cards/page.tsx` — callback-driven print trigger (replaces blind `setTimeout`)
- `apps/teacher/app/assessments/report-cards/page.tsx` — same callback-driven print trigger

**Verification:** All three packages pass `tsc --noEmit`. Tested with 7-student class on teacher portal — print preview shows 7 pages, one per student.

### 2026-07-15 Batch Print Per-Page Fit Hardening

**Problem:** The fixed 297mm batch wrapper correctly separated students, but `overflow: hidden` clipped bottom comments whenever an individual report card was slightly taller than the 281mm printable content area. The issue became more visible later in larger class runs.

**Solution:**
- Wait for both report-card images and web fonts before declaring the stack ready.
- Measure every `.rc-sheet` independently rather than deriving one scale for the entire class.
- Re-run the measurement during `beforeprint` / print-media activation so Chromium's actual print layout is authoritative.
- Store a page-local `--rc-batch-scale` value and uniformly downscale only pages that exceed the printable A4 content height.
- Reserve 4mm of vertical safety space for browser rounding and font-metric differences.
- Keep each `.rc-batch-print-v2-page` fixed at exactly 210mm × 297mm with independent page breaks, so no scale or position accumulates between students.

**Verification:**
- Shared typecheck and targeted lint pass.
- Shared tests include a deterministic 100-student no-drift scale check.
- A Chromium print-media stress run rendered 100 report cards at exactly 297mm page intervals with zero sheet or visible head-teacher-comment overflows on the first, 50th, and 100th pages.
- A generated 100-page Chromium PDF with varied 14/15-subject layouts and different comment lengths contained the correct class-teacher and head-teacher comment markers on every corresponding page, with no spillover or missing comments.

