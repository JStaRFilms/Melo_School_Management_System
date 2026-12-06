// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { initClientObservability, reportClientError } from "@school/observability/client";
import { createNextRequestErrorHandler } from "@school/observability/server";
import GlobalError from "../app/global-error";
import AuditError from "../app/audit/error";
import CommercialError from "../app/commercial/error";
import GroupError from "../app/groups/error";
import { onRequestError } from "../instrumentation";

vi.mock("@school/observability/client", () => ({
  initClientObservability: vi.fn(),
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

it("initializes browser error reporting for this app", async () => {
  await import("../instrumentation-client");
  expect(initClientObservability).toHaveBeenCalledOnce();
  expect(initClientObservability).toHaveBeenCalledWith({ app: "platform" });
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
  expect(createNextRequestErrorHandler).toHaveBeenCalledWith({ app: "platform" });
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
    expect(reportClientError).toHaveBeenCalledWith(error, { app: "platform", boundary: "global", handled: true });
    fallback?.querySelector("button")?.click();
    expect(reset).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it.each([
  { Boundary: AuditError, boundary: "audit", title: "Audit access unavailable", linksToSchools: true },
  { Boundary: CommercialError, boundary: "commercial", title: "Commercial access unavailable", linksToSchools: false },
  { Boundary: GroupError, boundary: "groups", title: "Group workspace unavailable", linksToSchools: true },
])("reports $boundary errors and preserves recovery", ({ Boundary, boundary, title, linksToSchools }) => {
  const error = new Error("Route failed");
  const reset = vi.fn();
  const view = render(<Boundary error={error} reset={reset} />);

  expect(view.getByRole("heading", { name: title })).toBeVisible();
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "platform", boundary, handled: true });
  if (linksToSchools) {
    expect(view.getByRole("link", { name: "Return to schools" })).toHaveAttribute("href", "/schools");
  }
  fireEvent.click(view.getByRole("button", { name: "Retry" }));
  expect(reset).toHaveBeenCalledOnce();
});
