import { createHmac } from "node:crypto";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { ConvexError } from "convex/values";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reportConvexError } from "./convex";
import { createNextRequestErrorHandler } from "./server";
import { observabilityApps } from "./types";

const studentName = "Riley Example";
const email = "riley@example.test";
const authToken = "eyJfixture.student.token";
const queryValue = "private-query-marker";
const headerValue = "private-header-marker";
const cookieValue = "private-cookie-marker";
const schoolId = "private-school-record-id";
const tenantSecret = "fixture-tenant-hash-secret";

const request = {
  path: `/api/students/${encodeURIComponent(studentName)}?search=${queryValue}`,
  method: "POST",
  headers: {
    authorization: `Bearer ${authToken}`,
    "x-private-header": headerValue,
    cookie: `student_session=${cookieValue}`,
  },
};
const route: Parameters<ReturnType<typeof createNextRequestErrorHandler>>[2] = {
  routerKind: "App Router",
  routePath: "/api/students/[studentId]",
  routeType: "route",
  revalidateReason: undefined,
};
const convexContext = {
  surface: "httpAction",
  functionName: "billingWebhooks:paystack",
  operation: "handleWebhook",
  schoolId,
  tokenIdentifier: "issuer|private-identity",
  headers: request.headers,
};

describe("loopback PostHog collector", () => {
  const received: { method?: string; url?: string; headers: unknown; body: string }[] = [];
  const collector = createServer((req, res) => {
    const transaction = { method: req.method, url: req.url, headers: req.headers, body: "" };
    received.push(transaction);
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      transaction.body = (req.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"results":{}}');
    });
  });
  const env = {
    POSTHOG_PROJECT_TOKEN: "phc_loopback_fixture",
    POSTHOG_HOST: "",
    OBSERVABILITY_ENV: "preview",
    OBSERVABILITY_TENANT_HASH_SECRET: tenantSecret,
  };

  beforeAll(async () => {
    const listening = once(collector, "listening");
    collector.listen(0, "127.0.0.1");
    await listening;
    const address = collector.address();
    if (!address || typeof address === "string") throw new Error("Collector has no TCP address");
    env.POSTHOG_HOST = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    const closed = once(collector, "close");
    collector.close();
    collector.closeAllConnections();
    await closed;
  });

  beforeEach(() => { received.length = 0; });

  function expectNoPrivateData() {
    const wire = JSON.stringify(received);
    for (const value of [
      studentName, encodeURIComponent(studentName), email, authToken, queryValue, headerValue, cookieValue,
      schoolId, tenantSecret, "private-identity", "x-private-header", "student_session=", "?search=",
    ]) {
      expect(wire).not.toContain(value);
    }
  }

  it("delivers a scrubbed $exception through the real Next.js Node reporter", async () => {
    const onRequestError = createNextRequestErrorHandler({ app: "teacher", env });
    const error = Object.assign(new Error(`Render failed. student_name: ${studentName}; email: ${email}`), {
      digest: "9966240172",
    });
    await onRequestError(error, request, route);

    expect(received).toHaveLength(1);
    const [post] = received;
    expect(post).toMatchObject({ method: "POST", url: "/i/v1/analytics/events" });
    expect(JSON.parse(post.body)).toMatchObject({
      batch: [{
        event: "$exception",
        properties: {
          app: "teacher", environment: "preview", runtime: "nodejs", route_template: "/api/students/:id",
          digest: error.digest, $exception_message: "Unhandled server request exception",
        },
      }],
    });
    expectNoPrivateData();
  });

  it("delivers a scrubbed $exception with a keyed school hash through the real Convex reporter", async () => {
    const error = new ConvexError({
      message: `Webhook settlement failed for ${studentName} ${email} with Bearer ${authToken}`,
      studentName,
      schoolId,
    });
    await reportConvexError(error, { ...convexContext, safeMessage: "Webhook settlement failed" }, { env });

    expect(received).toHaveLength(1);
    const [post] = received;
    expect(post).toMatchObject({ method: "POST", url: "/capture/" });
    expect(JSON.parse(post.body)).toMatchObject({
      event: "$exception",
      properties: {
        app: "convex", environment: "preview", runtime: "convex", function_name: convexContext.functionName,
        school_id_hash: `school_${createHmac("sha256", tenantSecret).update(schoolId).digest("hex").slice(0, 16)}`,
        $exception_message: "Webhook settlement failed",
      },
    });
    expectNoPrivateData();
    expect(post.body).not.toMatch(/schoolId|tokenIdentifier|studentName/);
  });

  it.each(["qa", "development"])("does not send reports in %s without opt-in", async (environment) => {
    const options = { env: { ...env, OBSERVABILITY_ENV: environment } };
    const onRequestError = createNextRequestErrorHandler({ app: "teacher", ...options });
    await onRequestError(new Error("Unexpected isolated render failure"), request, route);
    await reportConvexError(new Error("Unexpected isolated action failure"), convexContext, options);
    expect(received).toHaveLength(0);
  });

  it.each([
    ["validation", new ConvexError("Invalid email")],
    ["auth", new Error("Unauthorized")],
    ["4xx", Object.assign(new Error("Invalid request"), { statusCode: 422 })],
  ])("does not send expected %s rejections", async (_kind, error) => {
    const onRequestError = createNextRequestErrorHandler({ app: "teacher", env });
    await onRequestError(error, request, route);
    await reportConvexError(error, convexContext, { env });
    expect(received).toHaveLength(0);
  });
});

it("covers all seven Next.js apps and every route error boundary", () => {
  const appsRoot = fileURLToPath(new URL("../../../apps/", import.meta.url));
  const nextApps = observabilityApps.filter((app) => app !== "convex");
  let boundaries = 0;
  for (const app of nextApps) {
    const appRoot = join(appsRoot, app);
    const read = (file: string) => readFileSync(join(appRoot, file), "utf8");
    expect(read("instrumentation.ts"), app).toMatch(/process\.env\.NEXT_RUNTIME === "nodejs"/);
    expect(read("instrumentation.ts"), app).toContain(`createNextRequestErrorHandler({ app: "${app}" })`);
    expect(read("instrumentation-client.ts"), app).toContain(`initClientObservability({ app: "${app}" })`);
    expect(read("app/global-error.tsx"), app).toContain(`app="${app}" boundary="global"`);
    expect(read("next.config.js"), app).toContain(`module.exports = withObservabilityNextConfig(nextConfig, { app: "${app}" })`);

    for (const entry of readdirSync(join(appRoot, "app"), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || entry.name !== "error.tsx") continue;
      const file = join(entry.parentPath, entry.name);
      expect(readFileSync(file, "utf8"), file).toContain(`useReportErrorBoundary(error, { app: "${app}", boundary:`);
      boundaries++;
    }
  }
  expect(nextApps).toHaveLength(7);
  expect(boundaries).toBeGreaterThan(0);
});
