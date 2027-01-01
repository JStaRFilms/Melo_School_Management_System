# Agent QA commands

## Purpose and current scope

These commands run this worktree against `dev:content-poodle-172` (Demo Academy). QA inspection verifies that the Demo Academy baseline is preserved and permits other synthetic schools to coexist. Destructive reset (`demo:reset`) remains blocked when any additional school exists. Ordinary QA commands never seed, reset, purge, deploy, or update server environment variables, and refuse normal development (`dev:scrupulous-chinchilla-25`) and production.

Supported origins are Admin `3102`, Teacher `3101`, and Portal `3103`. Standing isolated-development authority is recorded in [AgentQaAuthority.md](AgentQaAuthority.md); historical incident and milestone records are archived in [AgentQaIncidentHistory.md](AgentQaIncidentHistory.md). For agent execution, use the project-local [verify-melo skill](../../.agents/skills/verify-melo/SKILL.md).

## Setup

Run from an isolated Git worktree, not from a dirty main workspace:

```sh
pnpm install --frozen-lockfile
pnpm test:e2e:install
```

`pnpm setup:qa` refreshes the private machine profile from Infisical **Development (`dev`) → `/qa`**. Give a dedicated QA machine identity read access to that folder only. Set `QA_INFISICAL_CLIENT_ID`, `QA_INFISICAL_CLIENT_SECRET`, and `QA_INFISICAL_PROJECT_ID` privately in the shell or `~/.config/melo/qa-infisical.env` (`0600`). Both machine files live under `$XDG_CONFIG_HOME/melo/` when set. Bootstrap values in an existing valid machine profile also work.

Store the Convex target and demo operator fields from `.env.qa.example` in `dev /qa`, plus any optional fixture password overrides. Setup validates the exact isolated target before it replaces the cache. With no identity or an unsuccessful fetch, default setup uses a valid cache if present. A fetched profile with the wrong target or missing required values fails without replacing the cache.

```sh
pnpm setup:qa                             # refresh the machine profile, or use a valid offline cache
pnpm setup:qa --infisical --save-bootstrap # require a refresh and save the identity separately (0600)
pnpm setup:qa --from /path/to/qa-checkout   # offline: copy .env.qa.local or the supplied profile file
pnpm setup:qa --check                     # check the selected profile locally
pnpm setup:qa --print-path                # print the machine profile path
```

Add `--from <file>` to `--infisical` to import bootstrap values from a private file (or `.env.qa.local` in a checkout) instead of copying the profile. `--infisical` never falls back to the cache as the source of profile values.

QA looks for `--env-file`, then `QA_ENV_FILE`, the remembered path in `.qa/config.json`, this worktree's `.env.qa.local`, the main checkout's `.env.qa.local`, and finally `~/.config/melo/qa.env.local` (or `$XDG_CONFIG_HOME/melo/qa.env.local`). A missing `--env-file` or `QA_ENV_FILE` path fails instead of falling back. Any selected profile must match the isolated deployment. If you have no profile yet, use `.env.qa.example` to prepare an ignored `.env.qa.local` privately. Keep operator tokens and deployment identities out of chat, commits, PRs, screenshots, and shell arguments.

`pnpm qa:doctor --apps admin` verifies Node 22+, pnpm, Chromium, root/app target agreement, port availability, and the read-only QA inspection endpoint. It remembers the profile path (never credentials) in ignored `.qa/config.json`.

## Single-command runs (auto-start and auto-stop)

Browser commands automatically start **only the apps they need**, run the checks, generate a local HTML report, and stop any servers they started. Commands that record a journey also convert post-sign-in recordings to click-ripple GIFs when `ffmpeg` is on `PATH`:

```sh
# Check a single route on one app (boots only that role's app)
pnpm qa:check --role admin --path /admin/dashboard --mobile --expect-text "Demo Academy"

# Capture several routes with one server and one sign-in (PNG only)
pnpm qa:snapshots --role admin --paths /admin/dashboard,/billing/collections --dark --mobile

# Also record a post-sign-in walkthrough (install ffmpeg for GIF output)
pnpm qa:snapshots --role admin --paths /admin/dashboard,/billing/collections --record

# Built-in journeys
pnpm qa:smoke
pnpm qa:layout
pnpm qa:feature
pnpm qa:roles                     # or --roles parent / --roles teacher,parent

# Custom exploratory script (single role, boots only that role's app)
pnpm qa:explore --role parent --script scripts/qa/explore-example.mjs

# Cross-role workflow (optional --apps admin to limit booted apps)
pnpm qa:workflow --script scripts/qa/school-workflow.mjs --allow-synthetic-writes
```

- **Fast-iteration mode (optional):** if you are running several checks back to back, run `pnpm qa:start --apps admin,teacher,portal` once. Subsequent commands automatically reuse those owned servers without restarting them. Finish with `pnpm qa:stop` to release ports and leases.
- **Browser safety:** every run enforces Playwright HTTP/WebSocket origin guards (owned localhost origins, `content-poodle-172`, and read-only Google Fonts), records uncaught page errors, console errors, and unexpected `5xx` responses on owned origins as failures, and takes a local backend lease (`backend-content-poodle-172`).
- **Command reference:**
  - `qa:check` opens one route for a single role, asserts non-empty render, optional `--expect-text`, desktop (and optional `--mobile` 390px) overflow freedom, and zero browser/5xx errors.
  - `qa:snapshots` visits up to 15 app paths in order for `admin`, `teacher`, or `portal` (the Parent fixture). It saves desktop PNGs and optional 390px mobile and dark PNGs. Video is off by default. `--record` adds a private post-sign-in video and, when `ffmpeg` is available and conversion succeeds, a GIF listed in `result.json` and `index.html`. The report says whether dark mode used the Color theme control or a temporary `.dark` class. Before each PNG, the runner waits up to 15 seconds for the workspace loader to disappear. If the loader stays visible, the step fails without saving a PNG for that view. These captures check rendering, overflow, and browser errors; they don't verify feature interactions.
  - `qa:smoke`, `qa:layout`, and `qa:feature` verify unauthenticated Admin redirect plus the inactive instruction-template workspace/editor lifecycle without activating templates or calling AI.
  - `qa:roles` checks Admin grading draft/discard, Teacher roster selection/reload/mobile and denial from Admin editing, and Parent topic search/detail/mobile.
  - `qa:explore` runs a worktree-contained `.mjs` module exporting `scope`, `effects` (`read-only` or `synthetic-writes`), and 1–30 uniquely named `steps`. Synthetic-write modules require `--allow-synthetic-writes`. See [the exploration recipe](../../.agents/skills/verify-melo/references/exploration.md).
  - `qa:workflow` runs ordered cross-role `phases` with `dependsOn` and `alwaysRun` cleanup, caching role sessions only in memory and independently verifying original cohort + active-period preservation afterward.

## Evidence, GIFs, and PR publication

Each run writes a unique folder under `.qa/runs/<run-id>/` with `result.json`, `index.html`, and screenshots (`*.png`). Runs that record video can also produce post-sign-in GIFs (`*.gif` with click indicators). Sign-in happens in a separate pre-recording context, password inputs are masked in screenshots, and raw `.webm` videos, traces, console logs, and failure stacks stay local and private.

### Public screenshots and GIFs for GitHub PRs

Use `qa:evidence` for reviewed synthetic PNGs and GIFs that can be public. It uploads to the `melo-pr-evidence` Cloudflare R2 bucket served at `files.jstarstudios.com`—avoiding Git repository bloat while working from any machine. Anyone with an image URL can view it, even on a private PR; never upload copied-data Preview or production captures.

1. Review `index.html`, every screenshot, and every GIF for real school data, credentials, or unintended records.
2. Commit, push and open the PR, then publish:

   ```sh
   pnpm qa:evidence           # print the upload plan
   pnpm qa:evidence --publish # upload, comment and set the melo-qa check
   ```

   If the latest run was made before your last commit, `--publish` reruns that run's command on the committed PR head first, so the evidence always matches the PR. It refuses if you have uncommitted changes or unpushed commits. By default it takes the latest run, the current branch's PR and head SHA, and every PNG and GIF the run listed. To leave a capture out, name the ones to keep with `--image <name>.png` or `--gif <name>.gif`. `--run`, `--pr` and `--head` override the defaults. Only listed PNGs and GIFs are uploaded. Traces, raw `.webm` recordings, logs, and session data never are.

Failed and blocked runs can be published too. The comment then opens with `QA FAILED` or `QA BLOCKED` and lists every check that didn't pass, by name. A passing run needs at least one image; a failed or blocked run can be reported without any. `--publish` upserts one `<!-- melo-qa-evidence -->` comment per PR and sets the `melo-qa` commit status on the head SHA (`success`, `failure` or `error`), linked to the comment. A push gives the PR a new head SHA with no `melo-qa` status until QA runs again.

Publication verifies byte-for-byte public URL integrity before returning Markdown or posting a comment. Cloudflare rejects overwrites atomically (`If-None-Match: *`); identical retries reuse the object, while changed files require a fresh run ID.

#### One-time R2 / Infisical setup

- **Cloudflare:** create an R2 token with **Object Read & Write** scoped only to `melo-pr-evidence`. Store `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in Infisical **Development (`dev`) → `/qa`**.
- **Infisical:** use the QA identity from [Setup](#setup). The evidence uploader also accepts the existing `.env.qa.local` bootstrap fields.
- Requires `curl` 7.75+ with AWS SigV4 support (`--publish` also uses authenticated `gh` CLI).

#### Private Tailnet copy (optional)

For private HTML reports that should stay off public URLs, run `pnpm qa:report --run <run-id> --publish-reviewed`. This copies `index.html` and listed PNGs/GIFs exclusively to `~/tailscale-share/melo-agent-qa/<run-id>/` and returns a URL when `QA_TAILSCALE_BASE_URL` (`https://...`) is set (otherwise the local path).

## Interrupted runs

Ordinary failed workflow phases still run `alwaysRun` cleanup. A hard interruption or timeout writes a recovery marker and blocks normal runs until `qa:doctor` verifies the original active period and cohort digest, or an explicit recovery workflow restores it through the UI:

```sh
pnpm qa:workflow --script scripts/qa/recover-calendar.mjs --apps admin --allow-synthetic-writes --recovery
```

Leases are never stolen automatically. If an owner crashed, inspect `.qa/state.json`, the recorded PID, and lock files under the OS temporary directory before manual cleanup.

## Backend updates

Ordinary QA commands never deploy. Under [standing isolated authority](AgentQaAuthority.md), update `dev:content-poodle-172` only through a short-lived, deployment-scoped `CONVEX_DEPLOY_KEY` minted via the management API:

1. Put one literal `CONVEX_DEPLOY_KEY=dev:content-poodle-172|<token>` line in a private ignored profile (verified by `scripts/qa/deployment-target.mjs`).
2. Prove scope via protected metadata reads: the key must succeed on `content-poodle-172` and receive `401`/`403` on normal dev (`scrupulous-chinchilla-25`). Never rely on a project-scoped `CONVEX_DEPLOYMENT` selector alone (Convex CLI 1.34.1 can resolve it to normal dev; see [AgentQaIncidentHistory.md](AgentQaIncidentHistory.md)).
3. Run `convex dev --once --skip-push --codegen disable --env-file <profile>` to confirm the exact cloud/site URLs, then push once with `--typecheck enable --codegen disable` (no `--run`, no seed/reset).
4. For staged-index activation, verify backfill completion with `stagedIndexReady` (accounting for Convex's implicit `_creationTime` suffix).
5. Revoke the temporary key afterward and confirm access denial.

## Offline verification

```sh
pnpm qa:test
node --test scripts/setup-qa.test.mjs
pnpm exec eslint scripts/qa/*.mjs scripts/setup-qa*.mjs
```

The offline suite covers target refusal, profile parsing, port/lease ownership, auto-start/reuse decisions, frontend secret exclusion, origin/5xx guards, GIF/PNG R2 evidence validation, PR comment upsert, and skill link integrity.
