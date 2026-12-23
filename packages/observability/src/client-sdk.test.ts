// @vitest-environment jsdom
import { gunzipSync } from "node:zlib";
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("ships only a scrubbed exception when the browser SDK catches a window error", async () => {
  const fetchImpl = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>()
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchImpl);
  vi.stubGlobal("CompressionStream", undefined);
  window.history.replaceState(null, "", "/s/northside-school/applications/ada-mensah?name=Alice#private");

  // Import after stubbing fetch/CompressionStream so posthog-js binds to the stubbed globals,
  // and before fake timers so module loading cannot be stalled.
  const { initClientObservability } = await import("./client");
  const { default: posthog } = await import("posthog-js");
  vi.useFakeTimers();

  await initClientObservability({
    app: "portal", environment: "preview", token: "phc_fixture", host: "https://browser-ingest.example.test",
  });
  posthog.capture("$pageview", { email: "private-pageview@example.test" });
  posthog.capture("custom", { prompt: "private-prompt" });
  const unauthenticated = new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in required" });
  const forbidden = new ConvexError({ code: "FORBIDDEN", message: "No active family portal membership" });
  window.onerror?.(unauthenticated.message, window.location.href, 1, 1, unauthenticated);
  window.onerror?.(forbidden.message, window.location.href, 1, 1, forbidden);

  const error = new Error("Unhandled browser failure for Alice Mensah guardian@example.test\n    at spoof (AliceMensah.js:1:1)");
  error.stack = `Error: ${error.message}\n    at handler (https://apply.example.test/_next/static/chunks/main.js:10:2)`;
  expect(window.onerror).toBeTypeOf("function");
  window.onerror?.(error.message, window.location.href, 1, 1, error);

  const singleLineSpoof = new Error("    at spoof (AliceMensah.js:1:1)");
  singleLineSpoof.name = "";
  singleLineSpoof.stack = "    at spoof (AliceMensah.js:1:1)\n    at handler (https://apply.example.test/_next/static/chunks/other.js:20:3)";
  window.onerror?.(singleLineSpoof.message, window.location.href, 1, 1, singleLineSpoof);

  const reconciliation = new ConvexError({ code: "RECONCILIATION_REQUIRED", message: "Reviewed legacy user mapping required" });
  window.onerror?.(reconciliation.message, window.location.href, 1, 1, reconciliation);

  await vi.advanceTimersByTimeAsync(5_000);
  expect(fetchImpl).toHaveBeenCalledOnce();
  const [url, init] = fetchImpl.mock.calls[0];
  expect(String(url)).toMatch(/^https:\/\/browser-ingest\.example\.test\/e\//);
  const body = await new Response(init?.body).arrayBuffer();
  const json = gunzipSync(body).toString();
  const parsed = JSON.parse(json);
  expect(parsed).toMatchObject({
    api_key: "phc_fixture",
    batch: [
      {
        event: "$exception",
        properties: {
          distinct_id: "browser:preview:portal", token: "phc_fixture", app: "portal", runtime: "browser",
          $exception_message: "Unhandled browser exception",
          $process_person_profile: false, $geoip_disable: true,
        },
      },
      {
        event: "$exception",
        properties: {
          distinct_id: "browser:preview:portal", token: "phc_fixture", app: "portal", runtime: "browser",
          $exception_message: "Unhandled browser exception",
          $process_person_profile: false, $geoip_disable: true,
        },
      },
      {
        event: "$exception",
        properties: {
          distinct_id: "browser:preview:portal", token: "phc_fixture", app: "portal", runtime: "browser",
          $exception_type: "ConvexError",
          $exception_message: "Unhandled browser exception",
          error_code: "RECONCILIATION_REQUIRED",
          $process_person_profile: false, $geoip_disable: true,
        },
      },
    ],
  });
  expect(parsed.batch[0].properties.route_template).toBeUndefined();
  expect(json).not.toMatch(/Alice Mensah|AliceMensah|ada-mensah|northside-school|guardian@|private-pageview|private-prompt|name=Alice|UNAUTHENTICATED|FORBIDDEN|\$current_url|\$raw_user_agent/);
}, 15_000);
