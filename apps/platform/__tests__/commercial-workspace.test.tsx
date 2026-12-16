import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import CommercialPage from "../app/commercial/page";
import { IssueInvoiceDialog } from "../app/commercial/CommercialRecordForms";
import { UsageCosts } from "../app/commercial/UsageCosts";

const mocks = vi.hoisted(() => ({ query: vi.fn(), paginated: vi.fn(), issue: vi.fn(), toast: vi.fn(), loadSchools: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ isPlatformAdmin: true }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared/toast", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/toast")>(), appToast: { success: mocks.toast } }));
vi.mock("convex/react", () => ({
  useQuery: (fn: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(fn).split(":")[1], args),
  usePaginatedQuery: (fn: FunctionReference<"query">, args: unknown) => mocks.paginated(getFunctionName(fn).split(":")[1], args),
  useMutation: (fn: FunctionReference<"mutation">) => getFunctionName(fn).endsWith(":issueSubscriptionInvoice") ? mocks.issue : vi.fn(),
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
  const result = dialog.getByRole("button", { name: /Juniper Steps/ });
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
  const row = screen.getByRole("button", { name: /Juniper Steps.*Term 1/ });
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
