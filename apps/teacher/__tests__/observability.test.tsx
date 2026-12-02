// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { initClientObservability, reportClientError } from "@school/observability/client";
import { createNextRequestErrorHandler } from "@school/observability/server";
import GlobalError from "../app/global-error";
import ExamEntryError from "../app/assessments/exams/entry/error";
import ReportCardError from "../app/assessments/report-cards/error";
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
  expect(initClientObservability).toHaveBeenCalledWith({ app: "teacher" });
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
  expect(createNextRequestErrorHandler).toHaveBeenCalledWith({ app: "teacher" });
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
    expect(reportClientError).toHaveBeenCalledWith(error, { app: "teacher", boundary: "global", handled: true });
    fallback?.querySelector("button")?.click();
    expect(reset).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it.each([
  { Boundary: ExamEntryError, boundary: "assessments/exams/entry", title: "Session scores temporarily locked" },
  { Boundary: ReportCardError, boundary: "assessments/report-cards", title: "Session reports temporarily locked" },
])("reports $boundary errors and preserves the scoring lock and retry", ({ Boundary, boundary, title }) => {
  const error = new Error("Session scoring regrade in progress");
  const reset = vi.fn();
  const view = render(<Boundary error={error} reset={reset} />);

  expect(view.getByRole("alert").textContent).toContain(title);
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "teacher", boundary, handled: true });
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  expect(reset).toHaveBeenCalledOnce();
});
