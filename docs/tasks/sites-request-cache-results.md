# Sites request lookup verification

## Scope

Source-only change based on `origin/master` at `2544f74beed51d528aa15f6162a1614d609beab2`, after Olive image PR #169 merged. VPS checkout is `/home/dev/workspaces/Melo_School_Management_System`, branch `fix/sites-request-scoped-lookup`.

`apps/sites/core/gateway.ts` now wraps the public path lookup in React `cache`. The key contains the normalized, validated Host and the existing validated path string, not a Headers object. Both `generateMetadata` and Page already call this gateway, so `apps/sites/app/[[...slug]]/page.tsx` needs no edit. Admission and route checks still run on the returned publication. Ingress checks run before entering the cache.

This is RSC request memoization, with no TTL, global result map, Next data cache, or backend changes. Proxy lookup remains independent and fresh outside RSC. The claim is one upstream action for metadata plus Page for the same host/path in an RSC render, not one action across the separate proxy and render phases of a complete HTTP request. Asset authorization and its no-store fetch are unchanged.

## Proof

`node --test scripts/sites-request-cache.test.cjs` passes 5 tests. It transpiles the actual route and gateway in an isolated Node test process, uses Next 16.2.4's bundled React server and `react-server-dom-webpack` renderer, registers client boundaries, and mocks only request headers and the upstream Convex client. It loads no env files and contacts no live service. Standalone React 18 cache mocks are not the evidence for deduplication.

Assertions cover:

- Metadata and Page share one in-flight upstream action and receive the same publication.
- Another render performs a fresh action and sees a changed revision. A later unavailable response, representing revoked publication or consent, produces denied metadata and Page 404. Republication is visible on the next render.
- Distinct Headers objects and normalized Host spellings share the same key. Different hosts and paths do not. Two concurrent renders each perform an action.
- Forwarded-only, preview, ambiguous Host, unsafe path, and missing configuration fail closed. Unknown routes and upstream errors retain denied metadata and Page 404 without leaking errors.
- The actual proxy still returns canonical 308 and application 307 redirects, rejects unsafe queries, and performs a fresh lookup after revocation.

The same tests were run with only the gateway source substituted in memory from `git show HEAD:apps/sites/core/gateway.ts`, before committing. The baseline fails 3 tests and passes 2. Its first assertion records `2 !== 1` upstream actions for metadata plus Page. No working file was reverted for this comparison.

## Other checks

- `pnpm --filter @school/sites exec vitest run core --maxWorkers=1 --minWorkers=1`: 6 files, 21 tests passed. Includes existing first-party asset-byte, oversized-body, redirect-denial, ingress, SEO and renderer assertions. The existing React 18 `fetchPriority` DOM warning remains.
- `pnpm --filter @school/sites typecheck`: passed.
- `pnpm exec eslint apps/sites/core/gateway.ts apps/sites/core/gateway.test.ts scripts/sites-request-cache.test.cjs`: passed.
- `git diff --check`: passed.
- `node scripts/audit-theme-colors.mjs`: passed as an informational audit. It reports Olive files from the preceding merge. Fixture colours are tenant examples; the renderer's `#142c38` is product-neutral ink. This change adds no tenant colours and does not alter those files.

The existing gateway unit test supplies a no-op React cache because its standalone React 18 runtime has no `cache` export. All cache behavior is tested separately with the real RSC renderer.

## Safety and limits

Read the repo instructions, verify-melo skill, feature map, and QA authority. The QA runner does not attest public Sites. No browser or full Next HTTP acceptance, production queries, backend deployment, data writes, or rollout is claimed. Verification uses fictional local responses, not a real consent mutation. Olive rendering, report cards, cron and backend source remain untouched.

The eight pre-existing generated-file edits were preserved in named stash `vps-sites-request-cache-prior-generated-20261127`, object `f5272c40ba6e5e7ad2fc69768cde4a862f59d421`. After a verified fast-forward of master, the feature branch was created and the stash restored with `git stash apply`, not pop. All prior additions/removals were compared exactly across the eight files, with upstream additions retained. The recovery stash remains. None of those files belongs in this PR.
