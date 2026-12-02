# Observability

Use the specific entry point for each runtime. There is no root export.

| Entry point | Use |
| --- | --- |
| `@school/observability/core` | Classify errors, build allowlisted payloads, and report them through a registered transport. No SDK import. |
| `@school/observability/convex` | Send exceptions from Convex actions and HTTP actions using `fetch`. No SDK or Node imports. |
| `@school/observability/client` | Initialize browser exception capture once at startup. No Replay, profiles, or analytics events. |
| `@school/observability/server` | Report explicitly from Next.js on Node or install `createNextRequestErrorHandler` as `onRequestError`. |
| `@school/observability/react` | Report client boundary failures and render retry UI. For Next's `global-error.tsx`, put the fallback inside that file's own `<html>` and `<body>`. |
| `@school/observability/next-config` | Optionally upload private source maps through the CommonJS Next config. Keep this wrapper outermost. |

## Next.js apps and backend

All seven Next.js apps initialize browser capture in `instrumentation-client.ts`. Their global and route error boundaries report through the shared React hook and keep their retry actions. When an app has Edge routes, Next.js compiles a separate Edge copy of `instrumentation.ts`. The guarded import loads the server reporter only on Node. The Edge hook does nothing.

The Convex pilot covers the Paystack webhook, secure document and asset transfers, and terminal OCR and AI generation failures. Actions await the fetch-only reporter, which has a two-second send deadline. They send fixed exception messages and code labels instead of provider responses, payment data, file contents, or prompts. Expected request rejections and the intentional paid OCR gate stay quiet. Reporting does not change the Convex schema.

## Configuration

- Set `OBSERVABILITY_ENV` on the server and Convex, and `NEXT_PUBLIC_OBSERVABILITY_ENV` in browser builds. Valid values are `development`, `qa`, `preview`, and `production`. Development and QA require an explicit `OBSERVABILITY_ENABLED=true` or `NEXT_PUBLIC_OBSERVABILITY_ENABLED=true` in the relevant runtime. A project token is always required. Set the enable flag to `false` to disable preview or production capture.
- Use `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` on the server and Convex. The browser uses `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST`. The ingest host defaults to `https://us.i.posthog.com`.
- Use `OBSERVABILITY_RELEASE` or `NEXT_PUBLIC_OBSERVABILITY_RELEASE` for the event release. Tenant hashes are available only on the server and Convex via `OBSERVABILITY_TENANT_HASH_SECRET`. Never expose this secret through a public variable.
- Source map uploads require build-only `POSTHOG_API_KEY` and `POSTHOG_PROJECT_ID`. `POSTHOG_SOURCEMAPS_DISABLED=true` bypasses the plugin. Uploads use `VERCEL_GIT_COMMIT_SHA` or `OBSERVABILITY_RELEASE` and delete the generated maps from the build. The upload plugin requires Node `^20.20.0` or `>=22.22.0`.

Supply framework route templates when available. Raw-path sanitization recognizes IDs and tokens but cannot distinguish static route segments from arbitrary names or slugs. Keep exception messages and metadata labels free of student data, payment payloads, and prompts. Pattern-based redaction is a backstop, not a way to make arbitrary text safe to send.

Tests use fake credentials, fetch stubs, and a loopback HTTP collector. Run `pnpm --filter @school/observability test` from the repository root. See the [deployment and privacy guide](../../docs/features/ErrorTrackingObservability.md) before enabling capture.
