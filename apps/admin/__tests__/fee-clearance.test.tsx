import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FeeClearancePage from "../app/billing/clearance/page";

const mocks = vi.hoisted(() => ({ capabilities: ["finance.reports.view", "finance.fee_plans.manage"], query: vi.fn(), save: vi.fn(), read: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: "school" }, effectiveCapabilities: mocks.capabilities,
} }) }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.query }),
  useMutation: () => mocks.save,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.read(getFunctionName(ref).split(":").at(-1), args),
}));

const milestones = [{ effectiveOn: "2027-01-09", minimumPercent: 50 }];
beforeEach(() => {
  mocks.capabilities = ["finance.reports.view", "finance.fee_plans.manage"];
  mocks.query.mockReset();
  mocks.save.mockReset();
  mocks.read.mockReset().mockImplementation((name: string) => {
    if (name === "listCollectionTerms") return { terms: [{ termId: "term", termName: "First Term", sessionName: "2026/27", active: true }] };
    if (name === "getFeeClearancePolicy") return { enabled: false, milestones: [], version: 3 };
    if (name === "getTermClearanceOverview") return { current: null, next: null, nextAt: null, counts: { cleared: 7, hold: 0, exempt: 2 } };
  });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

it("shows counts to Finance viewers but does not offer policy editing or load data for Gate-only staff", () => {
  mocks.capabilities = ["finance.reports.view"];
  const view = render(<FeeClearancePage />);
  expect(screen.getByText("7")).toBeInTheDocument();
  expect(mocks.read).toHaveBeenCalledWith("listCollectionTerms", { schoolId: "school" });
  expect(mocks.read).toHaveBeenCalledWith("getFeeClearancePolicy", { schoolId: "school", termId: "term" });
  expect(mocks.read).toHaveBeenCalledWith("getTermClearanceOverview", { schoolId: "school", termId: "term", asOf: expect.any(Number) });
  expect(screen.getByText("No net fees")).toBeInTheDocument();
  expect(screen.getByText(/does not stop entry, attendance recording or exams/i)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit schedule" })).not.toBeInTheDocument();
  mocks.read.mockClear();
  mocks.capabilities = ["gate.scan"];
  view.rerender(<FeeClearancePage />);
  expect(screen.getByText(/don’t have access/i)).toBeInTheDocument();
  expect(mocks.read).not.toHaveBeenCalled();
});

it("marks current and next milestones without inventing counts for an unavailable roster", () => {
  const next = { effectiveOn: "2027-02-01", minimumPercent: 75 };
  mocks.read.mockImplementation((name: string) => {
    if (name === "listCollectionTerms") return { terms: [{ termId: "term", termName: "First Term", sessionName: "2026/27", active: true }] };
    if (name === "getFeeClearancePolicy") return { enabled: true, milestones: [...milestones, next], version: 3 };
    if (name === "getTermClearanceOverview") return { current: milestones[0], next, nextAt: null, counts: null };
  });
  render(<FeeClearancePage />);
  const schedule = within(screen.getByRole("region", { name: "Milestone schedule" }));
  expect(schedule.getByText("In effect")).toBeInTheDocument();
  expect(schedule.getByText("Next")).toBeInTheDocument();
  const today = within(screen.getByRole("region", { name: "Clearance today" }));
  expect(today.getByText("50%")).toBeInTheDocument();
  expect(today.getByText(/counts aren’t available/i)).toBeInTheDocument();
  expect(today.queryByText("0")).not.toBeInTheDocument();
});

it("requires a server preview and retries an unconfirmed save with the same request reference", async () => {
  mocks.query.mockResolvedValue({ enabled: true, milestones, version: 4, confirmation: "reviewed" });
  mocks.save.mockRejectedValueOnce(new Error("Disconnected")).mockResolvedValueOnce({ version: 4 });
  render(<FeeClearancePage />);
  fireEvent.click(screen.getByRole("button", { name: "Edit schedule" }));
  expect(screen.getByRole("heading", { name: "Edit schedule" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Clearance today" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Enable fee clearance"));
  fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
  fireEvent.change(screen.getByLabelText("Milestone 1 date"), { target: { value: milestones[0].effectiveOn } });
  fireEvent.change(screen.getByLabelText("Minimum paid 1 (%)"), { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Review fee clearance policy" }));
  expect(dialog.getByText("50% minimum paid")).toBeInTheDocument();
  expect(getFunctionName(mocks.query.mock.calls[0][0])).toBe("functions/feeClearance:previewSaveFeeClearancePolicy");
  const draft = { schoolId: "school", termId: "term", expectedVersion: 3, enabled: true, milestones };
  expect(mocks.query.mock.calls[0][1]).toEqual(draft);
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Save policy" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Couldn’t confirm the save");
  expect(screen.queryByText("Fee clearance policy saved.")).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Save policy" }));
  expect(await screen.findByText("Fee clearance policy saved.")).toBeInTheDocument();
  expect(mocks.save).toHaveBeenLastCalledWith({ ...draft, confirmation: "reviewed", idempotencyKey: expect.any(String) });
  expect(mocks.save.mock.calls[1]).toEqual(mocks.save.mock.calls[0]);
});
