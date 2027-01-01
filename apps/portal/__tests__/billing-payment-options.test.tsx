// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PortalBillingData, PortalBillingInvoice, PortalWorkspaceData } from "../lib/portal-types";
import { PortalWorkspaceContent } from "../app/(portal)/components/portal-workspace/PortalWorkspaceContent";

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  toggleAddOn: vi.fn(),
  useQuery: vi.fn(),
  preview: vi.fn(),
  params: new URLSearchParams("studentId=student"),
}));
vi.mock("convex/react", () => ({
  useAction: () => mocks.action,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref).endsWith(":togglePortalInvoiceOptionalItem") ? mocks.toggleAddOn : vi.fn(),
  useQuery: mocks.useQuery,
  useConvex: () => ({ query: mocks.preview }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true, connectionCount: 1 }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/billing",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => mocks.params,
}));
vi.mock("../app/(portal)/components/portal-workspace/OptionalContributions", () => ({
  OptionalContributions: () => null,
}));

const workspace: PortalWorkspaceData = {
  school: { id: "school", name: "Test School", logoUrl: null, theme: { primaryColor: "#173731", accentColor: "#D5EC7D" } },
  viewer: { userId: "parent", name: "Test Parent", role: "parent", schoolId: "school" },
  students: [], selectedStudentId: "student", selectedStudent: null,
  selectedSessionId: null, selectedTermId: null, activeSession: null, activeTerm: null,
  selectedResultState: "withheld", selectedReportMode: "graded", selectedReportNeedsReview: false,
  selectedNarrativeReport: null, selectedReportCard: null, history: [], notifications: [],
};
const invoice: PortalBillingInvoice = {
  invoiceId: "invoice", studentId: "student", invoiceNumber: "TEST-001", feePlanName: "First term fees",
  currency: "NGN", subtotal: 20_000, discountAmount: 0, waiverAmount: 0, totalAmount: 20_000, amountPaid: 0, balanceDue: 20_000, lineItems: [],
  status: "issued", dueDate: 1_760_000_000_000, issuedAt: 1_759_000_000_000, notes: null, canPayOnline: true,
  paymentInstructions: { bankName: "Test Bank", accountName: "Test School", accountNumber: "0001234567", currency: "NGN" },
};

function show(settings: Partial<PortalBillingData["settings"]> = {}, bill: Partial<PortalBillingInvoice> = {},
  additionalBills: PortalBillingInvoice[] = [], payments: PortalBillingData["payments"] = []) {
  const studentSummary = { outstandingBalance: 20_000, totalPaid: 0, totalInvoiced: 20_000, invoiceCount: 1 };
  const billing: PortalBillingData = {
    school: workspace.school, selectedStudentId: "student", studentSummary,
    householdSummary: { ...studentSummary, studentCount: 1 },
    settings: { allowOnlinePayments: true, preferredProvider: "paystack", defaultCurrency: "NGN",
      oldestFirstRequired: true, oldestFirstReviewAvailable: true, ...settings },
    invoices: [{ ...invoice, ...bill }, ...additionalBills], payments,
  };
  mocks.useQuery.mockImplementation((ref, args) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name.endsWith(":getWorkspaceData")) return workspace;
    if (name.endsWith(":getBillingData")) return billing;
    if (name.endsWith(":getInvoiceSplitPreview")) return {
      routingMode: "mode_a_direct", requestedAmountKobo: 2_000_000, quote: "direct", payoutReady: true,
      breakdown: { grossAmountKobo: 2_000_000 },
    };
  });
  return render(<PortalWorkspaceContent mode="billing" />);
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.preview.mockResolvedValue({
    canStart: true, amountMinor: 2_000_000, grossMinor: 2_030_000, feeMinor: 30_000, totalAfterMinor: 0,
    periodLabel: "First term", rows: [], confirmation: "reviewed",
  });
});
afterEach(cleanup);

it("shows Pay now before collapsed transfer details and reviews the total without starting checkout", async () => {
  show();
  expect(mocks.useQuery.mock.calls.some(([ref, args]) => getFunctionName(ref).endsWith(":getWorkspaceData") &&
    args.omitAcademicContent === true && args.studentId === "student")).toBe(true);
  const pay = screen.getByRole("button", { name: "Pay now" });
  const transfer = screen.getByText("Bank transfer details");
  const disclosure = transfer.closest("details")!;
  expect(pay.compareDocumentPosition(transfer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(disclosure).not.toHaveAttribute("open");
  fireEvent.click(transfer);
  expect(disclosure).toHaveAttribute("open");
  expect(within(disclosure).getByText("0001234567")).toBeVisible();
  expect(within(disclosure).getByText("TEST-001")).toBeVisible();

  fireEvent.click(pay);
  const review = screen.getByRole("dialog", { name: "Review how your payment will be applied" });
  expect(await within(review).findByText("Estimated checkout total")).toBeVisible();
  expect(within(review).getByRole("button", { name: "Confirm and continue to Paystack" })).toBeEnabled();
  expect(mocks.preview).toHaveBeenCalledWith(expect.anything(), { invoiceId: "invoice" });
  expect(mocks.action).not.toHaveBeenCalled();
  fireEvent.click(within(review).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(mocks.action).not.toHaveBeenCalled();
});

it("keeps transfer details visible and doesn't label a review-only action Pay now", async () => {
  mocks.preview.mockImplementation(async () => ({
    canStart: false, amountMinor: 2_000_000, grossMinor: 2_000_000, feeMinor: 0, totalAfterMinor: 0,
    periodLabel: "First term", rows: [],
  }));
  show({ oldestFirstRequired: false, allowOnlinePayments: false }, { canPayOnline: false });
  expect(screen.queryByRole("button", { name: "Pay now" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Bank transfer" })).toBeVisible();
  expect(screen.getByText("0001234567")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "View unpaid fees" }));
  expect(await screen.findByText("Online payment is unavailable for these fees.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Confirm and continue to Paystack" })).not.toBeInTheDocument();
  expect(mocks.action).not.toHaveBeenCalled();
});

it("keeps the quoted direct checkout ahead of transfer details when oldest-first checkout is off", () => {
  show({ oldestFirstRequired: false });
  const pay = screen.getByRole("button", { name: /pay .*20,000.* now/i });
  const transfer = screen.getByText("Bank transfer details");
  expect(pay).toBeEnabled();
  expect(pay.compareDocumentPosition(transfer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(transfer.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByRole("button", { name: "View unpaid fees" })).toBeVisible();
});

it("keeps the school contact fallback for transfer-only bills without account details", () => {
  show({ oldestFirstRequired: false, oldestFirstReviewAvailable: false }, { canPayOnline: false, paymentInstructions: null });
  expect(screen.getByText(/contact the school for payment instructions/i)).toBeVisible();
  expect(screen.queryByRole("button", { name: /pay now|view unpaid fees/i })).not.toBeInTheDocument();
});

it("shows discounts and waivers on the bill and excludes cancelled, draft and other-currency bills from the fee summary", () => {
  show({ oldestFirstReviewAvailable: false }, { subtotal: 24_000, discountAmount: 2_500, waiverAmount: 1_500 }, [
    { ...invoice, invoiceId: "cancelled", status: "cancelled", discountAmount: 1_000 },
    { ...invoice, invoiceId: "draft", status: "draft", discountAmount: 500 },
    { ...invoice, invoiceId: "foreign", currency: "USD", waiverAmount: 1_000 },
  ]);
  expect(screen.getByText(/₦4,000.00 in discounts and waivers applied/)).toBeVisible();
  expect(screen.getAllByText("Subtotal")[0].parentElement).toHaveTextContent("₦24,000.00");
  expect(screen.getAllByText("Discount")[0].parentElement).toHaveTextContent("−₦2,500.00");
  expect(screen.getAllByText("Waiver")[0].parentElement).toHaveTextContent("−₦1,500.00");
  expect(screen.queryByRole("heading", { name: "Payment history" })).not.toBeInTheDocument();
});

it("keeps the applied amount, fee breakdown, date and scoped receipt with the right payment", () => {
  const direct = {
    paymentId: "direct", invoiceId: "invoice", invoiceNumber: "TEST-001", reference: "direct",
    gatewayReference: null, provider: "manual", paymentMethod: "bank_transfer", amountApplied: 10_000, amountReceived: 10_000,
    status: "posted", reconciliationStatus: "matched", receivedAt: Date.UTC(2026, 11, 11, 12), notes: null,
  };
  show({}, {}, [], [{
    ...direct, paymentId: "split", reference: "split & ref", provider: "paystack", routingMode: "mode_b_split",
    amountApplied: 35_000, amountReceived: 35_500, portalServiceFeeKobo: 50_000, grossAmountKobo: 3_550_000,
    allocationSplit: [
      { invoiceId: "invoice", invoiceNumber: "TEST-001", amountMinor: 2_500_000 },
      { invoiceId: "another", invoiceNumber: "TEST-002", amountMinor: 1_000_000 },
    ],
  }, direct]);

  const history = within(screen.getByRole("region", { name: "Payment history" }));
  const [splitRow, directRow] = history.getAllByRole("listitem").map(row => within(row));
  expect(splitRow.getByText("2 bills")).toBeVisible();
  expect(splitRow.getByText("11 Dec 2026 · Paystack")).toBeVisible();
  expect(splitRow.getAllByText("₦35,000.00")[0].parentElement).toHaveTextContent("₦35,000.00 applied");
  expect(splitRow.getByText("Paid:").parentElement).toHaveTextContent("₦35,500.00");
  expect(splitRow.getByText("Portal service fee:").parentElement).toHaveTextContent("₦500.00");
  expect(splitRow.getByText("Applied to school fees:").parentElement).toHaveTextContent("₦35,000.00");
  expect(splitRow.getByRole("link", { name: "View itemized receipt" })).toHaveAttribute("href", "/payments/paystack/return?reference=split+%26+ref&studentId=student");
  expect(directRow.getByText("TEST-001")).toBeVisible();
  expect(directRow.getByText("11 Dec 2026 · Bank transfer")).toBeVisible();
  expect(directRow.getByText("₦10,000.00").parentElement).toHaveTextContent("₦10,000.00 applied");
  expect(directRow.queryByRole("link")).not.toBeInTheDocument();
  expect(directRow.queryByText("Portal service fee:")).not.toBeInTheDocument();
  expect(mocks.action).not.toHaveBeenCalled();
});

const tuition = { id: "tuition", label: "Tuition", amount: 20_000, category: "tuition", order: 0, isOptional: false, isSelected: true };
const cardigan = { id: "cardigan", label: "Cardigan", amount: 10_000, category: "other", order: 1, isOptional: true, isSelected: false };

it("shows add-ons separately and updates only from the saved bill", async () => {
  let finishSave: () => void = () => { throw new Error("Save not started"); };
  mocks.toggleAddOn.mockImplementation(() => new Promise<void>(resolve => { finishSave = resolve; }));
  const { rerender } = show({}, { lineItems: [tuition, cardigan] });
  const group = within(screen.getByRole("region", { name: "Optional add-ons" }));
  const checkbox = group.getByRole("checkbox", { name: /Cardigan — ₦10,000/ });
  expect(screen.getByText("Tuition")).toBeVisible();
  expect(group.queryByText("Tuition")).not.toBeInTheDocument();
  expect(group.getByText("Optional")).toBeVisible();
  fireEvent.click(checkbox);
  expect(mocks.toggleAddOn).toHaveBeenCalledWith({ invoiceId: "invoice", lineItemId: "cardigan", isSelected: true });
  expect(checkbox).not.toBeChecked();
  expect(checkbox).toBeDisabled();
  expect(group.getByRole("status")).toHaveTextContent("Saving add-ons");
  expect(screen.getByRole("button", { name: "Pay now" })).toBeDisabled();
  const getCurrent = mocks.useQuery.getMockImplementation();
  mocks.useQuery.mockImplementation((ref, args) => {
    const value = getCurrent?.(ref, args);
    if (!getFunctionName(ref).endsWith(":getBillingData")) return value;
    return { ...value, invoices: [{ ...value.invoices[0], subtotal: 30_000, totalAmount: 30_000, balanceDue: 30_000,
      lineItems: [tuition, { ...cardigan, isSelected: true }] }] };
  });
  await act(async () => { finishSave(); rerender(<PortalWorkspaceContent mode="billing" />); });
  expect(checkbox).toBeChecked();
  expect(group.getByText("Included")).toBeVisible();
  expect(screen.getByText("Balance due").parentElement).toHaveTextContent("₦30,000");
});

it("shows a failed add-on change without changing its selection and explains protected part-payments", async () => {
  mocks.toggleAddOn.mockRejectedValue({ data: "A payment may still be in progress." });
  show({}, { status: "partially_paid", amountPaid: 25_000, balanceDue: 5_000, totalAmount: 30_000,
    lineItems: [tuition, { ...cardigan, isSelected: true }, { ...cardigan, id: "bus", label: "Bus" }] });
  const cardiganInput = screen.getByRole("checkbox", { name: /Cardigan/ });
  expect(cardiganInput).toBeDisabled();
  expect(cardiganInput).toHaveAccessibleDescription(/less than the amount already paid/);
  const bus = screen.getByRole("checkbox", { name: /Bus/ });
  fireEvent.click(bus);
  expect(await screen.findByRole("alert")).toHaveTextContent("A payment may still be in progress.");
  expect(bus).not.toBeChecked();
});

it.each(["paid", "cancelled", "waived"] as const)("shows selected items only and no toggles on a %s bill", status => {
  show({}, { status, balanceDue: 0, lineItems: [tuition, cardigan, { ...cardigan, id: "bus", label: "Bus", isSelected: true }] });
  const group = within(screen.getByRole("region", { name: "Optional add-ons" }));
  expect(group.getByText(/Bus — ₦10,000/)).toBeVisible();
  expect(group.queryByText(/Cardigan/)).not.toBeInTheDocument();
  expect(group.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("shows no payment action or transfer details on a settled bill", () => {
  show({}, { status: "paid", amountPaid: 20_000, balanceDue: 0 });
  expect(screen.queryByRole("button", { name: /pay now|view unpaid fees/i })).not.toBeInTheDocument();
  expect(screen.queryByText(/bank transfer|0001234567/i)).not.toBeInTheDocument();
});
