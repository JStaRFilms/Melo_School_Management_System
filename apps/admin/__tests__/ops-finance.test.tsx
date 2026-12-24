import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MonthlyOperatingCostsPage from "../app/admin/operations/monthly-costs/page";
import ProcurementReviewPage from "../app/admin/operations/procurement-review/page";
import OpsPage from "../app/ops/page";
import { useAdminLandingRoute } from "../lib/useAdminLandingRoute";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), preview: vi.fn(), commit: vi.fn(), list: vi.fn(), success: vi.fn(),
}));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  isAuthenticated: true, isLoading: false, authSessionId: "session", workspaceAccess: access, signOut: vi.fn(),
}) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref), args),
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => mocks.list(getFunctionName(ref), args),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useConvex: () => ({ query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => mocks.preview(getFunctionName(ref), args) }),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) => mocks.commit(getFunctionName(ref), args),
}));

const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", authSessionId: "session",
  branch: { schoolId: "school", name: "Maple Campus", slug: "maple", status: "active" },
  membership: { membershipId: "membership", personId: "viewer", displayTitle: null, isProprietor: false },
  displayTitle: null, effectiveCapabilities: ["finance.reports.view", "finance.operating_expenses.manage"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyRole: "staff", legacyIsSchoolAdmin: false,
    adminParity: "review_required", legacyDefaultSchoolId: "school", legacyUserId: "user" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};
let access = ready;
const summary = { totalMinor: 120000, activeStudentCount: 3, costPerStudentMinor: 40000, includesPayroll: false,
  totalsMinor: { staff: 60000, facilities: 40000, other: 20000 } };
const expense = { _id: "expense", monthKey: "2026-01", description: "Generator service", supplier: "Maple Works",
  amountMinor: 40000, category: "facilities", status: "recorded", recordedAt: 1768000000000, voidEntryId: null };
const purchase = { _id: "purchase", itemName: "Paper rolls", supplier: "Maple Works", category: "Office supplies",
  quantity: 3, unitPriceMinor: 12345, totalMinor: 37035, approvalStatus: "pending", loggedByPersonId: "other",
  loggedAt: 1768000000000, notes: "MW-14" };
const branding = { schoolId: "school", status: "active", name: "Juniper Steps", features: { opsFinance: true } };

beforeEach(() => {
  vi.resetAllMocks();
  access = ready;
  mocks.query.mockImplementation((name: string) => name.endsWith(":getUnitEconomicsSummary") ? summary : branding);
  mocks.list.mockImplementation((name: string) => ({ status: "Exhausted", results: name.endsWith(":listOperatingExpenseEntries") ? [expense] : [purchase] }));
  mocks.commit.mockResolvedValue({});
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("shows server totals and payroll exclusion, then queries the selected month", () => {
  render(<MonthlyOperatingCostsPage />);
  expect(screen.getByText("Payroll excluded")).toBeVisible();
  const cost = screen.getByText("Cost per student / month").parentElement!;
  expect(within(cost).getByText("₦400.00")).toBeVisible();
  expect(within(cost).getByText("₦1,200.00 ÷ 3 active students")).toBeVisible();
  const breakdown = within(screen.getByRole("region", { name: "Cost breakdown" }));
  expect(breakdown.getByText("Staff")).toBeVisible();
  expect(breakdown.getByText("₦600.00")).toBeVisible();
  expect(breakdown.getByText("Facilities")).toBeVisible();
  expect(breakdown.getByText("Other")).toBeVisible();
  fill("Month", "2026-01");
  expect(mocks.query).toHaveBeenLastCalledWith("functions/opsFinance:getUnitEconomicsSummary", { schoolId: "school", monthKey: "2026-01" });
});

it("does not present a per-student cost when no expenses were recorded", () => {
  mocks.query.mockReturnValue({ ...summary, totalMinor: 0, costPerStudentMinor: 0 });
  mocks.list.mockReturnValue({ status: "Exhausted", results: [] });
  render(<MonthlyOperatingCostsPage />);
  expect(screen.getByText("No expenses recorded")).toBeVisible();
  expect(screen.getByText("No expenses recorded for this month.")).toBeVisible();
});

it("previews an expense, records only on confirmation, and retries with the same key", async () => {
  mocks.preview.mockResolvedValue({ monthKey: "2026-01", category: "facilities", changeMinor: 12505 });
  mocks.commit.mockRejectedValueOnce(new Error("No response"));
  render(<MonthlyOperatingCostsPage />);
  fill("Month", "2026-01");
  click("Add expense");
  fill("Description", "Plumbing repair");
  fill("Amount (₦)", "125.05");
  click("Review expense");
  const args = { schoolId: "school", monthKey: "2026-01", category: "facilities", description: "Plumbing repair", amountMinor: 12505, currency: "NGN" };
  expect(mocks.preview).toHaveBeenCalledWith("functions/opsFinance:previewRecordOperatingExpense", args);
  const confirm = await screen.findByRole("button", { name: "Record expense" });
  expect(mocks.commit).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await screen.findByRole("alert");
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.commit).toHaveBeenCalledWith("functions/opsFinance:recordOperatingExpense", { ...args, idempotencyKey: expect.any(String) });
  click("Record expense");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Expense recorded"));
  expect(mocks.commit.mock.calls[0]).toEqual(mocks.commit.mock.calls[1]);
});

it("previews the reason and reversing amount before voiding an expense", async () => {
  mocks.preview.mockResolvedValue({ changeMinor: -40000, voidEntryId: null });
  render(<MonthlyOperatingCostsPage />);
  click("Void Generator service");
  click("Review void");
  expect(mocks.preview).not.toHaveBeenCalled();
  fill("Reason for voiding", "Duplicate entry");
  click("Review void");
  const args = { schoolId: "school", entryId: "expense", reason: "Duplicate entry" };
  expect(mocks.preview).toHaveBeenCalledWith("functions/opsFinance:previewVoidOperatingExpense", args);
  const confirm = await screen.findByRole("button", { name: "Confirm void" });
  expect(screen.getByText("-₦400.00")).toBeVisible();
  expect(mocks.commit).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Expense voided"));
  expect(mocks.commit).toHaveBeenCalledWith("functions/opsFinance:voidOperatingExpense", { ...args, idempotencyKey: expect.any(String) });
});

it("lands Ops-only staff in the standalone workspace and requires a preview to submit a purchase", async () => {
  access = { ...ready, effectiveCapabilities: ["ops.inventory.manage"] };
  expect(renderHook(() => useAdminLandingRoute()).result.current.destination).toBe("/ops");
  expect(renderHook(() => useAdminLandingRoute("/admin/dashboard", "session")).result.current.destination).toBe("/ops");
  mocks.preview.mockResolvedValue({ totalMinor: 37035, approvalStatus: "pending" });
  render(<OpsPage />);
  expect(screen.getByRole("heading", { level: 1, name: "Purchase log" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Recent purchases" })).toBeVisible();
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  click("Log a purchase");
  fill("Supplier", "Maple Works");
  fill("Item", "Paper rolls");
  fill("Quantity", "3");
  fill("Unit price (₦)", "123.45");
  fill("Receipt note or reference (optional)", "MW-14");
  click("Review purchase");
  const args = { schoolId: "school", supplier: "Maple Works", itemName: "Paper rolls", category: "Office supplies", quantity: 3, unitPriceMinor: 12345, notes: "MW-14" };
  expect(mocks.preview).toHaveBeenCalledWith("functions/opsFinance:previewLogOpsProcurement", args);
  const confirm = await screen.findByRole("button", { name: "Submit for review" });
  expect(screen.getByText("Maple Works · 3 × ₦123.45")).toBeVisible();
  expect(screen.getByText(/It does not record an expense payment/)).toBeVisible();
  expect(mocks.commit).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Purchase submitted for review"));
  expect(mocks.commit).toHaveBeenCalledWith("functions/opsFinance:logOpsProcurement", { ...args, idempotencyKey: expect.any(String) });
});

it("does not fetch purchases with unmanaged legacy access", () => {
  access = { ...ready, effectiveCapabilities: ["ops.inventory.manage"], compatibility: { ...ready.compatibility, permissionManaged: false } };
  render(<OpsPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("You don’t have access");
  expect(mocks.list).not.toHaveBeenCalled();
});

it.each([["approved", "approval"], ["rejected", "rejection"]] as const)("previews a decision before marking a purchase %s", async (decision, action) => {
  access = { ...ready, effectiveCapabilities: ["finance.procurement.review"] };
  mocks.preview.mockResolvedValue({ decision, totalMinor: 37035, canReview: true, isOwnLog: false });
  render(<ProcurementReviewPage />);
  expect(mocks.list).toHaveBeenCalledWith("functions/opsFinance:listOpsProcurementLogs", { schoolId: "school", approvalStatus: "pending" });
  click("Review Paper rolls");
  fill("Decision", decision);
  fill("Reason", "Checked against receipt");
  click("Review decision");
  const args = { schoolId: "school", procurementLogId: "purchase", decision, reason: "Checked against receipt" };
  expect(mocks.preview).toHaveBeenCalledWith("functions/opsFinance:previewReviewOpsProcurement", args);
  const confirm = await screen.findByRole("button", { name: `Confirm ${action}` });
  expect(mocks.commit).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(`Purchase ${decision}`));
  expect(mocks.commit).toHaveBeenCalledWith("functions/opsFinance:reviewOpsProcurement", { ...args, idempotencyKey: expect.any(String) });
});

it("blocks own-purchase review in the queue and honors a server preview that denies review", async () => {
  access = { ...ready, effectiveCapabilities: ["finance.procurement.review"] };
  mocks.list.mockReturnValue({ status: "Exhausted", results: [purchase, { ...purchase, _id: "own", itemName: "Disinfectant", loggedByPersonId: "viewer" }] });
  mocks.preview.mockResolvedValue({ decision: "approved", totalMinor: 37035, canReview: false, isOwnLog: true });
  render(<ProcurementReviewPage />);
  expect(screen.getByText("You logged this. Another reviewer is needed.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review Disinfectant" })).not.toBeInTheDocument();
  click("Review Paper rolls");
  fill("Decision", "approved");
  fill("Reason", "Checked against receipt");
  click("Review decision");
  expect(await screen.findByRole("alert")).toHaveTextContent("You logged this purchase. Another reviewer is needed.");
  expect(screen.getByRole("button", { name: "Confirm approval" })).toBeDisabled();
  expect(mocks.commit).not.toHaveBeenCalled();
});
