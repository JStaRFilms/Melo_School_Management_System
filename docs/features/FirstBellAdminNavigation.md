# First Bell Admin navigation

Staff can search a domain by task and move between Report Cards, Collections, and Students without picking the same class again.

## Find a page

The Admin shell uses `@school/shared` to derive Home, the five domains, and task groups from the route registry. The directory receives only pages allowed by the same access and module checks as the Admin layout. It can be opened from the desktop rail or phone dock. More searches across the available domains. The existing header search and keyboard shortcuts still search pages and records. Gate and Ops use their own layouts.

## Stay with the class

The context bar shows the class, branch, term, and session. The three participating pages use `schoolId`, `classId`, `sessionId`, and `termId` in the URL. A related link appears only when the destination is available in this branch and the viewer has its capability. Links add a history entry, so Back returns to the preceding page and selection. Students displays the session roster; its term selection is carried to the related pages without changing the roster's period.

Report Cards and Students validate their URL selections against authorized academic options. Collections validates the period and reads the class name through a finance-authorized query, including when there are no invoices for that class. All three reject a mismatched branch without changing the staff member's branch. No schema, ledger, or stored preferences change.

Browser verification is deferred under [DEV-002](../v2/DEVIATIONS.md). Before pilot rollout, check directory focus and phone layout, follow the class across all three pages and back, and repeat with a staff account that cannot open Collections.
