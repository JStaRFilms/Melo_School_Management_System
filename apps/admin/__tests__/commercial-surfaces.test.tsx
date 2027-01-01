import { cleanup, fireEvent, render as renderPage, screen, within } from "@testing-library/react";
import { DepartureGuardProvider } from "@school/shared/drafts";
const render = (page: React.ReactElement) => renderPage(page, { wrapper: DepartureGuardProvider });
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import Subscription from "../app/billing/subscription/page";
import Settlements from "../app/billing/settlements/page";
const mocks = vi.hoisted(() => ({
  allowed: true as boolean | undefined,
  loading: false,
  populated: false,
  withRecords: false,
  proprietor: false,
  truncated: false,
  request: vi.fn(),
  capabilities: ["finance.reports.view", "finance.settlements.view"] as string[],
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess:
      mocks.allowed === undefined
        ? undefined
        : {
            state: "ready",
            branch: { schoolId: "school", name: "Example School" },
            compatibility: { legacyDefaultSchoolId: "school", permissionManaged: true },
            effectiveCapabilities: mocks.allowed ? mocks.capabilities : [],
          },
  }),
}));
const start = Date.UTC(2026, 8, 11);
const end = Date.UTC(2027, 8, 11);
const rate = { currency: "NGN", cadence: "termly", proration: "daily", perStudentMinor: 100000, minimumMinor: 0, setupMinor: 0, discountBps: 125, bands: [{ fromStudents: 100, perStudentMinor: 87550 }] };
const published = { _id: "published", name: "Core Basic", version: 2, effectiveFrom: start, rate };

vi.mock("convex/react", () => ({
  useAction: () => vi.fn(),
  useMutation: () => mocks.request,
  useQuery: (
    reference: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference);
    if (name.endsWith("hasViewerCapability")) return mocks.allowed;
    if (mocks.loading) return undefined;
    if (name.endsWith("getCommercialWorkspace"))
      return {
        mandates: [],
        choices: mocks.proprietor ? [{ _id: "choice", requestedCadence: "termly", requestedStart: end }] : [],
        corrections: mocks.withRecords ? [{ invoiceId: "invoice", amountMinor: -500000 }, { invoiceId: "other", amountMinor: 500 }] : [],
        canRequestContract: mocks.proprietor,
        commercialGroupId: mocks.withRecords ? "group" : null,
        contracts: mocks.withRecords ? [
          { _id: "prior", code: "original_plan", effectiveFrom: Date.UTC(2025, 8, 11), effectiveTo: start, rate: { ...rate, perStudentMinor: 72500 }, setupHandling: "previously_paid", state: "legacy" },
          { _id: "current", rateVersionId: "published", effectiveFrom: start, effectiveTo: end, rate, setupHandling: "waived", state: "current", version: 2, overrideReason: "Agreed school rate" },
          { _id: "future", code: "free_trial", effectiveFrom: end, effectiveTo: Date.UTC(2028, 8, 11), rate: { ...rate, perStudentMinor: 0, discountBps: 0, bands: [] }, setupHandling: "waived", state: "future" },
        ] : [],
        rates: mocks.withRecords || mocks.proprietor ? [published] : [],
        invoices: mocks.withRecords ? [{ _id: "invoice", periodLabel: "Second Term · 2026/27", rate, studentCount: 100, excludedCount: 4, createdAt: start, prorationNumerator: 7, prorationDenominator: 7, proratedMinor: 10000000, discountMinor: 0, setupMinor: 0, totalMinor: 10000000 }] : [],
        legacy: { status: "active" },
        gates: {
          merchantConnection: "unverified",
          recurringMandate: "unavailable",
          reason: "Provider, finance and legal approval required.",
        },
        truncated: mocks.truncated,
      };
    if (name.endsWith("getGroupCommercialSummary"))
      return { currencies: {
        NGN: { originalMinor: 10000000, correctionsMinor: -500000, effectiveMinor: 9500000, invoiceCount: 1 },
        USD: { originalMinor: 10050, correctionsMinor: 150, effectiveMinor: 10200, invoiceCount: 1 },
      } };
    if (name.endsWith("getSettlementLedger"))
      return mocks.populated
        ? [
            {
              _id: "ledger",
              transactionRef: "synthetic-ref",
              routingMode: "mode_a_direct",
              status: "held_dispute",
              currency: "NGN",
              grossAmountKobo: 10000,
              paystackFeeKobo: 100,
              platformFeeKobo: 0,
              netPayoutKobo: 9900,
              clearingCycle: "NIBSS_T_PLUS_1",
              estimatedSettlementDate: 1,
              legs: [
                {
                  _id: "leg",
                  kind: "refund",
                  amountMinor: -1000,
                  evidenceReference: "refund-proof",
                },
              ],
            },
          ]
        : [];
    return undefined;
  },
}));
afterEach(() => {
  cleanup();
  mocks.allowed = true;
  mocks.loading = false;
  mocks.populated = false;
  mocks.withRecords = false;
  mocks.proprietor = false;
  mocks.truncated = false;
  mocks.request.mockReset();
  mocks.capabilities = ["finance.reports.view", "finance.settlements.view"];
});
it("shows loading/denied/empty legacy subscription and fail-closed purchase states", () => {
  mocks.allowed = undefined;
  render(<Subscription />);
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByRole("button", { name: /purchase/i })).not.toBeInTheDocument();
  cleanup();
  mocks.allowed = false;
  render(<Subscription />);
  expect(screen.getByRole("alert").textContent).toContain("denied");
  cleanup();
  mocks.allowed = true;
  render(<Subscription />);
  expect(screen.getByText(/No subscription plan terms/)).toBeVisible();
  expect(screen.getByText(/The price wasn’t saved/)).toBeInTheDocument();
  expect(screen.getByText(/No subscription invoices have been issued/)).toBeVisible();
  expect(screen.getByText("Not verified")).toBeVisible();
  expect(screen.getByText("Unavailable")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Request a subscription plan" })).not.toBeInTheDocument();
  expect(
    screen
      .getByRole("link", { name: "Collection settlements" })
      .getAttribute("href"),
  ).toBe("/billing/settlements");
  cleanup();
  mocks.capabilities = ["finance.reports.view"];
  render(<Subscription />);
  expect(
    screen.queryByRole("link", { name: "Collection settlements" }),
  ).toBeNull();
});
it("separates pinned plan terms, invoice amounts, and group totals by currency", () => {
  mocks.withRecords = true;
  render(<Subscription />);
  const current = within(screen.getByRole("region", { name: "Core Basic · Current plan" }));
  expect(current.getByText("11 Sept 2026")).toBeVisible();
  expect(current.getByText("10 Sept 2027")).toBeVisible();
  expect(current.getByText(/₦\s*1,000 per billed student/)).toBeVisible();
  expect(current.getByText("1.25%")).toBeInTheDocument();
  expect(current.getByText(/₦\s*875.5/)).toBeInTheDocument();
  expect(current.getByText(/Agreed school rate/)).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Original Plan · Previous plan" })).getByText(/₦\s*725/)).toBeVisible();
  expect(within(screen.getByRole("region", { name: "Free Trial · Upcoming plan" })).getByText(/₦\s*0 per billed student/)).toBeVisible();
  const invoice = within(screen.getByRole("region", { name: "Second Term · 2026/27" }));
  expect(invoice.getByText("Issued · Unpaid")).toBeVisible();
  expect(invoice.getByText("Original invoice").nextElementSibling).toHaveTextContent("₦100,000");
  expect(invoice.getByText("Recorded adjustments").nextElementSibling).toHaveTextContent("−₦5,000");
  expect(invoice.getByText("Amount after adjustments").nextElementSibling).toHaveTextContent("₦95,000");
  expect(screen.getByText(/don’t charge the school or issue a refund/)).toBeVisible();
  expect(screen.getByText(/separate from the balance owed to Melo/)).toBeVisible();
  const group = within(screen.getByRole("region", { name: "Group subscription totals" }));
  expect(within(group.getByRole("region", { name: "NGN" })).getByText(/₦\s*95,000/)).toBeVisible();
  expect(within(group.getByRole("region", { name: "USD" })).getByText("+US$1.5")).toBeVisible();
});

it("does not show incomplete adjusted amounts as totals", () => {
  mocks.withRecords = true;
  mocks.truncated = true;
  render(<Subscription />);
  const invoice = within(screen.getByRole("region", { name: "Second Term · 2026/27" }));
  expect(invoice.getByText("Adjustments shown")).toBeVisible();
  expect(invoice.getByText("Unavailable")).toBeVisible();
  expect(invoice.queryByText(/95,000/)).not.toBeInTheDocument();
  expect(screen.getByText(/Only the latest 100/)).toBeVisible();
  expect(screen.queryByRole("region", { name: "Group subscription totals" })).not.toBeInTheDocument();
});

it("validates proprietor requests and waits for confirmation from the server", async () => {
  mocks.proprietor = true;
  mocks.request.mockRejectedValueOnce(new Error("internal error")).mockResolvedValueOnce("choice");
  render(<Subscription />);
  const request = within(screen.getByRole("region", { name: "Request a subscription plan" }));
  const startDate = request.getByLabelText("Requested start date (UTC)");
  const nextDate = new Date(Date.now() + 172_800_000).toISOString().slice(0, 10);
  const reason = request.getByLabelText("Reason for this request");
  const cadence = request.getByLabelText("Billing frequency");
  const confirmation = request.getByLabelText("Type REQUEST to confirm");
  const button = request.getByRole("button", { name: "Submit plan request" });
  const form = button.closest("form");
  if (!form) throw new Error("Plan request form not found");
  const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
  change(request.getByLabelText("Published plan"), "published");
  change(cadence, "annually");
  fireEvent.submit(form);
  expect(request.getByRole("alert")).toHaveTextContent("matching billing frequency");
  change(cadence, "termly");
  change(startDate, "2020-01-01");
  fireEvent.submit(form);
  expect(request.getByRole("alert")).toHaveTextContent("future start date");
  change(startDate, nextDate);
  change(reason, "  short  ");
  fireEvent.submit(form);
  expect(request.getByRole("alert")).toHaveTextContent("between 8 and 240 characters");
  change(reason, " Plan for next term ");
  change(confirmation, "request");
  fireEvent.submit(form);
  expect(request.getByRole("alert")).toHaveTextContent("Type REQUEST");
  expect(mocks.request).not.toHaveBeenCalled();

  change(confirmation, "REQUEST");
  fireEvent.submit(form);
  expect(request.queryByRole("status")).not.toBeInTheDocument();
  expect(await request.findByText(/couldn’t confirm/)).toBeVisible();
  expect(reason).toHaveValue(" Plan for next term ");
  fireEvent.submit(form);
  expect(await request.findByRole("status")).toHaveTextContent("Request recorded. This does not change your current plan.");
  expect(mocks.request).toHaveBeenLastCalledWith({ schoolId: "school", rateVersionId: "published", requestedCadence: "termly", requestedStart: Date.parse(nextDate), reason: "Plan for next term", confirmation: "REQUEST" });
  expect(request.getByText(/A request is not an active contract/)).toBeVisible();
});

it("separates settlement legs, never presents historical next-day estimate as evidence", () => {
  render(<Settlements />);
  expect(screen.getByText(/No settlement records/)).toBeTruthy();
  cleanup();
  mocks.populated = true;
  render(<Settlements />);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  fireEvent.click(screen.getByRole("button", { name: /synthetic-ref/ }));
  expect(screen.getByText(/-₦\s*10(?:\.00)?.*refund-proof/)).toBeVisible();
  expect(
    screen.getByText(/Verified clearing evidence unavailable/),
  ).toBeTruthy();
  expect(screen.queryByText(/1970/)).toBeNull();
  expect(screen.getByText(/Recorded net payout/)).toBeTruthy();
  cleanup();
  mocks.allowed = false;
  render(<Settlements />);
  expect(screen.getByRole("alert").textContent).toContain("denied");
});
