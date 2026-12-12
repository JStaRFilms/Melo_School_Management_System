import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { EmailChoices } from "../../portal/app/(portal)/settings/EmailChoices";

const mocks = vi.hoisted(() => ({ save: vi.fn(), query: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (_: unknown, args: { schoolId: string }) => mocks.query(args.schoolId),
  useMutation: () => mocks.save,
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
const first = { schoolId: "first" as Id<"schools">, name: "Juniper Steps" };
const second = { schoolId: "second" as Id<"schools">, name: "Cedar Grove" };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.resetAllMocks();
  mocks.query.mockImplementation((school: string) => ({ canSave: true, deliveryEnabled: false, choices: [
    { category: "new_bill", enabled: false, reviewedVersion: `${school}-new` },
    { category: "fee_reminder", enabled: school === first.schoolId, reviewedVersion: `${school}-reminder` },
  ] }));
});

it("confirms the school-specific consequence before turning mail off and restores focus on cancel or Escape", async () => {
  mocks.save.mockResolvedValue({ revision: 2 });
  render(<EmailChoices school={first} />);
  expect(screen.getByRole("switch", { name: "New bills" })).toHaveAttribute("aria-checked", "false");
  const reminder = screen.getByRole("switch", { name: "Outstanding-fee reminders" });
  fireEvent.click(reminder);
  let dialog = screen.getByRole("dialog", { name: "Turn off outstanding-fee reminders?" });
  expect(dialog).toHaveTextContent("You won’t get emails from Juniper Steps reminding you about unpaid school fees.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Keep emails on" }));
  expect(reminder).toHaveFocus();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(reminder);
  dialog = screen.getByRole("dialog");
  fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(reminder).toHaveFocus();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(reminder);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" }));
  expect(await screen.findByText("Outstanding-fee reminders: Off.")).toBeInTheDocument();
  expect(mocks.save).toHaveBeenCalledWith({ schoolId: first.schoolId, category: "fee_reminder", enabled: false,
    reviewedVersion: "first-reminder", idempotencyKey: expect.any(String) });
});

it("retries the same save after an unknown response and ignores its completion in another school", async () => {
  mocks.save.mockRejectedValueOnce(new Error("network"));
  let finish: (value: { revision: number }) => void = () => undefined;
  mocks.save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<EmailChoices key={first.schoolId} school={first} />);
  fireEvent.click(screen.getByRole("switch", { name: "New bills" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
  expect(mocks.save.mock.calls[0]).toEqual(mocks.save.mock.calls[1]);
  view.rerender(<EmailChoices key={second.schoolId} school={second} />);
  await act(async () => finish({ revision: 1 }));
  expect(screen.queryByText("New bills: On.")).not.toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "New bills" })).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByRole("button", { name: "Retry save" })).not.toBeInTheDocument();
});
