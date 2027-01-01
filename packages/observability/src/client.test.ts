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


});
