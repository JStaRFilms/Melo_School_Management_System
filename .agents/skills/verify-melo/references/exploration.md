# Exploratory feature modules

Use the owned runner for agent-authored feature checks. It auto-starts only the selected role's app (or reuses an owned `qa:start` server), supplies a real authenticated synthetic role session, records post-auth screenshots and click-ripple GIFs, checks browser errors/5xx responses/origin guards, and holds the backend lease. Scripts are trusted code with Node/filesystem access, not a security sandbox.

## Start with the working example

From the project root:

```sh
cp scripts/qa/explore-example.mjs .qa/feature-check.mjs
pnpm qa:explore --role parent --script .qa/feature-check.mjs
```

The [working module](../../../../scripts/qa/explore-example.mjs) proves Parent learning search matching and clear behavior. Adapt its scope and assertions to the actual task before calling another feature verified. The module path must resolve to a regular `.mjs` file inside this worktree; sibling paths and outside symlinks are refused.

## Contract

Export:

- `scope`: a concrete user-facing behavior description, including limits.
- `effects`: `read-only` or `synthetic-writes`. Read-only excludes intentional school-record changes, not the normal sign-in sessions.
- `steps`: 1-30 uniquely named objects with an async `run` callback.

Each callback receives `page`, `expect`, `capture`, `role`, and `origin`. `page` has the selected app's base URL and a 30-second default timeout. Use accessible roles/names from the current DOM. `capture('after-save')` saves a role-prefixed PNG; screenshot names must be unique, lowercase, and URL-safe.

Every step should assert a concrete acceptance result. For a write, capture the action, reload/reopen through the UI, and assert the stored value. Include validation, cancellation, errors, role restrictions, and mobile/keyboard behavior relevant to the task. Add separate steps for alternate entry points listed in the feature map.

Declared synthetic writes require the confirmation flag:

```sh
pnpm qa:explore --role admin --script .qa/feature-check.mjs --allow-synthetic-writes
```

This flag is a cooperative scope guard against unintended writes, not a security sandbox. The browser request guard permits owned app origins, the isolated Convex hosts, and read-only Google font CSS/files; it does not grant permission to invoke every backend action. Confirm provider sandbox mode, recipients, and budget before external-provider behavior.

## Outcomes and evidence

A failed criterion blocks later steps; other built-in role journeys can continue in their own contexts. Empty or malformed modules are blocked, not passed. Runner time limits and interruption are blocked, and an ambiguous write needs a fresh read before retrying.

Inspect `.qa/runs/<run-id>/index.html` (or run `pnpm qa:report`) to review scope, checkout revision, dirty-source flag, criteria, GIFs, and screenshots. Raw failures, traces, `.webm` videos, and session/network data stay private; stage reviewed PNGs/GIFs in `approved/` before running `pnpm qa:evidence`.
