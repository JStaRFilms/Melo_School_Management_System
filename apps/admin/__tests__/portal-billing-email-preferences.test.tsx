import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { EmailChoices } from "../../portal/app/(portal)/settings/EmailChoices";
import SettingsPage from "../../portal/app/(portal)/settings/page";

const mocks = vi.hoisted(() => ({ save: vi.fn(), query: vi.fn(), schools: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: { schoolId?: string; studentId?: string }) =>
    getFunctionName(ref).endsWith(":listOwnBillingEmailSchools") ? mocks.schools(args) : mocks.query(args.schoolId),
  useMutation: () => mocks.save,
  useConvexAuth: () => ({ isAuthenticated: true }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "guardian" }, session: { id: "session" } } }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("schoolId=second&studentId=preferred-second-student") }));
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
  expect(screen.getByRole("switch", { name: "Bill updates" })).toHaveAttribute("aria-checked", "false");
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
  expect(await screen.findByText("Email preference saved.")).toBeInTheDocument();
  expect(mocks.save).toHaveBeenCalledWith({ schoolId: first.schoolId, category: "fee_reminder", enabled: false,
    reviewedVersion: "first-reminder", idempotencyKey: expect.any(String) });
});

it("retries the same save after an unknown response and ignores its completion in another school", async () => {
  mocks.save.mockRejectedValueOnce(new Error("network"));
  let finish: (value: { revision: number }) => void = () => undefined;
  mocks.save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<EmailChoices key={first.schoolId} school={first} />);
  fireEvent.click(screen.getByRole("switch", { name: "Bill updates" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
  expect(mocks.save.mock.calls[0]).toEqual(mocks.save.mock.calls[1]);
  view.rerender(<EmailChoices key={second.schoolId} school={second} />);
  await act(async () => finish({ revision: 1 }));
  expect(screen.queryByText("Email preference saved.")).not.toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Bill updates" })).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByRole("button", { name: "Retry save" })).not.toBeInTheDocument();
});

it("acknowledges an old On receipt without contradicting a newer live Off choice", async () => {
  mocks.save.mockRejectedValueOnce(new Error("unknown save result")).mockResolvedValueOnce({ revision: 1 });
  const view = render(<EmailChoices school={first} />);
  fireEvent.click(screen.getByRole("switch", { name: "Bill updates" }));
  const retry = await screen.findByRole("button", { name: "Retry save" });
  mocks.query.mockReturnValue({ canSave: true, deliveryEnabled: false, choices: [
    { category: "new_bill", enabled: false, reviewedVersion: "newer-off" },
    { category: "fee_reminder", enabled: true, reviewedVersion: "first-reminder" },
  ] });
  view.rerender(<EmailChoices school={first} />);
  fireEvent.click(retry);
  expect(await screen.findByText("Email preference saved.")).toBeInTheDocument();
  expect(mocks.save.mock.calls[0]).toEqual(mocks.save.mock.calls[1]);
  expect(screen.queryByText("Bill updates: On.")).not.toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Bill updates" })).toHaveAttribute("aria-checked", "false");
});

it("links Billing to the authorized student for the entry and switched school, or shows plain text without one", () => {
  mocks.schools.mockReturnValue([
    { ...first, isDefaultBranch: true, billingStudentId: "first-student" },
    { ...second, isDefaultBranch: false, billingStudentId: "preferred-second-student" },
    { schoolId: "empty", name: "No linked students", isDefaultBranch: false, billingStudentId: null },
  ]);
  render(<main><SettingsPage /></main>);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(mocks.schools).toHaveBeenCalledWith({ studentId: "preferred-second-student" });
  const school = screen.getByRole("combobox", { name: "School" });
  expect(school).toHaveValue(second.schoolId);
  expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/billing?studentId=preferred-second-student");
  fireEvent.change(school, { target: { value: first.schoolId } });
  expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/billing?studentId=first-student");
  fireEvent.change(school, { target: { value: "empty" } });
  expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
  expect(screen.getByText(/Bills and receipts stay in Billing/)).toBeInTheDocument();
});
