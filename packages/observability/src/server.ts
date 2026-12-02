import type { Instrumentation } from "next";
import { PostHog } from "posthog-node";
import {
  isObservabilityEnabled, reportError, resolveObservabilityEnvironment,
  type ErrorReportContext, type ObservabilityApp,
} from "./core";
import { errorForSdk, sdkExceptionList } from "./privacy";

interface ServerReportOptions {
  env?: Readonly<Record<string, string | undefined>>;
  timeoutMs?: number;
}

export async function reportServerError(
  error: unknown,
  context: ErrorReportContext,
  options: ServerReportOptions = {},
): Promise<void> {
  try {
    const env = options.env ?? process.env;
    const environment = context.environment ?? resolveObservabilityEnvironment(env, "server");
    const token = (env.POSTHOG_PROJECT_TOKEN?.trim() || env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim());
    const explicitEnabled = env.OBSERVABILITY_ENABLED?.trim() || env.NEXT_PUBLIC_OBSERVABILITY_ENABLED?.trim();
    if (!token || !isObservabilityEnabled({
      environment, token, explicitEnabled,
    })) return;
    const host = (env.POSTHOG_HOST?.trim() || env.NEXT_PUBLIC_POSTHOG_HOST?.trim() ||
      "https://us.i.posthog.com").replace(/\/+$/, "");
    const timeoutMs = options.timeoutMs ?? 2_000;

    await reportError(error, {
      ...context,
      environment,
      runtime: "nodejs",
      release: context.release ?? env.OBSERVABILITY_RELEASE ?? env.VERCEL_GIT_COMMIT_SHA,
      tenantHashSecret: env.OBSERVABILITY_TENANT_HASH_SECRET,
    }, async (event) => {
      const distinctId = `server:${event.environment}:${event.app}`;
      const client = new PostHog(token, {
        host,
        flushAt: 1,
        flushInterval: 0,
        requestTimeout: timeoutMs,
        captureMaxRetries: 0,
        enableExceptionAutocapture: false,
        disableGeoip: true,
        captureTracingHeaders: false,
        beforeSend: (captured) => captured.event === "$exception" ? {
          ...captured,
          distinctId,
          options: { process_person_profile: false },
          properties: {
            ...event,
            $exception_list: sdkExceptionList(captured.properties?.$exception_list, event.$exception_list[0], "node:javascript"),
            $geoip_disable: true,
          },
        } : null,
      });
      try {
        await client.captureExceptionImmediate(errorForSdk(event, error), { distinctId });
      } finally {
        await client.shutdown(timeoutMs);
      }
    });
  } catch {
    // Instrumentation must not cause another request failure.
  }
}

export function createNextRequestErrorHandler({
  app,
  release,
  ...options
}: ServerReportOptions & {
  app: ObservabilityApp;
  release?: string;
}): Instrumentation.onRequestError {
  return async (error, request, context) => {
    await reportServerError(error, {
      app,
      release,
      surface: context.routeType,
      routeTemplate: context.routePath || undefined,
      method: request.method,
      handled: false,
    }, options);
  };
}
