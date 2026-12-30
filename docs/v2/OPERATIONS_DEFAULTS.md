# Operations defaults

- Branch from current `origin/v2` in an isolated worktree. Record the base and head. Run the smallest relevant checks first, then feature, independent review and release checks that apply. Never push to a shared branch directly.
- Akanni runs one cooperating heavyweight command at a time. Use [the operator guide](../operations/akanni.md) for admission, status, benchmarks and recovery. Editing, reading and short tests need no slot.
- A valid synthetic QA profile is standing authority for routine inspection, not for unapproved writes. Use the runner, not copied-data Preview, when asked to test a feature.
- Use [model routing and usage](../operations/model-routing.md) for delegation and cost comparisons. Keep a [checkpoint](WORKSTREAM_STATE.md) before interruption or handoff.

| Line or action | Backend and delivery boundary |
| --- | --- |
| Feature branch to `v2` | Local checks or verified personal Dev. QA uses only the attested synthetic target. PR acceptance isn't deployment approval. |
| `preview` | Copied-data Preview, not QA. Follow [Preview workflow](../testing/PreviewWorkflow.md) before promotion or deployment. No real outbound or billing paths. |
| `pilot` | Verify exact branch, domains, backend and authorized rollout. Do not copy Preview assumptions. |
| `master` | Production is a separate reviewed scope and exact-target authorization. No live transactions or copied credentials. |

Review the exact SHA. One independent review and one focused recheck is the usual cadence. Resolve correctness findings; escalate persistent blockers with evidence and the smallest needed decision. Don't hold unrelated work. Record approved exceptions on the PR, not in a shared append-only file.
