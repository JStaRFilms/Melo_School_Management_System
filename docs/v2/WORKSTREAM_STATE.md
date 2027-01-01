# Workstream handoffs

Keep active state in the owning issue, task packet or PR, with one short link from the operation register when work spans lanes. Don't paste complete thread history or private QA output into Git. Update the handoff before changing providers, pausing, or handing off a branch.

| Lane | Current operation boundary |
| --- | --- |
| Platform and infrastructure | Akanni scheduling, measurements and host blockers are in the [register](../operations/akanni-register.md). |
| Finance and billing | No product changes in Akanni. Use the existing [business rules](BUSINESS_RULES.md) and owning PR. |
| Academic operations | No production schema or enrollment changes in Akanni. Use the owning task. |
| Admin and experience | Design review and scenario testing are task-based. No separate approval queue for routine fixes. |
| QA and release | Existing [QA runner](../testing/AgentQa.md); desk checks and offline tests do not attest a deployed feature. |

## Copyable checkpoint

```text
Task ID / owner / source thread:
Outcome, stop condition and permissions:
Repository / worktree / branch / base / head:
Completed (commit or evidence links):
Last successful verification (SHA, command, result):
Outstanding work or blocker:
Decisions and constraints:
External action ledger (none, or links to confirmed writes):
Next safe action:
State: active | blocked | completed | cancelled
```

A successor first checks the latest task state, branch/head and any existing PR, review or deployment. Stop on completed or cancelled work. Do not retry an uncertain external write. Confirm its outcome separately or escalate. If continuing on another machine, use T3 handoff when available; push or otherwise preserve only the authorized changes first.
