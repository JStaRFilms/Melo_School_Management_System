// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { EmailChoices } from "../app/(portal)/settings/EmailChoices";

const mocks = vi.hoisted(() => ({ query: vi.fn(), save: vi.fn(), connected: true }));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => mocks.save,
  useConvexConnectionState: () => ({ isWebSocketConnected: mocks.connected }) }));

const school = { schoolId: "school" as Id<"schools">, name: "Maple Campus" };
const choice = { category: "fee_reminder", enabled: true, reviewedVersion: "review" };
const result = { canSave: true, deliveryEnabled: false, choices: [choice] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.connected = true;
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

it("saves an opt-out for the selected school only after confirmation, even when sending is off", async () => {
  mocks.query.mockReturnValue(result);
  mocks.save.mockImplementation(async () => {
    mocks.query.mockReturnValue({ ...result, choices: [{ ...choice, enabled: false }] });
    return { revision: 1 };
  });
  render(<EmailChoices school={school} />);
  expect(screen.getByText(/off or paused/)).toBeVisible();
  const toggle = screen.getByRole("switch", { name: "Fee reminders" });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  const dialog = within(screen.getByRole("dialog", { name: "Turn off fee reminders?" }));
  fireEvent.click(dialog.getByRole("button", { name: "Keep emails on" }));
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  expect(await screen.findByText("Email preference saved.")).toBeVisible();
  expect(mocks.save).toHaveBeenCalledWith({ schoolId: school.schoolId, ...choice, enabled: false, idempotencyKey: expect.any(String) });
  expect(toggle).not.toBeChecked();
});

it("shows loading and offline states and retries an unconfirmed save with the same request", async () => {
  const { rerender } = render(<EmailChoices school={school} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading your choices");
  mocks.query.mockReturnValue({ ...result, choices: [{ ...choice, enabled: false }] });
  mocks.connected = false;
  rerender(<EmailChoices school={school} />);
  const toggle = screen.getByRole("switch", { name: "Fee reminders" });
  expect(toggle).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("You’re offline");
  mocks.connected = true;
  rerender(<EmailChoices school={school} />);

  mocks.save.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ revision: 1 });
  fireEvent.click(toggle);
  const retry = await screen.findByRole("button", { name: "Retry save" });
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent("Couldn’t confirm the save");
  fireEvent.click(retry);
  expect(await screen.findByText("Email preference saved.")).toBeVisible();
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.save.mock.calls[0][0]).toEqual(mocks.save.mock.calls[1][0]);
});
