import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MaintenancePage from "../app/admin/operations/maintenance/page";
import PayrollPage from "../app/admin/operations/payroll/page";

const mocks = vi.hoisted(() => ({ list: vi.fn(), query: vi.fn(), prepare: vi.fn(), commit: vi.fn(), success: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", authSessionId: "session", branch: { schoolId: "school", name: "Maple Campus" },
  membership: { personId: "viewer" }, effectiveCapabilities: capabilities,
} }) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref).split(":")[1], args),
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => ({
    results: mocks.list(getFunctionName(ref).split(":")[1], args), status: "Exhausted", loadMore: vi.fn(),
  }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useConvex: () => ({ query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => mocks.prepare(getFunctionName(ref).split(":")[1], args) }),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) => mocks.commit(getFunctionName(ref).split(":")[1], args),
}));

let capabilities: string[];
const schoolId = "school";
const vendor = { _id: "vendor", schoolId, name: "Maple Works", service: "Generator service", version: 3, archived: false };
const order = { _id: "order", _creationTime: 1768000000000, schoolId, vendorId: "vendor", description: "Repair generator", version: 2, status: "open" };
const obligation = { _id: "obligation", schoolId, payeeName: "Ada Ibe", payeeKind: "staff", amountMinor: 125050,
  periodStartDay: "2026-01-01", periodEndDay: "2026-01-31", reason: "Agreed salary", version: 2, submittedByPersonId: "another" };
const group = { _id: "group", schoolId, name: "Monthly staff", cadence: "monthly", anchorDay: "2026-01-01", version: 5, paused: false };
const payee = { _id: "payee", payeeUserId: "user", name: "Ada Ibe", payeeKind: "staff", version: 2 };
const draft = { _id: "draft", schoolId, periodStartDay: "2026-01-15", periodEndDay: "2026-02-11", version: 3, crossMonth: true,
  lines: [{ payeeId: "payee", name: "Ada Ibe", reviewReasons: ["rate_changes_mid_period"], servicePeriods: [], amountMinor: null }],
  excludedPayeeIds: [], payeeCount: 1, reviewCount: 1, excludedCount: 0, discarded: false };

beforeEach(() => {
  vi.resetAllMocks();
  capabilities = ["ops.maintenance.manage", "finance.payroll.manage", "finance.payroll.approve"];
  mocks.list.mockReturnValue([]);
  mocks.commit.mockResolvedValue({});
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

function click(name: string | RegExp) {
  const dialog = screen.queryByRole("dialog");
  fireEvent.click((dialog ? within(dialog) : screen).getByRole("button", { name }));
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
const byName = (name: string, values: Record<string, unknown>) => values[name];

async function confirm(preview: string, commit: string, action: string, args: object) {
  mocks.commit.mockClear();
  mocks.success.mockClear();
  click("Review details");
  const button = await within(screen.getByRole("dialog")).findByRole("button", { name: action });
  expect(mocks.prepare).toHaveBeenLastCalledWith(preview, args);
  expect(mocks.commit).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledWith(commit, { ...args, idempotencyKey: expect.any(String) }));
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
}

it("adds and edits vendors, opens and closes an order, and displays its status history", async () => {
  mocks.list.mockImplementation((name: string) => byName(name, { listVendors: [vendor], listVendorWorkOrders: [order],
    listWorkOrderHistory: [{ ...order, _id: "event", status: "open", reason: "Original fault logged" }] }) ?? []);
  mocks.prepare.mockImplementation(async (name: string, args: object) => byName(name, {
    previewSaveVendor: { next: args }, previewOpenWorkOrder: args,
    previewChangeWorkOrderStatus: { current: order, nextStatus: "completed", reason: "Tested under load" },
  }));
  render(<MaintenancePage />);
  click("Add vendor");
  fill("Vendor name", "Pine Repairs"); fill("Service", "Electrical");
  await confirm("previewSaveVendor", "saveVendor", "Add vendor", { schoolId, expectedVersion: 0, name: "Pine Repairs", service: "Electrical", archived: false });
  click("View Maple Works"); click("Edit vendor");
  fill("Contact (optional)", "08000000000");
  await confirm("previewSaveVendor", "saveVendor", "Save vendor", { schoolId, vendorId: "vendor", expectedVersion: 3, name: "Maple Works", service: "Generator service", contact: "08000000000", archived: false });
  click("Open work order"); fill("Work needed", "Repair generator");
  await confirm("previewOpenWorkOrder", "openWorkOrder", "Open work order", { schoolId, vendorId: "vendor", description: "Repair generator" });
  click("View history for Repair generator");
  expect(screen.getByText(/Original fault logged/)).toBeVisible();
  expect(mocks.list).toHaveBeenCalledWith("listWorkOrderHistory", { schoolId, workOrderId: "order" });
  click("Close work order"); fill("Reason", "Tested under load");
  await confirm("previewChangeWorkOrderStatus", "changeWorkOrderStatus", "Close work order", { schoolId, workOrderId: "order", expectedVersion: 2, status: "completed", reason: "Tested under load" });
});

it("submits one obligation after review and makes the no-disbursement boundary explicit", async () => {
  mocks.query.mockReturnValue([{ ...payee, userId: "user", role: "teacher" }]);
  mocks.prepare.mockImplementation(async (_name: string, fields: object) => ({ fields: { ...fields, teacherAbsenceDays: ["2026-01-12"] }, conflicts: [] }));
  render(<PayrollPage />);
  expect(screen.getByText(/does not send bank payouts or disburse money/i)).toBeVisible();
  fill("Payroll month", "2026-01");
  click("Submit obligation"); fill("Find a staff member", "Ada"); click("Ada Ibe · Teacher");
  fill("Obligation amount (₦)", "1250.50"); fill("Reason", "Agreed salary");
  await confirm("previewSubmitObligation", "submitObligation", "Submit obligation", { schoolId, payeeUserId: "user", payeeKind: "staff", periodStartDay: "2026-01-01", periodEndDay: "2026-01-31", amountMinor: 125050, currency: "NGN", reason: "Agreed salary" });
});

it.each([
  ["approve", "Approve and book", "previewReviewObligation", "reviewObligation"],
  ["reject", "Reject obligation", "previewReviewObligation", "reviewObligation"],
  ["withdraw", "Withdraw obligation", "previewWithdrawObligation", "withdrawObligation"],
  ["reverse", "Reverse obligation", "previewReverseObligation", "reverseObligation"],
] as const)("previews before it can %s an obligation", async (kind, label, preview, mutation) => {
  const row = { ...obligation, submittedByPersonId: kind === "withdraw" ? "viewer" : "another",
    decision: kind === "reverse" ? { kind: "approve", reason: "Reviewed", expenseEntryId: "expense" } : undefined };
  mocks.list.mockReturnValue([row]);
  mocks.prepare.mockResolvedValue(kind === "withdraw" ? row : { obligation: row, expenseChangeMinor: kind === "reverse" ? -125050 : kind === "approve" ? 125050 : 0 });
  render(<PayrollPage />);
  click("View obligation for Ada Ibe");
  if (kind === "withdraw") {
    expect(screen.queryByRole("button", { name: "Approve and book" })).not.toBeInTheDocument();
    expect(screen.getByText(/A different reviewer/)).toBeVisible();
  }
  click(label);
  if (kind !== "withdraw") fill("Reason", "Checked against records");
  await confirm(preview, mutation, label, { schoolId, obligationId: "obligation", expectedVersion: 2,
    ...(kind !== "withdraw" ? { reason: "Checked against records" } : {}), ...(kind === "approve" || kind === "reject" ? { decision: kind } : {}) });
});

it("reviews schedule creation, pause and rate changes without changing earlier records", async () => {
  mocks.list.mockImplementation((name: string) => byName(name, { listSchedules: [group], listPayees: [payee] }) ?? []);
  mocks.query.mockReturnValue({ payee, history: { isDone: true, page: [{ _id: "rate", effectiveDay: "2026-01-01", reason: "Starting rate", change: { kind: "rate", amountMinor: 100000 } }] } });
  mocks.prepare.mockImplementation(async (name: string, args: object) => byName(name, {
    previewCreateSchedule: { schedule: args, firstPeriod: { periodStartDay: "2026-01-01", periodEndDay: "2026-01-31" } },
    previewSetSchedulePaused: { schedule: group, nextPaused: true }, previewRecordRateChange: { rateFields: args },
  }));
  render(<PayrollPage />);
  click("Schedules & drafts"); click("Create pay group");
  fill("Pay group name", "Monthly staff"); fill("First period start", "2026-01-01");
  await confirm("previewCreateSchedule", "createSchedule", "Create pay group", { schoolId, name: group.name, cadence: "monthly", anchorDay: group.anchorDay });
  click("View Monthly staff"); click("Pause pay group");
  await confirm("previewSetSchedulePaused", "setSchedulePaused", "Pause pay group", { schoolId, scheduleId: "group", expectedVersion: 5, paused: true });
  click("View pay history for Ada Ibe");
  expect(screen.getByText("Starting rate")).toBeVisible();
  click("Record pay change"); fill("Effective date", "2026-02-01"); fill("Agreed amount per period (₦)", "1250.50"); fill("Reason", "New agreement");
  await confirm("previewRecordRateChange", "recordRateChange", "Record pay change", { schoolId, scheduleId: "group", payeeUserId: "user", payeeKind: "staff", expectedVersion: 2, effectiveDay: "2026-02-01", reason: "New agreement", change: { kind: "rate", amountMinor: 125050 } });
});

it("keeps drafts spanning two months in review and passes the preview token through on save", async () => {
  mocks.list.mockImplementation((name: string) => byName(name, { listSchedules: [{ ...group, cadence: "every_28_days", anchorDay: "2026-01-15" }], listPayees: [payee], listDrafts: [draft] }) ?? []);
  mocks.query.mockReturnValue(draft);
  mocks.prepare.mockImplementation(async (name: string) => name === "previewCreateDraft" ? { fields: draft, reviewToken: "review-token" } : draft);
  render(<PayrollPage />);
  click("Schedules & drafts"); click("View Monthly staff"); click("Prepare draft");
  fill("Period start", "2026-01-15"); fireEvent.click(screen.getByRole("checkbox", { name: /Ada Ibe/ }));
  click("Review details");
  expect(await screen.findByText(/spans two months and stays in draft/)).toBeVisible();
  expect(screen.getByText(/Rate changes during the period/)).toBeVisible();
  expect(mocks.commit).not.toHaveBeenCalled();
  mocks.commit.mockRejectedValueOnce(new Error("Confirmation lost"));
  click("Save draft");
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t confirm the change");
  expect(mocks.success).not.toHaveBeenCalled();
  click("Save draft");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Draft saved"));
  expect(mocks.commit).toHaveBeenCalledWith("createDraft", { schoolId, scheduleId: "group", expectedVersion: 5,
    periodStartDay: "2026-01-15", payeeIds: ["payee"], reviewToken: "review-token", confirmed: true, idempotencyKey: expect.any(String) });
  expect(mocks.commit).toHaveBeenCalledTimes(2);
  expect(mocks.commit.mock.calls[0]).toEqual(mocks.commit.mock.calls[1]);
  click("View draft starting 2026-01-15");
  expect(mocks.query).toHaveBeenCalledWith("getDraft", { schoolId, draftId: "draft" });
  click("Discard draft");
  await confirm("previewDiscardDraft", "discardDraft", "Discard draft", { schoolId, draftId: "draft", expectedVersion: 3 });
});
