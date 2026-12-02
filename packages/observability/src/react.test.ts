// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportClientError } from "./client";
import { GlobalErrorFallback } from "./react";

vi.mock("./client", () => ({ reportClientError: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(reportClientError).mockRejectedValue(new Error("Telemetry is offline"));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("renders an accessible retry without exposing the error, and deduplicates boundary reports", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const reset = vi.fn();
  const error = Object.assign(new Error("Private student details"), { digest: "99424229" });
  const render = (boundaryError: typeof error) => root.render(createElement(StrictMode, null,
    createElement(GlobalErrorFallback, { error: boundaryError, reset, app: "portal", boundary: "grades" })));
  try {
    await act(async () => render(error));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
    expect(host.textContent).not.toContain(error.message);
    const button = host.querySelector("button");
    expect(button?.textContent).toBe("Retry");
    await act(async () => { button?.click(); });
    expect(reset).toHaveBeenCalledOnce();

    await act(async () => render(Object.assign(new Error("Same digest"), { digest: error.digest })));
    expect(reportClientError).toHaveBeenCalledOnce();
    expect(reportClientError).toHaveBeenCalledWith(error, { app: "portal", boundary: "grades", handled: true });
  } finally {
    await act(async () => root.unmount());
  }
});
