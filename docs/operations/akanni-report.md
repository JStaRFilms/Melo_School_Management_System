# Operation Akanni implementation report

## Executive summary

Keep the current VPS. A single foreground lane now queues cooperating heavy commands on Linux and refuses to start them without measured host and cgroup headroom. It does not reserve RAM or govern unrelated services. Melo's Next.js typechecks no longer need a production build; Sites checked cold in 116.20 s and on stable cache hits in a median 1.66 s. Its production-mode build still passed separately. The agent slice recorded no new OOM kills during those sampled workloads or the two bounded Convex trials.

Swap was not applied: the agent scope cannot elevate. Authenticated QA was not run: this machine had no attested inspection profile. Neither of the full Convex trials finished within six minutes, and the two-worker trial used more memory and reported failures. The project keeps its serial configuration. No production service, branch protection, shared environment or account entitlement changed.

## What shipped in the branch

- **Resources:** `scripts/heavy-work.py` admits one foreground build, typecheck or large test by default. It shows queue, pressure, swap and visible OOM counters. Tests cover exit codes, nested calls, cancellation, timed-out commands, stale metadata and Linux descendant cleanup. `scripts/akanni-bench.py` samples process-tree RSS and OOM counters and preserves cancelled sample results. See [daily use, rollback and swap](akanni.md).
- **Verification:** Next 16 route generation runs before app `tsc`; Turbo hashes declared workspace dependencies and restores its generated outputs. Sites→Convex and WWW→Shared are explicit graph links. A dependency-only edit changed each consumer's hash. A simulated dev-mode declaration rewrite was replaced on a cache hit. Release-build cache and deployment handling stay unchanged because env and side-effect boundaries differ from the typecheck task.
- **Governance and discovery:** A 46-line root file routes work to domain rules and keeps critical invariants visible. The PR template keeps approved exceptions and review findings at the reviewed SHA. Historical waivers remain readable. The [example prototype](../v2/templates/prototype.html) and [scenario checklist](../v2/templates/scenarios.md) let teams settle behavior before building; they do not impose new gates on small changes.
- **Review and CI:** Read-only hosted checks cover queue, inventory and telemetry fixtures, source module boundaries and sensitive filenames, offline QA, cross-app error reporting, theme audit and affected typechecks. They are partial PR coverage, not a release gate or a replacement for existing package tests, lint, browser evidence and review. Schema compatibility still requires the domain reviewer; there is no heuristic schema parser or GitHub bot bypass.
- **Worktrees:** Inventory classified 87 worktrees without deleting any. Seventeen had changes, eight had untracked files, and 42 were not proven merged. The remaining merged worktrees with unknown ownership were not declared disposable. Kept raw inventory private; size scans are optional and report per-tree allocation, not net reclaimable bytes.
- **Recovery and telemetry:** Use the existing T3 usage-limit continuation, a compact [handoff checkpoint](../v2/WORKSTREAM_STATE.md) and [model routing](model-routing.md). The repo can dedupe explicit T3 run exports and reconcile the audit's raw 315 IDs against 309 request-bearing IDs. It does not write live session state or automatically replay arbitrary agent actions, cancellations or uncertain side effects.

## Independent review and disposition

Round one blocked on four concrete issues: detached descendants and QA cancellation, a benchmark that could strand the slot, missing Turbo edges, and coverage of the cross-app error-boundary assertion. The fixes added Linux subreaper cleanup and fixtures; left QA under its own supervisor; made the benchmark delegate timeout to the lane and forward cancellation; added the two workspace links and generated declaration restoration; and ran the asserted observability test explicitly in CI.

Round two confirmed those code changes but found a remaining cancellation race when a signal arrived during subprocess startup. The final patch installs handlers before spawning, forwards a signal received during launch, and tests that condition with a simulated spawn. The parent reran the benchmark fixtures; the second reviewer did not review that final patch. No additional review rounds were used to turn an unresolved finding into a pass.

## Rollout and what remains

1. Start with one heavy job and one lightweight investigation. Use existing browsers and QA supervision only after profile and target checks. Don't increase concurrency because a synthetic lock test passed.
2. Run the exact-head PR checks and retain available independent evidence before promotion. When the scoped profile is available on Akanni or a prepared linked machine, test a real Billing journey and the first end-to-end PR evidence publication. Fixed QA ports and the exclusive backend lease remain unchanged intentionally.
3. Have an admin run the staged swap trial from the host console if privileges are available. Measure a week of normal work before changing the lane count or proposing hardware. An in-place service restart is not part of this rollout.
4. Review the [scorecard](akanni-scorecard.md) and [all 32 audit dispositions](akanni-register.md). Large Convex refactors, live deployment parallelism, automatic cross-provider recovery and authoritative worktree cleanup remain separate work. There is no validated claim of sprint-wide hours, messages or tokens saved yet.
