# First Bell Admin navigation

Staff can search a domain by task and move between related class pages without picking the same class again.

## Find a page

The Admin shell uses `@school/shared` to derive Home, the five domains, and task groups from the route registry. The directory receives only pages allowed by the same access and module checks as the Admin layout. It can be opened from the desktop rail or phone dock. More searches across the available domains. The existing header search and keyboard shortcuts still search pages and records. Gate and Ops use their own layouts.

## Stay with the class

The context bar shows the class, branch, term, and session. Related links appear in this order: Students, Score Entry, Report Cards, Collections, Billing & Invoices, Timetable & Cover, Classes, and Seat Capacity & Waitlists. Each link carries `schoolId`, `classId`, `sessionId`, and `termId`. A link appears only if the route is enabled for the branch and the viewer has its capability. Back returns to the preceding URL.

Students and Classes work at the session level and carry the term for related pages. Score Entry still requires a subject and lets staff keep or discard a local score draft before leaving. Report Fields and Class Result Release keep the class selection within the Report Cards workflow. Billing opens the filtered invoice list; other billing views keep their normal scope. Timetable opens the selected class in the linked term and keeps the term attached to class views, not staff arrivals or the cover desk. Capacity uses the active admissions period; a link for another period is rejected rather than changing the selected class.

Pages validate linked IDs using authorized reads. Billing and Timetable use read-only lookups under their existing route capabilities. A mismatched branch does not switch the staff member's branch. No database schema, ledger, or stored preferences change.

## Browser acceptance

The original navigation browser verification was deferred under [DEV-002](../v2/DEVIATIONS.md). Use isolated synthetic accounts and a class with an active session and term. Check the eight links on a phone, including scrolling the bar without shifting the page. Follow the class across domains and back, and repeat with finance-only and score-entry accounts. Paste a URL with another branch or a mismatched term and check that it does not open a different class. Edit a score and choose another class view: staying must retain the edit, and saving the local draft before leaving must restore it when the same sheet is reopened. No live score or payment writes are needed.
