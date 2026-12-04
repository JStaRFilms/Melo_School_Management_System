// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { reportClientError } from "@school/observability/client";
import { createNextRequestErrorHandler } from "@school/observability/server";
import GlobalError from "../app/global-error";
import PortalError from "../app/(portal)/error";
import { onRequestError } from "../instrumentation";

vi.mock("@school/observability/client", () => ({
  reportClientError: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@school/observability/server", () => ({
  createNextRequestErrorHandler: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("forwards Next request errors only on Node", async () => {
  const handler = vi.fn().mockResolvedValue(undefined);
  vi.mocked(createNextRequestErrorHandler).mockReturnValue(handler);
  const args: Parameters<typeof onRequestError> = [
    new Error("Render failed"),
    { path: "/results/123", method: "GET", headers: {} },
    { routerKind: "App Router", routePath: "/results/[id]", routeType: "render", revalidateReason: undefined },
  ];

  vi.stubEnv("NEXT_RUNTIME", "edge");
  await onRequestError(...args);
  expect(createNextRequestErrorHandler).not.toHaveBeenCalled();

  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await onRequestError(...args);
  expect(createNextRequestErrorHandler).toHaveBeenCalledWith({ app: "portal" });
  expect(handler).toHaveBeenCalledOnce();
  expect(handler).toHaveBeenCalledWith(...args);
});

it("reports global errors and keeps a working retry in the fallback document", () => {
  const error = new Error("Private failure details");
  const reset = vi.fn();
  const fallbackDocument = document.implementation.createHTMLDocument();
  const root = createRoot(fallbackDocument);
  try {
    act(() => root.render(<GlobalError error={error} reset={reset} />));

    expect(fallbackDocument.documentElement.lang).toBe("en");
    const fallback = fallbackDocument.body.querySelector('[role="alert"]');
    expect(fallback?.textContent).toContain("Something went wrong");
    expect(fallback?.textContent).not.toContain(error.message);
    expect(reportClientError).toHaveBeenCalledWith(error, { app: "portal", boundary: "global", handled: true });
    fallback?.querySelector("button")?.click();
    expect(reset).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it("reports portal boundary errors without changing the existing recovery UI", () => {
  const error = new Error("Route failed");
  const reset = vi.fn();
  const view = render(<PortalError error={error} reset={reset} />);

  expect(view.getByRole("alert").textContent).toContain("Results are unavailable right now. Try again.");
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "portal", boundary: "portal", handled: true });
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  expect(reset).toHaveBeenCalledOnce();
});
