import {
  asRecord, dedupFingerprint, exceptionStack, readError, redactSensitiveText, safeCorrelationId, safeLabel, sanitizeRouteTemplate,
} from "./privacy";
import {
  observabilityApps, observabilityEnvironments, observabilityRoles, observabilityRuntimes,
  type ErrorClassification, type ErrorReportContext, type ObservabilityEnvironment,
  type ObservabilityTransport, type SanitizedExceptionPayload,
} from "./types";

export type {
  ErrorClassification, ErrorReportContext, ObservabilityApp, ObservabilityEnvironment,
  ObservabilityRole, ObservabilityTransport, SanitizedExceptionPayload,
} from "./types";
export { redactSensitiveText, sanitizeRouteTemplate } from "./privacy";

export type ObservabilityEnvScope = "server" | "browser" | "convex";

export function resolveObservabilityEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  scope: ObservabilityEnvScope = "server",
): ObservabilityEnvironment {
  const candidates = scope === "browser"
    ? [env.NEXT_PUBLIC_OBSERVABILITY_ENV, env.NEXT_PUBLIC_VERCEL_ENV, env.NODE_ENV]
    : scope === "convex"
      ? [env.OBSERVABILITY_ENV, env.NODE_ENV]
      : [
          env.OBSERVABILITY_ENV,
          env.VERCEL_ENV,
          env.NEXT_PUBLIC_OBSERVABILITY_ENV,
          env.NEXT_PUBLIC_VERCEL_ENV,
          env.NODE_ENV,
        ];
  for (const value of candidates) {
    const normalized = value?.trim().toLowerCase();
    const environment = observabilityEnvironments.find((candidate) => candidate === normalized);
    if (environment) return environment;
  }
  return "development";
}

export function isObservabilityEnabled({ environment, token, explicitEnabled }: {
  environment: ObservabilityEnvironment;
  token?: string;
  explicitEnabled?: string | boolean;
}): boolean {
  return Boolean(token?.trim()) && explicitEnabled !== "false" && explicitEnabled !== false &&
    (explicitEnabled === "true" || explicitEnabled === true || environment === "preview" || environment === "production");
}

export async function hashTenantIdentifier(schoolId?: string, secret?: string): Promise<string | undefined> {
  if (!schoolId?.trim() || !secret?.trim()) return;
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(schoolId));
    return `school_${Array.from(new Uint8Array(signature, 0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    // Fail closed on runtimes without Web Crypto support.
    return undefined;
  }
}

const nextControlFlow = /^NEXT_(?:REDIRECT|NOT_FOUND|HTTP_ERROR_FALLBACK)(?:[;:]|\b)/;
const redactedServerComponent = "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.";
const expectedRejection = /^(?:Unauthorized|Forbidden|(?:Admin|Teacher) access required|Authentication required|Not authenticated|Rate limit(?:ed)?|Too many requests|AbortError)(?:[\s.!:;,-]|$)/i;
const expectedConvexValidation = /^(?:validation(?: error| failed)?|invalid (?:arguments?|input|email|phone|date|password|token|bootstrap token|[\w-]+ id))\b|\b(?:is required|must be (?:at least|at most|a valid))\b/i;
const operationalConvexError = /\b(?:reconciliation|not configured|issuer|roll\s?back|hold remains|failed to provision|webhook|settlement|ledger)\b/i;
const operationalErrorCodes = new Set(["RECONCILIATION_REQUIRED"]);
const expectedErrorCodes = new Set([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
  "INVALID_INPUT",
  "BAD_REQUEST",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "TOO_MANY_REQUESTS",
]);

function statusCode(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599) return value;
}

function normalizedErrorCode(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim().toUpperCase();
}

function resolveSafeExceptionMessage(context: ErrorReportContext): string {
  if (typeof context.safeMessage === "string" && context.safeMessage.trim()) {
    return redactSensitiveText(context.safeMessage.trim());
  }
  if (context.boundary) return "UI error boundary failure";
  if (context.runtime === "browser") return "Unhandled browser exception";
  if (context.runtime === "nodejs" || context.runtime === "edge") return "Unhandled server request exception";
  if (context.runtime === "convex") return "Backend action exception";
  return "Unexpected runtime exception";
}

export function classifyError(error: unknown, context: ErrorReportContext): ErrorClassification {
  const { fields, details, type, message } = readError(error);
  const digest = context.digest || fields?.digest;
  if (context.runtime === "browser" && typeof digest === "string" && digest && message.startsWith(redactedServerComponent)) {
    return { shouldReport: false, reason: "server-component-redaction", operational: false };
  }
  if (context.forceReport || details?.forceReport === true || fields?.forceReport === true) {
    return { shouldReport: true, reason: "forced", operational: true };
  }
  if (nextControlFlow.test(message) || nextControlFlow.test(type) || (typeof digest === "string" && nextControlFlow.test(digest))) {
    return { shouldReport: false, reason: "framework-control-flow", operational: false };
  }
  const code = normalizedErrorCode(context.errorCode ?? fields?.code ?? details?.code);
  if (context.operational || details?.operational === true || fields?.operational === true ||
      (code !== undefined && operationalErrorCodes.has(code))) {
    return { shouldReport: true, reason: "operational", operational: true };
  }
  if (code !== undefined && expectedErrorCodes.has(code)) {
    return { shouldReport: false, reason: "expected-rejection", operational: false };
  }
  if (type === "ConvexError" && operationalConvexError.test(message)) {
    return { shouldReport: true, reason: "operational", operational: true };
  }
  const status = statusCode(context.statusCode ?? fields?.statusCode ?? fields?.status ?? details?.statusCode);
  if ((status !== undefined && status >= 400 && status < 500) || type === "AbortError" ||
      expectedRejection.test(message.trim()) ||
      (type === "ConvexError" && expectedConvexValidation.test(message.trim()))) {
    return { shouldReport: false, reason: "expected-rejection", operational: false };
  }
  return { shouldReport: true, reason: "unexpected", operational: false };
}

export function buildExceptionProperties(error: unknown, context: ErrorReportContext): SanitizedExceptionPayload {
  const { fields, details, type, rawMessage } = readError(error);
  const rawName = typeof fields?.name === "string" ? fields.name : undefined;
  const exceptionType = safeLabel(type) ?? "Error";
  const exceptionMessage = resolveSafeExceptionMessage(context);
  const stack = exceptionStack(
    fields?.stack,
    context.runtime === "browser" ? "web:javascript" : "node:javascript",
    rawName,
    rawMessage,
  );
  const method = context.method?.toUpperCase();
  const handled = typeof context.handled === "boolean" ? context.handled : undefined;
  const untrustedCode = normalizedErrorCode(fields?.code ?? details?.code);
  const allowlistedUntrustedCode = untrustedCode &&
      (operationalErrorCodes.has(untrustedCode) || expectedErrorCodes.has(untrustedCode))
    ? untrustedCode
    : undefined;
  return {
    app: observabilityApps.find((app) => app === context.app) ?? "convex",
    environment: observabilityEnvironments.find((env) => env === context.environment) ?? "development",
    release: safeCorrelationId(context.release),
    runtime: observabilityRuntimes.find((runtime) => runtime === context.runtime),
    surface: safeLabel(context.surface),
    route_template: typeof context.routeTemplate === "string" ? sanitizeRouteTemplate(context.routeTemplate) : undefined,
    function_name: safeLabel(context.functionName),
    request_id: safeCorrelationId(context.requestId),
    digest: safeCorrelationId(context.digest ?? fields?.digest),
    method: method && /^(?:GET|HEAD|POST|PUT|DELETE|CONNECT|OPTIONS|TRACE|PATCH)$/.test(method) ? method : undefined,
    status_code: statusCode(context.statusCode ?? fields?.statusCode ?? fields?.status ?? details?.statusCode),
    role: observabilityRoles.find((role) => role === context.role),
    provider: safeLabel(context.provider),
    operation: safeLabel(context.operation),
    error_code: safeLabel(context.errorCode) ?? allowlistedUntrustedCode,
    boundary: safeLabel(context.boundary),
    handled,
    $exception_type: exceptionType,
    $exception_message: exceptionMessage,
    $exception_list: [{
      type: exceptionType,
      value: exceptionMessage,
      mechanism: handled === undefined ? undefined : { handled },
      stacktrace: stack?.stacktrace,
    }],
    $exception_stacktrace: stack?.text,
  };
}

export async function buildSanitizedExceptionEvent(error: unknown, context: ErrorReportContext): Promise<SanitizedExceptionPayload> {
  return {
    ...buildExceptionProperties(error, context),
    school_id_hash: await hashTenantIdentifier(context.schoolId, context.tenantHashSecret),
  };
}

export function createDeduplicator({ windowMs = 10_000, maxEntries = 500 } = {}) {
  const entries = new Map<string, number>();
  const capacity = Number.isSafeInteger(maxEntries) ? Math.max(0, maxEntries) : 500;
  const ttl = Number.isFinite(windowMs) ? Math.max(0, windowMs) : 10_000;
  return {
    isDuplicate(key: string, now = Date.now()): boolean {
      if (!capacity || !ttl) return false;
      for (const [oldest, expires] of entries) {
        if (expires > now) break;
        entries.delete(oldest);
      }
      if (entries.has(key)) return true;
      if (entries.size >= capacity) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
      }
      entries.set(key, now + ttl);
      return false;
    },
  };
}

const reports = createDeduplicator();
let registeredTransport: ObservabilityTransport | undefined;

export function registerObservabilityTransport(transport: ObservabilityTransport | undefined): void {
  registeredTransport = transport;
}

export async function reportError(error: unknown, context: ErrorReportContext, transport = registeredTransport): Promise<void> {
  try {
    if (!transport || !classifyError(error, context).shouldReport) return;
    const event = await buildSanitizedExceptionEvent(error, context);
    const key = JSON.stringify([
      event.app, event.environment, event.runtime, event.surface, event.route_template, event.function_name,
      event.boundary, event.error_code,
      event.digest ?? [
        event.$exception_type,
        event.$exception_message,
        dedupFingerprint(error),
        event.$exception_stacktrace?.split("\n", 1)[0],
      ],
    ]);
    if (!reports.isDuplicate(key)) await transport(event);
  } catch {
    // Telemetry must not change the result of the code that reported the error.
  }
}

