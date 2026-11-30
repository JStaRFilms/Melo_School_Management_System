# Unified report card print system

**Status:** Implemented for graded reports. Narrative reports and the legacy HTML exports keep their existing paths.

## Goal and authority

Admin, Teacher, and Portal open graded report cards in Results by default. Print View shows the same A4 document that the user downloads or prints. It does not print the browser workspace or resize an HTML report to fit paper.

This is the source of truth for shared rendering. [Full-class printing](FullClassReportCardPrinting.md) owns the staff entry flow and authorization. [Report card documentation authority](ReportCardDocumentationAuthority.md) gives the reading order for related features.

## Components and data flow

| Component | Role |
| --- | --- |
| `ReportCardDigitalView` | Responsive results table and mobile subject cards, with assessments and comments. |
| `ReportCardToolbar` | Back, Results / Print View, and Export / Print. Export opens Print View instead of printing immediately. |
| `ReportCardPdfPrintView` | Builds a PDF in the client, renders visible pages with PDF.js, and offers zoom, download, and print. Print uses a same-origin Blob iframe, with a Blob tab or link as a fallback. |
| `report-card-pdf/engine.ts` | Measures and paginates a whole report in points. The template registry supplies the report sections; `pdf-lib` writes the page placements to A4 PDF bytes. |
| `ReportCardSheet`, `ReportCardPreview`, `ReportCardPrintStack`, `ReportCardBatchPrintStackV2` | Legacy HTML renderers retained for existing callers, including Remotion. The graded workspace routes no longer use them. |

The existing staff queries and Portal's issued-report selection supply `ReportCardSheetData`. PDFs are generated on demand and are not stored. [Report card sign-off and stamp](ReportCardSignOff.md) explains how the head teacher name, signature, and stamp are set and preserved. The PDF uses the certified date when one is present; it does not treat generation time as issuance.

Portal keeps Results as the default for each student and period. When the school has changed scoring settings since issuance, the user acknowledges the warning before entering Print View and before printing or downloading the unchanged copy. Staff acknowledge the warning before print or download. Admin and Teacher block single-student printing for incomplete cumulative grades. In a full-class batch, preflight selects ready reports by default. If staff include incomplete reports, every content page of each draft includes the reasons. Existing role, branch, and release checks remain in the data paths.

## Layout and paper behavior

- A4 is 595.28 × 841.89 points. Two templates are registered: **Classic Academic** (`classic`) and **Modern Editorial** (`modern`). Both use school-derived brand colors for headers and rules, independent grading-policy colors on white paper, and neutral print ink elsewhere. Unknown template IDs fall back to Classic Academic. Schools set their default template in Admin Settings; changing the school default does not change the template frozen on an already certified report.
- Auto tries one spacious page, then one compact page. If neither fits, it paginates the compact layout without scaling fonts down. Compact always uses compact spacing. Separate results & remarks opens assessments and comments on a fresh page when they exist. Single and batch staff views expose these controls. Portal uses Auto.
- Both exam table headers repeat on continuation pages, including the two-row cumulative header. Short assessment sections stay together, long sections and comments can continue, and the signature and stamp block stays intact. Page numbers restart for each student. Optional photos, signatures, and stamps fall back to initials or physical signing areas when the images cannot be loaded.
- Duplex printing inserts an unnumbered blank back only between reports when the previous student ended on an odd page. The preview count includes blank backs. Staff still select double-sided printing in the OS or printer dialog.
- Unsupported characters are normalized for the PDF's standard fonts; characters without an encodable equivalent become `?`. Long words are wrapped using the printed glyph advances.

PDF.js receives a copy of the bytes so its worker cannot consume the download data. If the canvas or worker is unavailable, download and print still work. Changing the report or layout invalidates stale output and pending export actions.

## Verification

`packages/shared/src/__tests__/report-card-pdf.test.ts` loads the generated PDFs to check A4 dimensions and extracts the actual text to verify overflow, repeat headers, content retention, and blank pages. Route tests cover print eligibility and scoring warnings. The [QA report lifecycle](../../.agents/skills/verify-melo/features/report-lifecycle.md) explains how to verify the rendered preview and downloaded file on isolated QA.

## Legacy HTML history

- **2026-07-15:** The HTML batch renderer began measuring each page after images and fonts loaded and again in print media. A 100-report Chromium stress test checked page spacing and head teacher comments. That path remains available to legacy callers.
- **2026-04-17:** The first shared HTML Print View extracted the toolbar and used A4 print CSS to undo preview transforms and escape scrolling ancestors.
