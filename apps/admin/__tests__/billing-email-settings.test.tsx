import { cleanup, act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { BillingEmailSettings } from "../app/billing/components/BillingEmailSettings";

const mocks = vi.hoisted(() => ({ query: vi.fn(), save: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => mocks.save }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success, error: mocks.error } }));

const schoolId = "school" as Id<"schools">;
const off = { billingEmailsEnabled: false, deliveryEnabled: false, paused: false, revision: 0 };
const on = { billingEmailsEnabled: true, deliveryEnabled: true, paused: false, revision: 1 };

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockReturnValue(off);
});

it("waits for the school setting and saves without changing the displayed choice early", async () => {
  mocks.query.mockReturnValue(undefined);
  const { rerender } = render(<BillingEmailSettings schoolId={schoolId} connected />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading billing email settings");
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  mocks.query.mockReturnValue(off);
  rerender(<BillingEmailSettings schoolId={schoolId} connected />);

  let confirm: ((settings: typeof on) => void) | undefined;
  mocks.save.mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  const toggle = screen.getByRole("switch", { name: "Billing email notifications" });
  fireEvent.click(toggle);
  expect(mocks.save).toHaveBeenCalledWith({ schoolId, enabled: true, expectedRevision: 0 });
  expect(toggle).not.toBeChecked();
  expect(toggle).toBeDisabled();
  expect(mocks.success).not.toHaveBeenCalled();

  await act(async () => { mocks.query.mockReturnValue(on); confirm?.(on); });
  expect(toggle).toBeChecked();
  expect(mocks.success).toHaveBeenCalledWith("Billing emails turned on");
});

it("shows a paused sender separately and does not change the setting after a failed save", async () => {
  mocks.query.mockReturnValue({ ...on, paused: true, deliveryEnabled: false });
  const { rerender } = render(<BillingEmailSettings schoolId={schoolId} connected={false} />);
  const toggle = screen.getByRole("switch");
  expect(toggle).toBeDisabled();
  expect(screen.getByText("Sending is paused for all schools.")).toBeVisible();
  expect(screen.getByText("Reconnect to change this setting.")).toBeVisible();
  expect(mocks.save).not.toHaveBeenCalled();

  rerender(<BillingEmailSettings schoolId={schoolId} connected />);
  mocks.save.mockRejectedValue(new Error("Offline"));
  await act(async () => fireEvent.click(toggle));
  expect(mocks.save).toHaveBeenCalledWith({ schoolId, enabled: false, expectedRevision: 1 });
  expect(mocks.error).toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
  expect(toggle).toBeChecked();
});
