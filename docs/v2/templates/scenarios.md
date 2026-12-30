# Scenario checklist

Use this for a new journey, money flow, permissions change or consequential state transition. Pick the rows that can change the outcome; don't fill every row for a small fix. Record the actor, synthetic starting state, action, expected result and evidence. Mark unresolved policy as a question, not an assumed requirement.

| Case | What to decide and test |
| --- | --- |
| Multi-school | A valid ID from school B is denied in A. Switching school clears stale data and permissions. |
| Multi-branch | Two branches have similar names and different balances, roles or rosters. Verify branch isolation and authorized cross-branch views. |
| Multiple children | Switch between siblings with different fees, arrears, waivers and permissions. Confirm totals and labels belong to the selected child or family. |
| Reversal | Void or reverse a settled entry using the allowed workflow. Preserve history and reconcile balances. |
| Sponsors | Compare full coverage, partial coverage and exhausted pools. Review rounding, policy order and approval paths with the owner. |
| Mistaken action | Cancel, double-click, reopen or retry. Verify idempotency and recovery without silent overwrite. |
| Partial completion | Simulate a failure mid-workflow and distinguish committed, pending and unprocessed items. |
| Historical records | Try a retired student, prior branch, archived result, or previous term. Verify write permissions and read-only history. |
| Offline | Determine what must stop without a server response, what can draft safely and what state expires. |
| Permissions and admin recovery | Test an authorized role, a denied role and a revoked session. Check what the recovery operator can see and audit. |

For a material UI change, prototype with fake data before backend wiring. Include a realistic crowded view, empty and error states, the key navigation path, 390px mobile and dark mode. Open the [single-file prototype](prototype.html) locally to try branch selection, a detail disclosure, an empty state and a simulated error. Copy only what helps. Use the existing [design explorations](../design-explorations/README.md) for larger examples. A static prototype should use no tokens, live URLs or remote data. Review wording and decisions before building; repeat the acceptance paths on the real implementation.
