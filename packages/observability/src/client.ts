import type { BeforeSendFn, PostHog, PostHogConfig } from "posthog-js";
import {
  buildExceptionProperties, classifyError, createDeduplicator, isObservabilityEnabled,
  reportError, resolveObservabilityEnvironment,
  type ErrorReportContext, type ObservabilityApp, type ObservabilityEnvironment,
} from "./core";
import { asRecord, dedupFingerprint, errorForSdk, fingerprintText, sdkExceptionList } from "./privacy";
import { observabilityRoles } from "./types";

interface ClientOptions {
  app: ObservabilityApp;
  environment?: ObservabilityEnvironment;
  token?: string;
  host?: string;
  release?: string;
  explicitEnabled?: string | boolean;
}

type ClientContext = Pick<ErrorReportContext, "app" | "release"> & { environment: ObservabilityEnvironment };
let activeContext: ClientContext | undefined;
let sdkPromise: Promise<PostHog | undefined> | undefined;

function createBeforeSend(context: ClientContext, token: string): BeforeSendFn {
  const dedup = createDeduplicator();
  return (event) => {
    try {
      if (event.event !== "$exception") return null;
      const properties = asRecord(event.properties) ?? {};
      const sdkList = properties.$exception_list;
      const primary = Array.isArray(sdkList) ? asRecord(sdkList[0]) : undefined;
      const mechanism = asRecord(primary?.mechanism);
      const text = (value: unknown) => typeof value === "string" ? value : undefined;
      const handled = properties.handled ?? mechanism?.handled;
      const error = {
        name: text(properties.$exception_type) ?? text(primary?.type),
        message: text(properties.$exception_message) ?? text(primary?.value),
        stack: properties.$exception_stacktrace,
        digest: text(properties.digest),
      };
      const reportContext: ErrorReportContext = {
        ...context,
        runtime: "browser",
        surface: text(properties.surface),
        routeTemplate: text(properties.route_template),
        functionName: text(properties.function_name),
        requestId: text(properties.request_id),
        method: text(properties.method),
        statusCode: typeof properties.status_code === "number" ? properties.status_code : undefined,
        role: observabilityRoles.find((role) => role === properties.role),
        provider: text(properties.provider),
        operation: text(properties.operation),
        errorCode: text(properties.error_code),
        boundary: text(properties.boundary),
        safeMessage: text(properties.safe_message),
        handled: typeof handled === "boolean" ? handled : undefined,
        forceReport: properties.forceReport === true,
      };
      if (!classifyError(error, reportContext).shouldReport) return null;
      const payload = buildExceptionProperties(error, reportContext);
      payload.$exception_list = sdkExceptionList(sdkList, payload.$exception_list[0], "web:javascript", error.message);
      const messageFingerprint = text(properties._dedup_fingerprint) ?? fingerprintText(error.message ?? "");
      const key = JSON.stringify([
        payload.route_template, payload.boundary, payload.error_code, payload.digest ?? [
          payload.$exception_type,
          payload.$exception_message,
          messageFingerprint,
          payload.$exception_list[0].stacktrace?.frames.at(-1),
        ],
      ]);
      if (dedup.isDuplicate(key)) return null;
      return {
        uuid: event.uuid,
        event: "$exception",
        timestamp: event.timestamp,
        properties: {
          ...payload,
          token, // Required by PostHog ingest. Use the configured public token, never the incoming property.
          distinct_id: `browser:${payload.environment}:${payload.app}`,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      };
    } catch {
      return null;
    }
  };
}

export function initClientObservability(options: ClientOptions): Promise<void> | void {
  if (typeof window === "undefined" || activeContext) return;

  try {
    const environment = options.environment ?? resolveObservabilityEnvironment({
      NEXT_PUBLIC_OBSERVABILITY_ENV: process.env.NEXT_PUBLIC_OBSERVABILITY_ENV,
      NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
      NODE_ENV: process.env.NODE_ENV,
    }, "browser");
    const token = (options.token ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)?.trim();
    if (!token || !isObservabilityEnabled({
      environment, token, explicitEnabled: options.explicitEnabled ?? process.env.NEXT_PUBLIC_OBSERVABILITY_ENABLED,
    })) return;

    const context: ClientContext = {
      app: options.app,
      environment,
      release: options.release ?? process.env.NEXT_PUBLIC_OBSERVABILITY_RELEASE ?? process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    };
    const config: Partial<PostHogConfig> = {
      api_host: options.host ?? process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
      autocapture: false,
      disable_session_recording: true,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_performance: false,
      capture_heatmaps: false,
      rageclick: false,
      person_profiles: "never",
      persistence: "memory",
      disable_persistence: true,
      disable_surveys: true,
      disable_conversations: true,
      disable_product_tours: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      save_campaign_params: false,
      save_referrer: false,
      ip: false,
      debug: false,
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
      before_send: createBeforeSend(context, token),
    };
    activeContext = context;
    sdkPromise = import("posthog-js")
      .then(({ default: posthog }) => {
        posthog.init(token, config);
        return posthog;
      })
      .catch(() => {
        // The app can start without telemetry.
        activeContext = undefined;
        sdkPromise = undefined;
        return undefined;
      });
    return sdkPromise.then(() => undefined);
  } catch {
    // The app can start without telemetry.
  }
}

export async function reportClientError(error: unknown, context: ErrorReportContext): Promise<void> {
  if (!activeContext || !sdkPromise) return;
  const posthog = await sdkPromise;
  if (!posthog || !activeContext) return;
  await reportError(error, {
    ...context,
    ...activeContext,
    runtime: "browser",
    tenantHashSecret: undefined,
  }, (event) => {
    // Use SDK frames for debug ID lookup; before_send will rebuild the safe exception list.
    const properties: Record<string, unknown> = {
      ...event,
      ...(context.safeMessage ? { safe_message: context.safeMessage } : {}),
      _dedup_fingerprint: dedupFingerprint(error),
      forceReport: true,
    };
    delete properties.$exception_list;
    posthog.captureException(errorForSdk(event, error), properties);
  });
}
