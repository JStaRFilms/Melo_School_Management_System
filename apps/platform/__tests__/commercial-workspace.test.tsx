import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import CommercialPage from "../app/commercial/page";
import { IssueInvoiceDialog } from "../app/commercial/CommercialRecordForms";
import { UsageCosts } from "../app/commercial/UsageCosts";
import { UsageWorkspace } from "../app/commercial/UsageWorkspace";

const mocks = vi.hoisted(() => ({ query: vi.fn(), paginated: vi.fn(), issue: vi.fn(), entitlementWrite: vi.fn(), toast: vi.fn(), loadSchools: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isPlatformAdmin: true }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared/toast", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/toast")>(), appToast: { success: mocks.toast } }));
vi.mock("convex/react", () => ({
  useQuery: (fn: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(fn).split(":")[1], args),
  usePaginatedQuery: (fn: FunctionReference<"query">, args: unknown) => mocks.paginated(getFunctionName(fn).split(":")[1], args),
  useMutation: (fn: FunctionReference<"mutation">) => {
    const name = getFunctionName(fn);
    if (name.endsWith(":issueSubscriptionInvoice")) return mocks.issue;
    if (name.includes("/usageEntitlements:")) return (args: unknown) => mocks.entitlementWrite(name.split(":")[1], args);
    return vi.fn();
  },
}));

const schoolId = "school-1" as Id<"schools">;
const contract = {
  _id: "contract-1" as Id<"commercialContracts">, _creationTime: 0, schoolId,
  rateVersionId: "price-1" as Id<"commercialRateVersions">, code: "core_basic", version: 2,
  rate: { currency: "NGN", perStudentMinor: 100_000, setupMinor: 0, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly", proration: "none" },
  state: "current", setupHandling: "previously_paid", setupReason: "Setup verified", effectiveFrom: 0, effectiveTo: Date.UTC(2030, 0), createdAt: 0,
} as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.paginated.mockImplementation((name: string) => name === "listLinkableSchools" ? { results: [{ schoolId, name: "Juniper Steps", slug: "juniper", status: "active" }], status: "CanLoadMore", loadMore: mocks.loadSchools } : { results: [], status: "Exhausted" });
});
afterEach(cleanup);

it("exposes the three workspaces before selecting a school and searches only loaded schools", () => {
  render(<CommercialPage />);
  expect(screen.getByRole("button", { name: "School balances" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Prices, contracts & invoices" }));
  expect(screen.getByRole("heading", { name: "Prices" })).toBeVisible();
  expect(screen.getByText(/select an active school for the audit record/i)).toBeVisible();
  const chooser = screen.getByRole("button", { name: "Choose school" });
  chooser.focus();
  fireEvent.click(chooser);
  const dialog = within(screen.getByRole("dialog"));
  const search = dialog.getByRole("searchbox", { name: "Search schools" });
  fireEvent.change(search, { target: { value: "no match" } });
  expect(dialog.getByText(/no matching schools in the loaded list/i)).toBeVisible();
  fireEvent.click(dialog.getByRole("button", { name: "Load more schools" }));
  expect(mocks.loadSchools).toHaveBeenCalledWith(25);
  fireEvent.change(search, { target: { value: "juniper" } });
  const result = dialog.getByRole("button", { name: "Select school", description: "Juniper Steps" });
  result.focus();
  fireEvent.click(result);
  expect(chooser).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Selected school" })).getByRole("heading", { name: "Juniper Steps" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Prices, contracts & invoices" })).toHaveAttribute("aria-pressed", "true");
});

it("waits for all portfolio pages, then shows separate Live and Test totals", () => {
  const defaultPaginated = mocks.paginated.getMockImplementation();
  const loadMore = vi.fn();
  const live = { mode: "live", schoolCount: 1, incompleteSchoolCount: 0, activeBillableStudents: 2, expectedSaasKobo: 200_000, collectedKobo: 50_000, netBalanceOwedKobo: 140_000, convenienceMarginKobo: 2_500 };
  const test = { ...live, mode: "test", activeBillableStudents: 0, expectedSaasKobo: 0, collectedKobo: 90_000, netBalanceOwedKobo: 0, convenienceMarginKobo: 4_000, incompleteSchoolCount: 1 };
  let portfolio = { results: [live, test], status: "CanLoadMore", loadMore };
  mocks.paginated.mockImplementation((name: string) => name === "getPlatformRevenueOverviewPage" ? portfolio : defaultPaginated?.(name));

  const view = render(<CommercialPage />);
  expect(screen.getByText("Loading revenue totals for active schools…")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Live revenue" })).not.toBeInTheDocument();
  expect(loadMore).toHaveBeenCalledWith(5);

  portfolio = { ...portfolio, results: [live, test, live], status: "Exhausted" };
  view.rerender(<CommercialPage />);
  const liveRegion = within(screen.getByRole("region", { name: "Live revenue" }));
  expect(liveRegion.getAllByRole("definition").map(item => item.textContent)).toEqual(["4", "₦4,000.00", "₦1,000.00", "₦2,800.00", "₦50.00"]);
  expect(liveRegion.queryByText(/partial totals/i)).not.toBeInTheDocument();
  const testRegion = within(screen.getByRole("region", { name: "Test revenue" }));
  expect(testRegion.getAllByRole("definition").map(item => item.textContent)).toEqual(["0", "₦0.00", "₦900.00", "₦0.00", "₦40.00"]);
  expect(testRegion.getByText(/partial totals/i)).toBeVisible();
});

it("moves focus from the disappearing recent-school row to the selected school", () => {
  mocks.query.mockImplementation((name: string) => name === "getPlatformReceivablesSummary" ? { rows: [
    { schoolId, schoolName: "Juniper Steps", periodLabel: "Term 1", activeMode: "live", routingMode: "mode_b_split", netBalanceOwedKobo: 0 },
  ] } : undefined);
  render(<CommercialPage />);
  const row = screen.getByRole("button", { name: "Open school balance", description: /Juniper Steps.*Term 1/ });
  row.focus();
  expect(row).toHaveFocus();
  fireEvent.click(row);
  expect(row).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Juniper Steps" })).toHaveFocus();

  const changeSchool = screen.getByRole("button", { name: "Change school" });
  changeSchool.focus();
  fireEvent.click(changeSchool);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  // The chooser's ordinary close does not run our selected-school focus change.
  expect(changeSchool).toHaveFocus();
});

it("issues only after reviewing the pinned contract, count, dates and total", async () => {
  mocks.issue.mockResolvedValue("invoice-1");
  const onClose = vi.fn();
  render(<IssueInvoiceDialog schoolId={schoolId} schoolName="Juniper Steps" contracts={[{ ...contract, rate: { ...contract.rate, bands: [] } }]} roster={{ studentCount: 3, excludedCount: 1 }} onClose={onClose} />);
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Current contract"), { target: { value: contract._id } });
  for (const [label, value] of [["Term or annual period label", "Term 1"], ["Start date (UTC)", "2026-09-01"], ["End date (UTC, end date excluded)", "2026-12-01"], ["Reviewed billable pupil count", "3"], ["Reviewed total in minor units, including setup if due", "300000"]]) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(dialog.getByRole("button", { name: "Review invoice" }));
  expect(mocks.issue).not.toHaveBeenCalled();
  expect(dialog.getByText("₦3,000.00 · NGN")).toBeVisible();
  expect(dialog.getByText(/does not collect money or match a payment credit/i)).toBeVisible();
  fireEvent.change(dialog.getByLabelText("Type CONFIRM"), { target: { value: "CONFIRM" } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Issue unpaid invoice" })));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(mocks.issue.mock.calls).toEqual([[{ schoolId, contractId: contract._id, periodLabel: "Term 1", periodStart: Date.UTC(2026, 8, 1), periodEnd: Date.UTC(2026, 11, 1), expectedStudentCount: 3, expectedTotalMinor: 300000, confirmation: "CONFIRM" }]]);
  expect(mocks.toast.mock.calls).toEqual([["Unpaid invoice issued"]]);
});

it("distinguishes no recorded costs from reported costs in the original currencies", () => {
  mocks.query.mockReturnValue({ rows: [], truncated: false });
  const view = render(<UsageCosts schoolId={schoolId} />);
  expect(screen.getByText(/spend is unknown, not zero/i)).toBeVisible();
  mocks.query.mockReturnValue({ rows: [{ _id: "evidence-1", currency: "USD", costMinor: 30, outcome: "failed", provider: "OpenRouter", model: "test-model", operationId: "demo", measuredAt: 0, inputTokens: 40 }], truncated: true });
  view.rerender(<UsageCosts schoolId={schoolId} />);
  expect(screen.getByText(/\$0.30 · USD/)).toBeVisible();
  expect(screen.getByText("Failed")).toBeVisible();
  fireEvent.click(screen.getByText(/view usage record/i));
  expect(screen.getByText(/input tokens: 40/i)).toHaveTextContent(/output tokens: unknown/i);
  expect(screen.getByText(/older cost records are not shown/i)).toBeVisible();
});

it("opens one allowance task at a time without writing and keeps an in-flight decision visible", async () => {
  const endAt = Date.UTC(2026, 11, 1);
  mocks.query.mockImplementation((name: string) => {
    if (name === "getPlatformEntitlementWorkspace") return {
      versions: [], cycles: [],
      closingCycle: { _id: "cycle-1", code: "starter", endAt, meters: [{ meterType: "storage_bytes", allocatedUnits: 1_048_576, consumedUnits: 10, reservedUnits: 1 }] },
      requests: [{ _id: "request-1", cycleId: "cycle-1", units: 120, meterType: "ocr_pages", requestedAt: endAt, reason: "Review 120 pages already received" }],
    };
    if (name === "getCommercialWorkspace") return { contracts: [] };
    if (name === "getUsageWorkspace") return { cycle: null };
  });
  let finish: (value: null) => void = () => {};
  mocks.entitlementWrite.mockReturnValue(new Promise<null>(resolve => { finish = resolve; }));
  render(<UsageWorkspace schoolId={schoolId} />);
  expect(screen.getByText(/1 pending allowance request/i)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Limits and cycles" }));
  const dialog = within(screen.getByRole("dialog", { name: "Limits and cycles" }));
  expect(within(dialog.getByRole("list")).getAllByRole("button").map(button => button.textContent)).toEqual([
    expect.stringContaining("Publish a limits version"),
    expect.stringContaining("Start a usage cycle"),
    expect.stringContaining("Close reviewed cycle"),
    expect.stringContaining("Record an approved top-up"),
    expect.stringContaining("Decide allowance exceptions"),
    expect.stringContaining("Create a group pool"),
  ]);
  fireEvent.click(dialog.getByRole("button", { name: "Create a group pool" }));
  expect(dialog.getByRole("spinbutton", { name: "Total units in selected allowance" })).toBeVisible();
  expect(within(dialog.getByRole("combobox", { name: "Allowance" })).getAllByRole("option").map(option => option.textContent)).toEqual(["AI tokens", "OCR pages", "Storage bytes"]);
  expect(dialog.getByRole("textbox", { name: "Type CONFIRM" })).toBeVisible();
  expect(dialog.queryByRole("textbox", { name: "Type CLOSE" })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Back to tasks" }));

  fireEvent.click(dialog.getByRole("button", { name: "Publish a limits version" }));
  expect(dialog.getByRole("spinbutton", { name: "Maximum file size (bytes)" })).toBeVisible();
  const publish = dialog.getByRole("button", { name: "Publish a limits version" });
  expect(publish).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Type CONFIRM" }), { target: { value: "CLOSE" } });
  expect(publish).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Type CONFIRM" }), { target: { value: "CONFIRM" } });
  expect(publish).toBeEnabled();
  fireEvent.click(dialog.getByRole("button", { name: "Back to tasks" }));

  const closeTask = dialog.getByRole("button", { name: "Close reviewed cycle" });
  fireEvent.click(closeTask);
  expect(dialog.getByRole("heading", { name: "Close reviewed cycle" })).toHaveFocus();
  expect(dialog.getByText(/1,048,576 allocated/)).toBeVisible();
  expect(dialog.getByRole("textbox", { name: "Type CLOSE" })).toBeVisible();
  expect(dialog.queryByRole("textbox", { name: "Type CONFIRM" })).not.toBeInTheDocument();
  fireEvent.change(dialog.getByRole("textbox", { name: "Type CLOSE" }), { target: { value: "CLOSE" } });
  expect(dialog.getByRole("button", { name: "Close reviewed cycle" })).toBeDisabled();
  fireEvent.click(dialog.getByRole("button", { name: "Back to tasks" }));
  expect(closeTask).toHaveFocus();
  fireEvent.click(dialog.getByRole("button", { name: "Decide allowance exceptions" }));
  expect(dialog.getByText(/Review 120 pages already received/)).toBeVisible();
  expect(mocks.entitlementWrite).not.toHaveBeenCalled();

  expect(dialog.getByRole("combobox", { name: "Decision" })).toHaveValue("");
  fireEvent.change(dialog.getByRole("combobox", { name: "Decision" }), { target: { value: "declined" } });
  fireEvent.change(dialog.getByRole("textbox", { name: "Decision reason" }), { target: { value: "Covered by the current allowance" } });
  fireEvent.change(dialog.getByRole("textbox", { name: "Type CONFIRM" }), { target: { value: "CONFIRM" } });
  fireEvent.click(dialog.getByRole("button", { name: "Decide request for 120 OCR pages" }));
  expect(mocks.entitlementWrite.mock.calls).toEqual([["decideUsageException", {
    schoolId, requestId: "request-1", outcome: "declined", reason: "Covered by the current allowance", confirmation: "CONFIRM",
  }]]);
  expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(dialog.getByRole("button", { name: "Back to tasks" })).toBeDisabled();
  expect(dialog.getByRole("button", { name: "Close" })).toBeDisabled();
  expect(mocks.toast).not.toHaveBeenCalled();
  await act(async () => finish(null));
  expect(dialog.getByRole("button", { name: "Back to tasks" })).toBeEnabled();
  expect(mocks.toast).toHaveBeenCalledWith("Exception decision recorded");
});

it("keeps cycle closing findable without offering a write when no cycle has ended", () => {
  mocks.query.mockImplementation((name: string) => {
    if (name === "getPlatformEntitlementWorkspace") return { versions: [], cycles: [], requests: [], closingCycle: null };
    if (name === "getCommercialWorkspace") return { contracts: [] };
    if (name === "getUsageWorkspace") return { cycle: null };
  });
  render(<UsageWorkspace schoolId={schoolId} />);
  fireEvent.click(screen.getByRole("button", { name: "Limits and cycles" }));
  const dialog = within(screen.getByRole("dialog", { name: "Limits and cycles" }));
  fireEvent.click(dialog.getByRole("button", { name: "Close reviewed cycle" }));
  expect(dialog.getByText("No ended cycle to close.", { selector: "p" })).toBeVisible();
  expect(dialog.queryByRole("textbox", { name: "Type CLOSE" })).not.toBeInTheDocument();
  expect(mocks.entitlementWrite).not.toHaveBeenCalled();
});
