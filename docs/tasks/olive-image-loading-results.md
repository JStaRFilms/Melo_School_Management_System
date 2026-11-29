# Olive renderer image loading

## Scope and decision

The public registry in `apps/sites/core/registry.tsx` maps `obhis-v1/1` to Olive Blessed Crest Academy's `Homepage`. This is the Olive renderer, despite the historical OBHIS key.

The inactive "You" welcome artwork previously had an eager `src`, even while its panel was hidden or transformed offscreen. It now holds the same admitted URL in `data-scene-src`. `setScene` assigns that URL once, when the welcome is selected by a button, gesture, automatic cycle, history navigation or initial `?scene=you` URL. Keeping the inactive panel's layout allows the existing transitions to work. Native lazy loading alone is not a reliable exclusion for that transformed panel.

The initial artwork still has `fetchPriority="high"`. Its photograph stays eager. Existing hidden lazy photographs, gallery loading, image dimensions, alt text, crop CSS and the no-JavaScript default introduction are unchanged. Fixed image geometry prevented section-position changes when the deferred image loaded in the browser test. The newly selected artwork downloads on demand, so its first appearance can wait for the network on a slow connection.

No assets, publication/configuration data, schema, backend, page resolution or delivery policy changed. No optimizer, cache or dependency was added. Public delivery remains the current first-party `/api/site-assets/<id>` path, with per-request authorization and `private, no-store`. The audited public gateway currently accepts PNG only. The public DTO and Olive model expose one source per asset, not approved responsive variants. CSS size changes would not reduce those bytes, so none were made.

## Cold mobile comparison

Chromium ran the actual renderer through its local private-review route, using existing repository review assets, not live school assets. The page was served by an owned loopback Next development server. Browser cache was disabled. CDP throttling used 150 ms latency, 200,000 download bytes/second and 75,000 upload bytes/second, at 390 by 844 CSS pixels. Google font requests were intercepted with empty CSS, as in the existing browser suite. No asset responses were intercepted.

Reduced motion disabled automatic welcome selection during the initial-load measurement. Both measurements ended at network idle with `scrollY = 0`, before manual welcome selection or scrolling. CDP `Network.loadingFinished.encodedDataLength` measured these image response transfers, including HTTP response overhead. Resource Timing separately measured encoded image bodies.

| Image key | Before transfer bytes | After transfer bytes |
| --- | ---: | ---: |
| school-logo | 59,292 | 59,292 |
| hero-cutout | 763,517 | 763,517 |
| classroom-moment | 119,047 | 119,047 |
| you-hero | 109,737 | Not requested |
| school-friends | 80,303 | 80,303 |
| classroom-table | 127,989 | 127,989 |
| cultural-day-abuja | 194,071 | 194,071 |
| **Total** | **1,453,956** | **1,344,219** |

The measured reduction was 109,737 transfer bytes, 7.55%. Encoded image-body bytes were 1,451,515 before and 1,342,127 after, a reduction of 109,388 bytes. After the change, `you-hero` was requested once on manual selection, decoded successfully, retained its alt text, and was not requested again on a second selection. Section positions stayed identical. The initial test failed against the old renderer specifically because `you-hero` was requested; it passed after the change. A second post-change run reproduced the same transfer-byte total.

Before scrolling, Chromium also requested the three gallery images listed above despite their existing `loading="lazy"`. They are within its loading distance at this viewport and connection profile. `cultural-day-rugam` and `uniform-detail` were not requested in this initial window. The results do not claim that adding lazy attributes to those gallery images would save these bytes.

These are local review-asset numbers, not live PNG measurements or a production speed/LCP benchmark. The change defers bytes, rather than compressing them. With motion enabled, the existing six-second cycle still selects the second welcome and requests its artwork even if the visitor never scrolls. That behavior was preserved and tested separately.

## Verification

- Sites core Vitest suite: 21 tests passed across six files, including publication admission, tenant/host gates and image metadata.
- Browser suite: 24 tests passed, comprising 23 existing homepage tests and the new throttled image test. Coverage includes widths from 320 to 1920, keyboard/history/reload, direct `?scene=you`, manual controls, automatic cycling, reduced motion, gestures, gallery/viewer and no-JavaScript fallback.
- Sites TypeScript check passed. The first check raced Next's regeneration of development types. A serial retry then exposed missing dependencies in the filtered install. Installing existing locked Convex workspace dependencies offline, with scripts disabled and no downloads, resolved those setup failures. No manifest or lockfile changed.
- Focused ESLint passed with zero warnings on the renderer, interactions and changed tests.
- Theme audit and `git diff --check` passed. No colours changed. The renderer's existing `#142c38` is a product-neutral ink; the unit test literals are tenant/theme and invalid-input fixtures.
- `qa:doctor --apps admin,teacher,portal` was blocked by missing `.env.qa.local`. The runner does not attest public Sites anyway. No isolated/backend, live, Preview or production verification is claimed.

Commands used:

```sh
pnpm --filter @school/sites exec vitest run core --pool=forks --poolOptions.forks.singleFork=true
pnpm --filter @school/sites typecheck
pnpm --filter @school/sites exec eslint renderers/obhis-v1/Homepage.tsx renderers/obhis-v1/interactions.ts core/olive-public.test.tsx e2e/homepage.spec.ts e2e/image-loading.spec.ts --max-warnings 0
pnpm exec playwright test --config tmp/olive-image-loading.config.ts homepage.spec.ts image-loading.spec.ts
node scripts/audit-theme-colors.mjs
```

The existing browser config probes `/icon.png`, which is absent in this checkout, and initially timed out. The local ignored `tmp/olive-image-loading.config.ts` imported that config, retained its server command and port ownership checks, and changed only readiness to the existing `/favicon.ico`, plus absolute test/output/cwd paths because the temporary config lives elsewhere. The tracked browser config was not changed. All owned servers were stopped by Playwright. Next's generated `next-env.d.ts` edit was restored after verification.

## When the live audit arrives

Compare the live `you_hero` transfer size and the actual first-screen request list with this fixture result. Keep this request deferral regardless of asset weight, but do not quote the fixture percentage as a live saving.

The local initial artwork alone was 763,168 body bytes and remained unchanged. If the live audit shows a similarly heavy hero, further meaningful reduction needs separately prepared, quality-reviewed and approved mobile variants. Each variant must retain its own rights/consent checks, revocation behavior, tenant/host binding, crop and alt semantics, and an explicit published variant contract before `srcset` can select it. Serving WebP/AVIF would also require an approved change to the current PNG-only delivery policy. Do not route originals through an unrestricted optimizer, append unsupported width parameters, or introduce durable caching as a shortcut.
