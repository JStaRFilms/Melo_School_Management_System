# Error tracking with PostHog

Melo reports actionable exceptions without collecting student activity. The rollout covers Admin, Portal, Teacher, Apply, Platform, Sites, and WWW, plus selected Convex actions. No database schema changes are needed.

## What reports errors

| `@school/observability` entry point | Role |
| --- | --- |
| `/client` | `instrumentation-client.ts` initializes browser capture for uncaught errors and unhandled rejections. |
| `/react` | Global and route error boundaries report handled errors and preserve their retry behavior. |
| `/server` | Next.js `onRequestError` reports on Node only. The runtime guard keeps the Node SDK out of Edge builds. |
| `/convex` | Selected webhook, file-transfer, AI, and OCR actions send exceptions with `fetch` and a two-second deadline. No PostHog SDK or Node imports enter the Convex V8 bundle. Queries and mutations do not send events. |
| `/core` | Classifies failures, builds the allowlisted payload, and deduplicates reports. Expected validation, auth, and HTTP 4xx rejections stay quiet unless explicitly marked operational. |
| `/next-config` | Optionally uploads private source maps during Next.js builds and removes the maps after upload. Apps do not import PostHog directly. |

## Configure a deployment

In Vercel, set variables per app and environment; rebuild after changing a browser variable. Leave keys unset on any deployment that should not report. `preview` and `production` report when a project token is present unless explicitly disabled. `development` and `qa` require both a token and an explicit `true` enable flag. Set the environment explicitly for local production builds or QA so `NODE_ENV=production` does not label them as production telemetry.

| Variable | When to set it |
| --- | --- |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`, `NEXT_PUBLIC_POSTHOG_HOST` | The token is required for browser capture. It is a public ingest key. Set the optional host to your project's ingest region. It defaults to `https://us.i.posthog.com`. |
| `POSTHOG_PROJECT_TOKEN`, `POSTHOG_HOST` | Next.js Node can use the browser token and host as fallbacks. Convex requires its own `POSTHOG_PROJECT_TOKEN`; its host defaults to US. |
| `NEXT_PUBLIC_OBSERVABILITY_ENV`, `OBSERVABILITY_ENV` | Optional environment override for browser and server, respectively. Next.js can use Vercel environment metadata when available. Set `OBSERVABILITY_ENV` explicitly for each Convex deployment. |
| `NEXT_PUBLIC_OBSERVABILITY_ENABLED`, `OBSERVABILITY_ENABLED` | Optional overrides. Set `false` to disable each runtime, or `true` to opt in on synthetic development or QA. |
| `NEXT_PUBLIC_OBSERVABILITY_RELEASE`, `OBSERVABILITY_RELEASE` | Optional release label. Next.js can fall back to the Vercel commit SHA if it is available in that runtime. |
| `OBSERVABILITY_TENANT_HASH_SECRET` | Optional server-only secret for keyed school correlation. Without it, events omit the school hash. Never use a `NEXT_PUBLIC_` prefix. |
| `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID` | Required only for source maps. Scope the private API key to the target project and source-map writes. Keep it in the build environment, never in the browser or Convex. Set `POSTHOG_SOURCEMAPS_DISABLED=true` to skip uploads even if both keys are present. |

Local Infisical startup needs no PostHog variables. If testing opt-in locally, use a test project in the Infisical `dev` environment under `/vercel-<app>`. Set both environment labels to `development` and enable only the runtime being tested. Do not copy production keys or add telemetry to the launcher validation. Plain `build` uses the caller's environment without Infisical. The app launcher does not sync Convex variables.

Set Convex variables separately. Run these examples only after confirming the exact deployment selector and getting approval to change it. Use `preview` instead of `production` for a Preview deployment and replace the example credentials privately.

```sh
npx convex env set OBSERVABILITY_ENV production
npx convex env set POSTHOG_PROJECT_TOKEN 'project-ingest-token'
npx convex env set POSTHOG_HOST https://eu.i.posthog.com  # EU Cloud only; US is the default
npx convex env set OBSERVABILITY_TENANT_HASH_SECRET 'private-secret'  # Optional
```

Keep the token unset on development and QA. `OBSERVABILITY_ENABLED=false` disables capture even if a token is present.

## K-12 privacy rules

Send only `$exception` events. The allowlist carries app, environment, runtime, release, code labels such as trusted framework route templates or function names, and safe correlation fields such as request ID, error digest, and keyed school hash. It also permits the exception type, reviewed static `safeMessage` values (or fixed generic fallback messages for untrusted exceptions), error codes, and bounded, sanitized stack frames. Untrusted raw `Error.message` text and raw browser/request pathnames are never emitted because regex redaction cannot reliably detect arbitrary student names or school slugs.

Never send raw school or person IDs, `tokenIdentifier`, student or guardian data, grades, admissions documents, payment payloads, AI prompts, credentials, or request URLs with query strings, headers, cookies, or bodies. Replay, autocapture, pageviews, and person profiles stay off because diagnosing failures does not require tracking students or recording their screens.

## PostHog account and alerts

Choose EU or US Cloud based on the school's data-residency requirements. Use the same region for browser and server ingest and source-map uploads. Keep preview and synthetic QA in a test project separate from production.

Set the [Error Tracking billing limit](https://posthog.com/docs/billing/limits-alerts) to $0 if no spend is approved, or an explicitly approved hard cap. PostHog drops events after the cap. Route [new issue and spike alerts](https://posthog.com/docs/error-tracking/alerts) for production to the on-call channel. Alert on new critical webhook or backend issues and use spike thresholds for recurring issues. Tune those thresholds once you know the normal volume. Keep test alerts out of that channel.

## Convex Free/Starter vs. Pro

Free/Starter can use the fetch-based reporter at the call sites Melo instruments. It does not catch arbitrary failures in queries and mutations; use Convex logs to investigate those. Pro's [native exception reporting](https://docs.convex.dev/production/integrations/exception-reporting) gives broader automatic coverage across function types, but bypasses Melo's allowlist and uses the authenticated user's stable `tokenIdentifier` as PostHog's `distinct_id`. Do not enable it for K-12 deployments without a privacy review. Keep the application reporter as the default even on Pro.
