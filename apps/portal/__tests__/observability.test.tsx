// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { reportClientError } from "@school/observability/client";
import { createNextRequestErrorHandler } from "@school/observability/server";
import GlobalError from "../app/global-error";
import PortalError from "../app/(portal)/error";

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

it("reports portal boundary errors without changing the existing recovery UI", () => {
  const error = new Error("Route failed");
  const reset = vi.fn();
  const view = render(<PortalError error={error} reset={reset} />);

  expect(view.getByRole("alert").textContent).toContain("Results are unavailable right now. Try again.");
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "portal", boundary: "portal", handled: true });
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  expect(reset).toHaveBeenCalledOnce();
});
