// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { reportClientError } from "@school/observability/client";
import { createNextRequestErrorHandler } from "@school/observability/server";
import GlobalError from "../app/global-error";
import BillingError from "../app/billing/error";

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

it("reports billing boundary errors without changing the existing recovery UI", () => {
  const error = new Error("Route failed");
  const reset = vi.fn();
  const view = render(<BillingError error={error} reset={reset} />);

  expect(view.getByRole("alert").textContent).toContain("Billing access unavailable");
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "admin", boundary: "billing", handled: true });
  fireEvent.click(view.getByRole("button", { name: "Retry" }));
  expect(reset).toHaveBeenCalledOnce();
});
