import type { BeforeSendFn, CaptureResult, PostHogConfig } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({ default: { init: vi.fn(), captureException: vi.fn() } }));

const configForTest = (): Partial<PostHogConfig> => vi.mocked(posthog.init).mock.calls[0][1] ?? {};

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("window", {});
});
afterEach(() => { vi.unstubAllGlobals(); });

async function init() {
  const client = await import("./client");
  await client.initClientObservability({ app: "portal", environment: "production", token: "phc_fixture", release: "release-test" });
  return { client, config: configForTest() };
}

function event(properties: CaptureResult["properties"] = {}): CaptureResult {
  return { uuid: "6f3b4ea5-2ab4-45de-afdd-f88079554f15", event: "$exception", properties };
}

describe("browser exception adapter", () => {
  it("disables tracking and enables only unhandled exception autocapture", async () => {
    const { config } = await init();
    expect(posthog.init).toHaveBeenCalledOnce();
    expect(config).toMatchObject({
      autocapture: false, disable_session_recording: true, capture_pageview: false, capture_pageleave: false,
      capture_dead_clicks: false, capture_performance: false, person_profiles: "never", persistence: "memory",
      disable_persistence: true, advanced_disable_flags: true, disable_external_dependency_loading: true,
      save_campaign_params: false, save_referrer: false, ip: false,
      capture_exceptions: {
        capture_unhandled_errors: true, capture_unhandled_rejections: true, capture_console_errors: false,
      },
    });
  });

  it("does not initialize on the server or in QA without explicit opt-in", async () => {
    const { initClientObservability, reportClientError } = await import("./client");
    vi.stubGlobal("window", undefined);
    initClientObservability({ app: "portal", environment: "production", token: "phc_fixture" });
    vi.stubGlobal("window", {});
    initClientObservability({ app: "portal", environment: "qa", token: "phc_fixture" });
    initClientObservability({ app: "portal", environment: "preview", token: "" });
    await reportClientError(new Error("Needs an active client"), { app: "portal" });
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.captureException).not.toHaveBeenCalled();
    await initClientObservability({ app: "portal", environment: "qa", token: "phc_fixture", explicitEnabled: "true" });
    expect(posthog.init).toHaveBeenCalledOnce();
  });

  it("drops non-exception events and uses an allowlist for SDK exception events", async () => {
    const { config } = await init();
    expect(config.before_send).toBeTypeOf("function");
    const beforeSend = config.before_send as BeforeSendFn;
    for (const name of ["$pageview", "$pageleave", "$autocapture", "$identify", "$snapshot", "custom"]) {
      expect(beforeSend({ ...event(), event: name })).toBeNull();
    }
    const original = {
      ...event({
        $current_url: "https://apply.example.test/s/northside-school/applications/ada-mensah?secret=private#f",
        $pathname: "/s/northside-school/applications/ada-mensah",
        $referrer: "https://private.example.test/path", $referring_domain: "private.example.test",
        $raw_user_agent: "private-agent", $ip: "198.51.100.10", $session_id: "private-session",
        distinct_id: "guardian@example.test", token: "malicious-token-override", studentName: "Example Student", grades: [90],
        $exception_list: [{
          type: "TypeError", value: "Unexpected Alice Mensah guardian@example.test sk_test_secret",
          mechanism: { handled: false, source: "private-source" },
          stacktrace: { frames: [{
            filename: "https://school.example.test/_next/static/chunks/123abcd.js?secret=1",
            function: "fail", lineno: 23, colno: 4, chunk_id: "6f3b4ea5-2ab4-45de-afdd-f88079554f15",
            vars: { prompt: "private-prompt" }, context_line: "private-source-line",
          }] },
        }, { type: "Error", value: "private-cause" }],
      }),
      $set: { email: "private@school.example.test" },
    };
    const filtered = beforeSend(original);
    expect(JSON.parse(JSON.stringify(filtered))).toEqual({
      uuid: original.uuid,
      event: "$exception",
      properties: {
        app: "portal", environment: "production", release: "release-test", runtime: "browser",
        handled: false,
        distinct_id: "browser:production:portal", token: "phc_fixture", $process_person_profile: false, $geoip_disable: true,
        $exception_type: "TypeError", $exception_message: "Unhandled browser exception",
        $exception_list: [{
          type: "TypeError", value: "Unhandled browser exception", mechanism: { handled: false },
          stacktrace: { type: "raw", frames: [{
            platform: "web:javascript", filename: "/_next/static/chunks/123abcd.js",
            function: "fail", lineno: 23, colno: 4, chunk_id: "6f3b4ea5-2ab4-45de-afdd-f88079554f15",
          }] },
        }],
      },
    });
    expect(JSON.stringify(filtered)).not.toMatch(/northside-school|ada-mensah|Alice Mensah|guardian@/);
    expect(beforeSend(original)).toBeNull();
    expect(beforeSend(event({
      route_template: "/s/[schoolSlug]/applications/[publicId]",
      $pathname: "/s/northside-school/applications/ada-mensah",
      $current_url: "https://private.example.test/unused",
      $exception_message: "unexpected application failure",
    }))?.properties.route_template).toBe("/s/:id/applications/:id");
  });

  it("blocks expected and redacted RSC reports before calling the SDK", async () => {
    const { client, config } = await init();
    const rsc = Object.assign(new Error(
      "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
    ), { digest: "12345" });
    await client.reportClientError(rsc, { app: "portal", boundary: "grades" });
    await client.reportClientError(new Error("Unauthorized"), { app: "portal" });
    expect(posthog.captureException).not.toHaveBeenCalled();
    const beforeSend = config.before_send as BeforeSendFn;
    expect(beforeSend(event({ digest: rsc.digest, $exception_message: rsc.message }))).toBeNull();
    expect(beforeSend(event({ $exception_message: "Rate limit exceeded" }))).toBeNull();

    await client.reportClientError(new Error("Retry failed for Alice Mensah pupil@example.test"), {
      app: "portal", boundary: "grades", handled: true, schoolId: "private-school", tenantHashSecret: "private-key",
    });
    const [error, properties] = vi.mocked(posthog.captureException).mock.calls[0];
    expect(error).toMatchObject({ message: "UI error boundary failure" });
    expect(properties).toMatchObject({ app: "portal", boundary: "grades", handled: true });
    expect(properties?.school_id_hash).toBeUndefined();
    expect(beforeSend(event(properties))).not.toBeNull();
  });
});
