# Sites request lookup verification

## Scope

Source-only change based on `origin/master` at `2544f74beed51d528aa15f6162a1614d609beab2`, after Olive image PR #169 merged. VPS checkout is `/home/dev/workspaces/Melo_School_Management_System`, branch `fix/sites-request-scoped-lookup`.

`apps/sites/app/[[...slug]]/resolve.ts` wraps the public path lookup in React `cache`. Only the catch-all RSC Page imports this module, and both `generateMetadata` and Page use it. The key contains the normalized, validated Host and the existing validated path string, not a Headers object. Ingress checks run before entering the cache. The shared `core/gateway.ts` has no React dependency. Its plain `resolvePathForHost` validates direct host/path arguments, normalizes the host, and retains admission and route checks. Its existing Headers wrapper remains uncached for Proxy, assets and metadata endpoints.

This corrects the runtime boundary in initial PR head `f47255e7d0140caa0ace3794088581335bf46ba7`. Standalone React 18.3.1 has no `cache` export, so a shared gateway must not initialize React cache in non-RSC bundles.

This is RSC request memoization, with no TTL, global result map, Next data cache, or backend changes. Proxy lookup remains independent and fresh outside RSC. The claim is one upstream action for metadata plus Page for the same host/path in an RSC render, not one action across the separate proxy and render phases of a complete HTTP request. Asset authorization and its no-store fetch are unchanged.

## Proof

`node --test scripts/sites-request-cache.test.cjs` passes 5 tests. It transpiles the actual route and gateway in an isolated Node test process, uses Next 16.2.4's bundled React server and `react-server-dom-webpack` renderer, registers client boundaries, and mocks only request headers and the upstream Convex client. It loads no env files and contacts no live service. Standalone React 18 cache mocks are not the evidence for deduplication.

Assertions cover:

- Metadata and Page share one in-flight upstream action and receive the same publication.
- Another render performs a fresh action and sees a changed revision. A later unavailable response, representing revoked publication or consent, produces denied metadata and Page 404. Republication is visible on the next render.
- Distinct Headers objects and normalized Host spellings share the same key. Different hosts and paths do not. Two concurrent renders each perform an action.
- Forwarded-only, preview, ambiguous Host, unsafe path, and missing configuration fail closed. Unknown routes and upstream errors retain denied metadata and Page 404 without leaking errors.
- The actual proxy still returns canonical 308 and application 307 redirects, rejects unsafe queries, and performs a fresh lookup after revocation.

Before the initial commit, the tests were also run with the original uncached gateway source substituted only in memory. That baseline failed 3 tests and passed 2, recording `2 !== 1` upstream actions for metadata plus Page. This historical comparison was not rerun for the boundary correction.

## Other checks

- `pnpm --filter @school/sites exec vitest run core --maxWorkers=1 --minWorkers=1`: 6 files, 22 tests passed. Includes existing first-party asset-byte, oversized-body, redirect-denial, ingress, SEO and renderer assertions. The existing React 18 `fetchPriority` DOM warning remains.
- `pnpm --filter @school/sites typecheck`: passed.
- `pnpm exec eslint 'apps/sites/app/[[...slug]]/page.tsx' 'apps/sites/app/[[...slug]]/resolve.ts' apps/sites/core/gateway.ts apps/sites/core/gateway.test.ts scripts/sites-request-cache.test.cjs`: passed.
- `git diff --check`: passed.
- `node scripts/audit-theme-colors.mjs`: passed as an informational audit. This correction adds no colours. In the preceding merge, fixture colours are tenant examples and the renderer's `#142c38` is product-neutral ink; those files remain untouched.

The Vitest React mock was removed. Gateway tests now run with standalone React 18 and assert that direct invalid host/path inputs never reach the backend, normalized hosts reach the action, and repeated non-render calls each perform an action. Cache behavior is tested separately with the real RSC renderer.

## Production-mode local Next smoke

`pnpm --filter @school/sites build` completed with Next 16.2.4 webpack, including TypeScript, page generation and Proxy compilation. It ran under `env -i` with only PATH, HOME, telemetry disabled, synthetic ingress `school.example.edu`, legacy demos disabled, and empty `CONVEX_URL`, `CONVEX_SITE_URL` and `SITES_GATEWAY_SECRET`. No app dotenv files were present. No Infisical wrapper or deployment command ran.

The resulting build was served with `next start --hostname 127.0.0.1 --port 3105` under the same sanitized environment, plus `NODE_ENV=production`. A bounded Node HTTP smoke used Host `school.example.edu`, manual redirects and 10-second request timeouts:

- `/`, `/about` and `/apply` each returned the expected 404, not a Proxy 500. Each had Proxy `noindex, nofollow` and `no-store` headers, the app's unavailable copy and an RSC 404 digest.
- `/about?x=%5c` returned the Proxy's 400 with an empty body.
- `/robots.txt` returned 200 with `Disallow: /`; `/sitemap.xml` returned 200 without tenant URLs; `/manifest.webmanifest` returned 200 with the unavailable name.
- `/api/site-assets/asset12345` returned 404 with an empty body.

All eight route checks passed. The owned Next server was stopped and port 3105 released. Local logs are `/tmp/sites-next-build.log`, `/tmp/sites-next-start.log` and `/tmp/sites-next-http-smoke.log`. The first smoke attempt incorrectly expected Next's generic not-found copy. Its 404 and Proxy header checks passed; the body assertion was corrected to the existing app-specific unavailable page and rerun. The failed attempt remains in `/tmp/sites-next-http-smoke-initial.log`.

This was a production-mode **local** Next smoke, not a production deployment or a dev-server smoke. Missing backend configuration deliberately exercises the unavailable path. Published rendering and redirect behavior use the separate synthetic RSC tests, not this HTTP run.

## Safety and limits

Read the repo instructions, verify-melo skill, feature map, and QA authority. The QA runner does not attest public Sites. No browser acceptance, live-backend HTTP acceptance, production queries, backend deployment, data writes, or rollout is claimed. Verification uses fictional local responses, not a real consent mutation. Olive rendering, report cards, cron and backend source remain untouched.

The eight pre-existing generated-file edits were preserved in named stash `vps-sites-request-cache-prior-generated-20261127`, object `f5272c40ba6e5e7ad2fc69768cde4a862f59d421`. After a verified fast-forward of master, the feature branch was created and the stash restored with `git stash apply`, not pop. All prior additions/removals were compared exactly across the eight files, with upstream additions retained. The recovery stash remains. None of those files belongs in this PR.

For this boundary correction, all eight pre-existing files were hashed before changes. The Next production build rewrote only `apps/sites/next-env.d.ts`; its original bytes were restored after the build. All eight SHA-256 checks match the pre-task snapshot, and the stash list is unchanged. Only the intended source, tests and this evidence document are committed.
