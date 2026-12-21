---
name: verify-melo
description: Use when testing a Melo feature in a real browser, preparing an isolated QA worktree, or capturing review evidence. Covers role journeys and exploratory feature checks before claiming UI work complete.
author: OpenAI
coauthored: J StaR Films / Takomi
version: 1.1.0
---

# Verify Melo

Project-local command wrapper. Use the existing QA runner rather than constructing a new seed/reset workflow.

## Fast path

1. Run the smallest command that shows your change, e.g. `pnpm qa:check --role admin --path /admin/dashboard --mobile` or `pnpm qa:snapshots --role admin --paths /a,/b --mobile`. It starts the apps it needs, checks the backend and stops afterwards.
2. Open the screenshots in `.qa/runs/<run-id>/`, fix what's wrong, and rerun. Repeat until it looks and behaves right.
3. Commit, push, open the PR, then run `pnpm qa:evidence --publish`. It reruns your last QA command on the committed code if needed, posts the captures to the PR (failures too) and sets the `melo-qa` check.

On Akanni, check `python3 scripts/heavy-work.py --status` before opening QA. Avoid overlapping a browser run with a large build or test. Let the QA runner own its supervisor and cleanup; don't put it under a generic command timeout or leave persistent servers on a shared host by default. If setup is missing, use `pnpm setup:qa` once when the machine has the scoped identity. If it can't run QA, preserve the branch and use `t3_thread_handoff` with the remaining work to a linked, prepared machine. Check that the destination is available; never substitute copied-data Preview.

The steps below are reference for feature acceptance, custom journeys, writes and maintenance. Read the [feature map](features/README.md) and the matching recipe when the change touches a mapped feature.

## Doctor and launch

1. Work from the intended Git worktree. Read [QA authority](../../../docs/testing/AgentQaAuthority.md) and inspect `package.json` QA commands. Completion means the worktree and allowed backend are identified without revealing credentials.
2. New worktrees automatically look for the main checkout's `.env.qa.local` and `~/.config/melo/qa.env.local` (or `$XDG_CONFIG_HOME/melo/qa.env.local`). Use `pnpm setup:qa` to refresh the machine profile from Infisical `dev /qa`, or `pnpm setup:qa --from <checkout-or-env-file>` to install it offline. Use `pnpm setup:qa --check` to verify local discovery. See [setup](../../../docs/testing/AgentQa.md#setup) for precedence and overrides. Browser commands run the doctor checks themselves; run `pnpm qa:doctor --apps admin` on its own only to diagnose a setup problem. An occupied unrelated port or wrong target is a blocker; don't kill the process or guess another port.
3. All browser commands auto-start **only the minimal app(s) they need** and stop them automatically in `finally`. For rapid multi-run iteration, you may optionally run `pnpm qa:start --apps admin,teacher,portal` once (subsequent runs reuse those owned servers) and finish with `pnpm qa:stop`.

## Drive the implemented feature

4. Choose the smallest command that exercises the affected behavior:
   - Single-route smoke/responsive check: `pnpm qa:check --role admin --path /admin/dashboard --mobile`
   - Multiple route screenshots in one sign-in: `pnpm qa:snapshots --role admin --paths /admin/dashboard,/billing/collections --dark --mobile`. This saves PNGs only. Add `--record` for a post-sign-in walkthrough GIF (requires `ffmpeg`); keep the raw video private. Check the report for the dark-mode method and review the captures. This checks rendering, not feature interactions.
   - Baseline role journeys: `pnpm qa:roles` (or `--roles parent` / `--roles teacher,parent`)
   - Template editor lifecycle: `pnpm qa:feature`
   - Graded result lifecycle: `pnpm qa:workflow --script scripts/qa/school-workflow.mjs --allow-synthetic-writes`
   Baseline checks are prerequisites, not substitutes for feature-specific acceptance.
5. List every relevant entry point and acceptance criterion from the task and feature map. Exercise the changed behavior through the UI: success, validation, cancellation, empty/loading/error states, applicable role denial, reload persistence, and mobile/keyboard paths. Mark an inapplicable criterion with its reason rather than inventing coverage. Completion means each relevant criterion has an observable assertion or a recorded blocker.
6. For a feature outside the built-in journeys, author a small worktree-contained module following [the exploration recipe](references/exploration.md). Run `pnpm qa:explore --role parent --script scripts/qa/explore-example.mjs` to prove the mechanism. Pass `--allow-synthetic-writes` only for approved isolated synthetic-record changes. These scripts are trusted Node.js code with normal filesystem access.
7. Look at the captured PNGs yourself while you work: change code, rerun the smallest command, open the screenshots, and fix what looks wrong before moving on. Inspect failures and the current DOM/ARIA rather than assuming a stale layout. Fix a confirmed local defect, rerun its criterion, and retain the failing evidence. For missing backend functions or provider prerequisites, use the authority/maintenance procedure or record blocked. Completion is verified behavior, not a green process exit or a screenshot alone.

## Evidence and cleanup

8. Inspect `.qa/runs/<run-id>/index.html` (or run `pnpm qa:report`). Review the HTML scope/effect claims, acceptance outcomes, checkout metadata, screenshots, and post-auth click-ripple GIFs for sensitive content. Keep authenticated traces, raw `.webm` videos, logs, and session data private. A passing legacy journey does not attest the backend source revision or every newly merged feature.
9. For user-visible PRs, include evidence or explain why it could not be captured. After pushing and opening the PR, run `pnpm qa:evidence --publish`. Use `--image`/`--gif` to leave out a capture. See the [`qa:evidence` procedure](../../../docs/testing/AgentQa.md#public-screenshots-and-gifs-for-github-prs). For private Tailnet evidence, use `pnpm qa:report --run <reported-run-id> --publish-reviewed`.
10. If you manually ran `qa:start`, run `pnpm qa:stop` (including after a failed attempt) and confirm owned ports/leases are released while evidence remains. Keep run-marked inactive fixtures identifiable; preserve school data rather than calling generic cleanup.

## Maintenance branches

- For a backend update, follow [exact-target maintenance](../../../docs/testing/AgentQa.md#backend-updates). Standing isolated approval does not weaken scope checks, index rollout order, or credential cleanup.
- For a new app or port, establish its server-side trusted origin, test fixture/account or published configuration, and ownership before expanding the runner. Frontend environment variables alone do not establish server trust.
- For a feature/UI change, update its map and assertions as part of that task. Preserve other entry points and coverage limits.
