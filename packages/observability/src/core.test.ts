import { createHmac } from "node:crypto";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSanitizedExceptionEvent, classifyError, createDeduplicator, hashTenantIdentifier,
  isObservabilityEnabled, redactSensitiveText, registerObservabilityTransport, reportError,
  resolveObservabilityEnvironment, sanitizeRouteTemplate, type ErrorReportContext,
} from "./core";

const context = { app: "admin", environment: "production", runtime: "nodejs" } satisfies ErrorReportContext;
const rscMessage = "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details. A digest property is included on this error instance which may provide additional details about the nature of the error.";

const privateFields = {
  headers: { authorization: "secret-header" }, cookies: "private-cookie", body: "private-body",
  studentName: "Example Student", email: "guardian@example.test", grades: [91],
  paymentPayload: { reference: "private-payment" }, prompt: "private-prompt",
};

describe("privacy", () => {
  it.each([
    ["https://pupil:pass@school.example/students/253/grades?name=Alice#secret", "/students/:id/grades"],
    ["//school.example/applications/f81d4fae-7dec-11d0-a765-00a0c91e6bf6", "/applications/:id"],
    ["/api/abcdef01234567/a32bd0cee63f410b8b21f8db4c4ae131", "/api/:id/:id"],
    ["/portal/jd7dx58yv56pm9ds3bwk7rr24h7q2fzk", "/portal/:id"],
    ["/reset/eyJabc.def.ghi/sk_test_abcd/phc_example", "/reset/:id/:id/:id"],
    ["/admin/guardian%40example.test/%252Fpath", "/admin/:id/:id"],
    ["/schools/[schoolId]/students/[...slug]", "/schools/:id/students/:id"],
    ["/students/:id", "/students/:id"],
    ["https://example.test?token=secret", "/"],
  ])("sanitizes %s", (input, expected) => {
    expect(sanitizeRouteTemplate(input)).toBe(expected);
  });

  it.each([
    "guardian@example.test", "+233 (24) 555-0199", "+1-212-555-0182", "024 555 0199",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature", "Bearer private-access-token", "Basic dXNlcjpwYXNz",
    "phc_testsecret", "phx_testsecret", "sk_live_testsecret", "pk_testsecret", "re_testsecret", "whsec_testsecret",
    "https://admin.example.test/path?name=Alice#value", "name=Alice&private=true",
  ])("scrubs %s from free text", (value) => {
    const prefix = value.startsWith("name=") ? "failed /api?" : "failed ";
    const sanitized = redactSensitiveText(`${prefix}${value} now`);
    expect(sanitized).toContain("failed");
    expect(sanitized).not.toContain(value);
  });

  it.each([
    'Cookie: sid=opaque!; guardian=Alice Smith', '"authorization" = "opaque value"',
    'request dump {"studentName":"Alice Smith","grades":[91]}', 'prompt: answer a school question',
  ])("drops free-text dumps with sensitive fields", (text) => {
    expect(redactSensitiveText(text)).toBe("[redacted]");
  });

  it("redacts before truncating and does not split a surrogate pair", () => {
    expect(redactSensitiveText("failed guardian@example.test", 15)).toBe("failed [redacte");
    expect(redactSensitiveText("fail 😀 next", 6)).toBe("fail ");
    expect(redactSensitiveText("x".repeat(16_385))).toBe("[redacted]");
  });

  it("hashes tenants with HMAC-SHA256 and never falls back to the ID", async () => {
    const school = "internal-school-id";
    const secret = "test-hmac-key";
    const expected = createHmac("sha256", secret).update(school).digest("hex").slice(0, 16);
    expect(await hashTenantIdentifier(school, secret)).toBe(`school_${expected}`);
    expect(await hashTenantIdentifier(school, "other-test-key")).not.toBe(`school_${expected}`);
    expect(await hashTenantIdentifier(school)).toBeUndefined();
    expect(await hashTenantIdentifier(undefined, secret)).toBeUndefined();
  });

  it("constructs an allowlisted exception with fixed safe messages, sanitized metadata, and stack frames", async () => {
    const error = Object.assign(
      new TypeError("Failed for Alice Mensah j579abc123def456 guardian@example.test"),
      privateFields,
      { digest: "981243771" },
    );
    error.stack = `${error.name}: ${error.message}\n    at processGrade (https://school.example/_next/static/chunks/grade.js?session=private-value:12:8)\n    at save (/Users/Example Student/melo/packages/observability/store.ts:8:3)`;
    const event = await buildSanitizedExceptionEvent(error, {
      ...context, ...privateFields, routeTemplate: "/students/123/grades?value=99", method: "post",
      schoolId: "raw-school", tenantHashSecret: "test-key", role: "teacher", boundary: "grades", handled: true,
      release: "abcdef123", statusCode: 503, surface: "route", functionName: "grades:save", requestId: "req-1234",
      provider: "convex", operation: "save", errorCode: "GRADES_SAVE_FAILED",
    });
    expect(JSON.parse(JSON.stringify(event))).toEqual({
      app: "admin", environment: "production", runtime: "nodejs", release: "abcdef123", surface: "route",
      route_template: "/students/:id/grades", function_name: "grades:save", request_id: "req-1234",
      digest: "981243771", method: "POST", status_code: 503, role: "teacher", school_id_hash: expect.stringMatching(/^school_[a-f0-9]{16}$/),
      provider: "convex", operation: "save", error_code: "GRADES_SAVE_FAILED", boundary: "grades", handled: true,
      $exception_type: "TypeError", $exception_message: "UI error boundary failure",
      $exception_list: [{ type: "TypeError", value: "UI error boundary failure", mechanism: { handled: true }, stacktrace: {
        type: "raw", frames: [
          { filename: "store.ts", function: "save", lineno: 8, colno: 3, platform: "node:javascript" },
          { filename: "/_next/static/chunks/grade.js", function: "processGrade", lineno: 12, colno: 8, platform: "node:javascript" },
        ],
      } }],
      $exception_stacktrace: "    at processGrade (/_next/static/chunks/grade.js:12:8)\n    at save (store.ts:8:3)",
    });
    expect(JSON.stringify(event)).not.toMatch(/Alice Mensah|j579abc123def456|guardian@/);

    const reviewed = await buildSanitizedExceptionEvent(error, {
      ...context,
      safeMessage: "Reviewed failure for guardian@example.test",
    });
    expect(reviewed.$exception_message).toBe("Reviewed failure for [redacted]");
    expect(reviewed.$exception_list[0].value).toBe("Reviewed failure for [redacted]");
  });

  it("preserves original throw site before V8 async Promise.all frames and strips forged browser paths", async () => {
    const asyncError = new Error("Async load failed");
    asyncError.stack = [
      "Error: Async load failed",
      "    at throwSite (https://school.example/_next/static/chunks/report.js:18:5)",
      "    at async Promise.all (index 0)",
      "    at outerLoader (https://school.example/_next/static/chunks/loader.js:42:7)",
    ].join("\n");
    const asyncEvent = await buildSanitizedExceptionEvent(asyncError, { ...context, runtime: "browser" });
    expect(asyncEvent.$exception_stacktrace).toBe(
      "    at throwSite (/_next/static/chunks/report.js:18:5)\n    at outerLoader (/_next/static/chunks/loader.js:42:7)",
    );

    const forged = new Error("Load failed\n    at renderStudent (/apps/AliceMensah.js:12:4)");
    forged.stack = `Error: ${forged.message}\n    at loadReport (https://school.example/_next/static/chunks/report.js:42:7)`;
    forged.message = "Mutated after stack capture";
    const forgedEvent = await buildSanitizedExceptionEvent(forged, { ...context, runtime: "browser" });
    expect(forgedEvent.$exception_message).toBe("Unhandled browser exception");
    expect(forgedEvent.$exception_stacktrace).toBe("    at loadReport (/_next/static/chunks/report.js:42:7)");
    expect(forgedEvent.$exception_list[0].stacktrace?.frames).toEqual([
      { platform: "web:javascript", filename: "/_next/static/chunks/report.js", function: "loadReport", lineno: 42, colno: 7 },
    ]);
    expect(JSON.stringify(forgedEvent)).not.toContain("AliceMensah");
  });

  it("never serializes Convex data, untrusted error codes, arbitrary messages, or unstructured thrown objects", async () => {
    const error = new ConvexError({ ...privateFields, message: "Raw Alice Mensah error", code: "AliceMensah" });
    const event = await buildSanitizedExceptionEvent(error, context);
    expect(event.$exception_message).toBe("Unhandled server request exception");
    expect(event.error_code).toBeUndefined();
    expect(JSON.stringify(event)).not.toContain("AliceMensah");
    const known = await buildSanitizedExceptionEvent(
      new ConvexError({ code: "RECONCILIATION_REQUIRED", message: "Reviewed legacy user mapping required" }),
      context,
    );
    expect(known.error_code).toBe("RECONCILIATION_REQUIRED");
    const thrownObject = await buildSanitizedExceptionEvent(privateFields, { app: "admin", environment: "production" });
    expect(thrownObject.$exception_message).toBe("Unexpected runtime exception");
  });
});

describe("classification", () => {
  it.each([
    "Unauthorized", "Forbidden", "Admin access required", "Teacher access required",
    "Authentication required", "Not authenticated", "Rate limit exceeded", "Too many requests",
    "NEXT_REDIRECT", "NEXT_NOT_FOUND", "NEXT_HTTP_ERROR_FALLBACK;404", "Validation failed",
    "Invalid argument", "School name is required", "Password must be at least 8 characters",
  ])("suppresses the expected Convex rejection %s", (message) => {
    expect(classifyError(new ConvexError(message), context)).toMatchObject({ shouldReport: false, operational: false });
  });

  it.each([
    "School hold remains pending operator reconciliation", "Authentication issuer is not configured",
    "Deletion rollback required", "Failed to provision", "Payment webhook failed", "Settlement failed", "Ledger mismatch",
  ])("retains an operational Convex error: %s", (message) => {
    expect(classifyError(new ConvexError({ message, statusCode: 409 }), context)).toMatchObject({
      shouldReport: true, operational: true,
    });
  });

  it("honors operational markers, force and unexpected errors", () => {
    expect(classifyError(new ConvexError({ message: "Unauthorized", operational: true }), context).operational).toBe(true);
    expect(classifyError(new ConvexError({ forceReport: true, statusCode: 400 }), context).shouldReport).toBe(true);
    const badRequest = Object.assign(new Error("Rejected"), { statusCode: 429 });
    expect(classifyError(badRequest, context).shouldReport).toBe(false);
    expect(classifyError(badRequest, { ...context, forceReport: true }).shouldReport).toBe(true);
    expect(classifyError(Object.assign(new Error("Cancelled"), { name: "AbortError" }), context).shouldReport).toBe(false);
    expect(classifyError(new Error("Invalid database connection"), context).shouldReport).toBe(true);
    expect(classifyError(new ConvexError("Unrecognized internal error"), context).shouldReport).toBe(true);
    expect(classifyError(Object.assign(new Error("Failed"), { statusCode: 500 }), context).shouldReport).toBe(true);
    expect(classifyError(Object.assign(new Error(), { digest: "NEXT_REDIRECT;replace;/private;307;" }), context).shouldReport).toBe(false);
  });

  it("classifies Convex domain error codes before message patterns", () => {
    expect(classifyError(new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in required" }), context)).toMatchObject({
      shouldReport: false, reason: "expected-rejection", operational: false,
    });
    expect(classifyError(new ConvexError({
      code: "FORBIDDEN", message: "Not authorized: ambiguous branch membership; reviewed mapping required",
    }), context)).toMatchObject({
      shouldReport: false, reason: "expected-rejection", operational: false,
    });
    expect(classifyError(new ConvexError({
      code: "FORBIDDEN", message: "No active family portal membership",
    }), context)).toMatchObject({
      shouldReport: false, reason: "expected-rejection", operational: false,
    });
    expect(classifyError(new ConvexError({
      code: "RECONCILIATION_REQUIRED", message: "Reviewed legacy user mapping required",
    }), context)).toMatchObject({
      shouldReport: true, reason: "operational", operational: true,
    });
    expect(classifyError(new Error('User note: ConvexError: {"code":"FORBIDDEN"}'), context)).toMatchObject({
      shouldReport: true, reason: "unexpected", operational: false,
    });
    expect(classifyError(
      new Error('[CONVEX Q(functions/academic/auth:me)] Uncaught ConvexError: {"code":"UNAUTHENTICATED","message":"Sign in required"}'),
      context,
    )).toMatchObject({
      shouldReport: false, reason: "expected-rejection", operational: false,
    });
  });

  it("suppresses only the browser re-report of a redacted Server Component error", () => {
    const browser = { ...context, runtime: "browser" } as const;
    const redacted = Object.assign(new Error(rscMessage), { digest: "5998312335" });
    expect(classifyError(redacted, browser).reason).toBe("server-component-redaction");
    expect(classifyError(redacted, context).shouldReport).toBe(true);
    expect(classifyError(new Error(rscMessage), browser).shouldReport).toBe(true);
    expect(classifyError(Object.assign(new Error("Unexpected client error"), { digest: "5998312335" }), browser).shouldReport).toBe(true);
  });
});

describe("environment and reporting", () => {
  afterEach(() => registerObservabilityTransport(undefined));

  it("resolves server settings before public settings and scopes browser/convex runtimes", () => {
    expect(resolveObservabilityEnvironment({ NEXT_PUBLIC_OBSERVABILITY_ENV: "preview", OBSERVABILITY_ENV: "qa", NODE_ENV: "production" }, "server")).toBe("qa");
    expect(resolveObservabilityEnvironment({ NEXT_PUBLIC_OBSERVABILITY_ENV: " QA ", OBSERVABILITY_ENV: "preview", NODE_ENV: "production" }, "browser")).toBe("qa");
    expect(resolveObservabilityEnvironment({ NEXT_PUBLIC_OBSERVABILITY_ENV: "production", OBSERVABILITY_ENV: "qa" }, "convex")).toBe("qa");
    expect(resolveObservabilityEnvironment({ NEXT_PUBLIC_OBSERVABILITY_ENV: "production" }, "convex")).toBe("development");
    expect(resolveObservabilityEnvironment({ OBSERVABILITY_ENV: "qa", VERCEL_ENV: "production" })).toBe("qa");
    expect(resolveObservabilityEnvironment({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe("preview");
    expect(resolveObservabilityEnvironment({ NODE_ENV: "production" })).toBe("production");
    expect(resolveObservabilityEnvironment({ NODE_ENV: "test" })).toBe("development");
  });

  it.each(["development", "qa", "preview", "production"] as const)("gates %s with token and opt-in", (environment) => {
    const token = "phc_fixture";
    expect(isObservabilityEnabled({ environment, token })).toBe(environment === "preview" || environment === "production");
    expect(isObservabilityEnabled({ environment, token, explicitEnabled: "true" })).toBe(true);
    expect(isObservabilityEnabled({ environment, token, explicitEnabled: "false" })).toBe(false);
    expect(isObservabilityEnabled({ environment, token: " ", explicitEnabled: "true" })).toBe(false);
  });

  it("expires entries after TTL and evicts the oldest entry at capacity", () => {
    const dedup = createDeduplicator({ windowMs: 100, maxEntries: 2 });
    expect(dedup.isDuplicate("A", 0)).toBe(false);
    expect(dedup.isDuplicate("A", 50)).toBe(true);
    expect(dedup.isDuplicate("B", 51)).toBe(false);
    expect(dedup.isDuplicate("C", 52)).toBe(false);
    expect(dedup.isDuplicate("B", 53)).toBe(true);
    expect(dedup.isDuplicate("A", 54)).toBe(false);
    expect(dedup.isDuplicate("A", 154)).toBe(false);
  });

  it("filters, deduplicates identical errors, and reports distinct stackless errors separately", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("offline"));
    registerObservabilityTransport(transport);
    const first = Object.assign(new Error("DB timeout on billing"), { stack: undefined });
    const second = Object.assign(new Error("Payment gateway DNS failed"), { stack: undefined });
    const convexA = Object.assign(new ConvexError({ reason: "quota_exhausted" }), { message: "truncated...", stack: undefined });
    const convexB = Object.assign(new ConvexError({ reason: "provider_down" }), { message: "truncated...", stack: undefined });
    await expect(reportError(first, context)).resolves.toBeUndefined();
    await reportError(first, context);
    await reportError(second, context);
    await reportError(convexA, context);
    await reportError(convexA, context);
    await reportError(convexB, context);
    await reportError(new Error("Unauthorized"), context);
    expect(transport).toHaveBeenCalledTimes(4);
    expect(transport).toHaveBeenNthCalledWith(1, expect.objectContaining({ $exception_message: "Unhandled server request exception" }));
    expect(transport).toHaveBeenNthCalledWith(4, expect.objectContaining({ $exception_type: "ConvexError", $exception_message: "Unhandled server request exception" }));
  });
});
