import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import BillingPage from "../app/billing/page";
import type { BillingDashboardData, PaystackProviderModeState } from "../app/billing/types";

const mocks = vi.hoisted(() => ({ managed: false, record: vi.fn(), link: vi.fn(), billingData: vi.fn(),
  capabilities: ["finance.reports.view"], params: "", preview: vi.fn(), request: vi.fn(), apply: vi.fn(), decide: vi.fn(), decisionPreview: vi.fn(),
  policy: vi.fn(), savePolicy: vi.fn(), successToast: vi.fn(), approvals: vi.fn(),
  query: vi.fn(), pages: vi.fn(), deposit: vi.fn(), allocate: vi.fn(), reverse: vi.fn(),
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "staff", role: "admin" } },
  workspaceAccess: { state: "ready", branch: { schoolId: "school" }, compatibility: { permissionManaged: mocks.managed }, effectiveCapabilities: mocks.capabilities },
}) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => "online" }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({}) }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => vi.fn(async () => true) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => ({ collectionsV2: true }) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.successToast } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.params) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    switch (getFunctionName(ref)) {
      case "functions/billingApprovals:previewReliefDecision": return mocks.decisionPreview(args);
      case "functions/billingApprovals:getInvoiceReductionPolicy": return args === "skip" ? undefined : mocks.policy(args);
      default: return mocks.query(getFunctionName(ref), args);
    }
  },
  useMutation: (ref: FunctionReference<"mutation">) => new Map([
    ["functions/billingApprovals:requestReliefApproval", mocks.request],
    ["functions/billingApprovals:applyInvoiceReductionDirectly", mocks.apply],
    ["functions/billingApprovals:saveInvoiceReductionPolicy", mocks.savePolicy],
    ["functions/billingApprovals:decideReliefApproval", mocks.decide],
    ["functions/billingCredits:recordSponsorCredit", mocks.deposit],
    ["functions/billingCredits:allocateSponsorCredit", mocks.allocate],
    ["functions/billingCredits:reverseLedgerEntry", mocks.reverse],
  ]).get(getFunctionName(ref)) ?? mocks.record,
  useAction: () => mocks.link,
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mocks.preview(getFunctionName(ref), args) }),
  usePaginatedQuery: (ref: FunctionReference<"query">, ...args: unknown[]) => getFunctionName(ref).startsWith("functions/billingCredits:")
    ? mocks.pages(getFunctionName(ref), ...args) : mocks.approvals(ref, ...args),
}));
vi.mock("../app/billing/hooks/useBillingData", () => ({ useBillingData: mocks.billingData }));

const invoice: BillingDashboardData["invoices"][number] = {
  invoice: {
    _id: "invoice", schoolId: "school", feePlanId: "plan", feePlanApplicationId: null, studentId: "student",
    classId: "class", sessionId: "session", termId: "term", invoiceNumber: "INV-1", feePlanNameSnapshot: "Tuition",
    currency: "NGN", lineItems: [{ id: "fee", label: "Tuition", amount: 150000, category: "tuition", order: 0 }], installmentSchedule: [],
    subtotal: 150000, waiverAmount: 0, discountAmount: 0, totalAmount: 150000, amountPaid: 95000, balanceDue: 55000,
    status: "partially_paid", dueDate: 1765454400000, issuedAt: 1764586800000, issuedBy: "staff", notes: null,
    lastPaymentId: "payment", lastPaymentAt: 1764831600000, revokedAt: null, revokedBy: null, revocationReason: null, createdAt: 1764586800000, updatedAt: 1764831600000,
  },
  studentName: "Ada Cole", className: "Primary 4", termName: "First Term", sessionName: "2026/27",
};

function gatewayMode(mode: "test" | "live"): PaystackProviderModeState {
  return { provider: "paystack", mode, isEnabled: false, status: "not_configured", publicKeyMasked: null,
    activeSecretMasked: null, pendingSecretMasked: null, publicKeyFingerprint: null, activeSecretFingerprint: null,
    pendingSecretFingerprint: null, lastValidatedAt: null, lastValidationMessage: null, hasActiveSecret: false,
    hasPendingSecret: false, readyForPayments: false, readyForWebhookVerification: false };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/billing");
  window.sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.managed = false;
  mocks.capabilities = ["finance.reports.view"];
  mocks.params = "";
  for (const mock of [mocks.preview, mocks.request, mocks.apply, mocks.decide, mocks.decisionPreview, mocks.policy, mocks.savePolicy, mocks.successToast, mocks.approvals]) mock.mockReset();
  for (const mock of [mocks.query, mocks.pages, mocks.deposit, mocks.allocate, mocks.reverse]) mock.mockReset();
  mocks.pages.mockReturnValue({ results: [], status: "Exhausted" });
  mocks.record.mockReset();
  mocks.link.mockReset();
  mocks.billingData.mockReturnValue({ data: {
    school: { id: "school", name: "School", slug: "school" },
    settings: { invoicePrefix: "INV", defaultCurrency: "NGN", defaultDueDays: 14, paymentProviderMode: "test", allowManualPayments: true, allowOnlinePayments: true },
    paymentGateway: { provider: "paystack", activeMode: "test", allowOnlinePayments: true, readyForPayments: true,
      modes: { test: gatewayMode("test"), live: gatewayMode("live") } },
    invoices: [invoice], feePlans: [], payments: [{
      payment: { _id: "payment", invoiceId: "invoice", reference: "PAY-1", provider: "paystack", paymentMethod: "online",
        amountReceived: 35000, amountApplied: 35000, unappliedAmount: 0, status: "successful", applicationStatus: "applied", receivedAt: 1764831600000 },
      invoiceNumber: "INV-1", studentName: "Ada Cole", className: "Primary 4", termName: "First Term", sessionName: "2026/27",
    }],
  }, classNameById: new Map() });
});

function openInvoice() {
  fireEvent.click(screen.getByRole("button", { name: /PAY-1/ }));
  const payment = within(screen.getByRole("dialog", { name: "Payment details" }));
  expect(payment.getByRole("region", { name: "Bank settlement" })).toHaveTextContent(/does not confirm/);
  expect(payment.queryByRole("link", { name: "View settlement records" })).not.toBeInTheDocument();
  fireEvent.click(payment.getByRole("button", { name: "View invoice" }));
  return within(screen.getByRole("dialog", { name: "Invoice details" }));
}

it("does not offer manual payment or a payment link for documented arrears", () => {
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, requiresOldestFirstPayment: true } }],
  } });
  render(<BillingPage />);
  const details = openInvoice();
  expect(details.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  expect(details.queryByRole("button", { name: "Create payment link" })).not.toBeInTheDocument();
  fireEvent.click(details.getByRole("button", { name: "Print / Save PDF" }));
  expect(screen.getByRole("button", { name: "Print / Save PDF" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Generate Link" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close document" }));
  const reopenedDetails = screen.queryByRole("dialog", { name: "Invoice details" });
  if (reopenedDetails) fireEvent.click(within(reopenedDetails).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Payments" }));
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const picker = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(picker.queryByRole("option", { name: /INV-1/ })).not.toBeInTheDocument();
  expect(picker.getByRole("button", { name: "Record payment" })).toBeDisabled();
});

it("uses the server's applied amount and balance after recording against the selected invoice", async () => {
  mocks.record.mockResolvedValue({ payment: { status: "successful", amountApplied: 25000, reference: "RCT-1" }, invoice: { balanceDue: 30000 } });
  render(<BillingPage />);
  const detail = openInvoice();
  fireEvent.click(detail.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByLabelText("Invoice")).toHaveValue("invoice");
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  const generate = form.getByRole("button", { name: "Generate reference" });
  expect(generate).toHaveAttribute("type", "button");
  expect(generate).toBeEnabled();
  fireEvent.click(generate);
  expect(form.getByLabelText<HTMLInputElement>("Melo reference").value).toMatch(/^REC-/);
  const useActual = form.getByRole("button", { name: "Use actual reference" });
  expect(useActual).toHaveAttribute("type", "button");
  fireEvent.click(useActual);
  const reference = form.getByLabelText("Receipt or transfer reference");
  expect(reference).toHaveFocus();
  expect(reference).toHaveValue("");
  fireEvent.change(reference, { target: { value: "RCT-1" } });
  expect(form.getByRole("button", { name: "Generate reference" })).toBeDisabled();
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recorded" }));
  expect(outcome.getByRole("status")).toHaveTextContent(/25,000.*applied to INV-1/);
  expect(outcome.getByRole("region", { name: "Updated invoice balance" })).toHaveTextContent(/Still due.*30,000/);
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "invoice", reference: "RCT-1", amountReceived: 25000 }));
  fireEvent.click(outcome.getByRole("button", { name: "Back to Payments" }));
  expect(screen.getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "page");
});

it("keeps the exact submitted bank transfer reference when the connection drops", async () => {
  mocks.record.mockRejectedValue(new Error("Disconnected"));
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  fireEvent.change(form.getByLabelText("Invoice"), { target: { value: "invoice" } });
  fireEvent.change(form.getByLabelText("Payment method"), { target: { value: "bank_transfer" } });
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.change(form.getByLabelText("Receipt or transfer reference"), { target: { value: "  Bank-Ref-42  " } });
  const generate = form.getByRole("button", { name: "Generate reference" });
  expect(generate).toBeDisabled();
  fireEvent.click(generate);
  expect(form.getByLabelText("Receipt or transfer reference")).toHaveValue("  Bank-Ref-42  ");
  expect(mocks.record).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recording not confirmed" }));
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ reference: "Bank-Ref-42", paymentMethod: "bank_transfer" }));
  expect(outcome.getByRole("alert")).toHaveTextContent(/check payments for Bank-Ref-42/i);
  expect(outcome.getByLabelText("Receipt or transfer reference")).toHaveValue("Bank-Ref-42");
  expect(outcome.queryByRole("button", { name: "Generate reference" })).not.toBeInTheDocument();
  expect(outcome.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
});

it("generates a draft only and locks the submitted Melo reference if recording is unconfirmed", async () => {
  mocks.record.mockResolvedValue({ payment: { status: "pending" } });
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  fireEvent.change(form.getByLabelText("Invoice"), { target: { value: "invoice" } });
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.click(form.getByRole("button", { name: "Generate reference" }));
  const field = form.getByLabelText<HTMLInputElement>("Melo reference");
  const reference = field.value;
  expect(reference).toMatch(/^REC-[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
  expect(field).toHaveAttribute("readonly");
  expect(field).toHaveAccessibleDescription(/not proof of payment/);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  expect(form.getByRole("button", { name: "Use actual reference" })).toBeDisabled();
  if (!field.form) throw new Error("Reference field must belong to the payment form");
  fireEvent.submit(field.form);
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recording not confirmed" }));
  expect(mocks.record).toHaveBeenCalledTimes(1);
  expect(mocks.record).toHaveBeenCalledWith({ invoiceId: "invoice", reference, amountReceived: 25000, paymentMethod: "cash", notes: undefined });
  expect(outcome.getByLabelText("Melo reference")).toHaveValue(reference);
  expect(outcome.getByRole("alert")).toHaveTextContent(`Check Payments for ${reference}`);
  expect(outcome.queryByRole("button", { name: /Generate reference|Use actual reference|Record payment/ })).not.toBeInTheDocument();
});

it("creates a link without recording a payment or changing the displayed invoice balance", async () => {
  mocks.link.mockResolvedValue({ authorizationUrl: "https://checkout.example.test/link" });
  mocks.query.mockImplementation((name: string) => name.endsWith(":getInvoiceSplitPreview") ? {
    quote: "reviewed", breakdown: { minimumPartialPaymentKobo: 328_500 },
  } : undefined);
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Create payment link" }));
  const form = within(screen.getByRole("dialog", { name: "Create payment link" }));
  expect(form.getByText(/minimum part payment:.*3,285/i)).toBeVisible();
  expect(form.getByLabelText("Amount to request (NGN)")).toHaveValue(55000);
  expect(form.queryByRole("button", { name: "Generate reference" })).not.toBeInTheDocument();
  expect(form.queryByLabelText(/reference/i)).not.toBeInTheDocument();
  fireEvent.change(form.getByLabelText("Payer email"), { target: { value: "parent@example.test" } });
  fireEvent.click(form.getByRole("button", { name: "Create payment link" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment link ready" }));
  expect(outcome.getByRole("region", { name: "Checkout link" })).toHaveTextContent(/Invoice still due.*55,000/);
  expect(outcome.getByRole("link", { name: "Open checkout" })).toHaveAttribute("href", "https://checkout.example.test/link");
  expect(mocks.link).toHaveBeenCalledWith({ schoolId: "school", invoiceId: "invoice", amount: 55000, email: "parent@example.test", description: "Payment for INV-1", callbackUrl: `${window.location.origin}/payments/paystack/return` });
  expect(mocks.record).not.toHaveBeenCalled();
});

it("allows read-only Finance staff to inspect invoices without exposing legacy operations", () => {
  mocks.managed = true;
  render(<BillingPage />);
  expect(screen.queryByRole("region", { name: "Payment desk" })).not.toBeInTheDocument();
  const detail = openInvoice();
  expect(detail.getByRole("region", { name: "Outstanding balance" })).toHaveTextContent(/55,000/);
  expect(detail.queryByRole("region", { name: "Invoice actions" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approvals" })).not.toBeInTheDocument();
  expect(mocks.approvals).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  expect(screen.queryByRole("button", { name: "Record sponsor payment" })).not.toBeInTheDocument();
  expect(screen.getByText("No sponsor deposits recorded.")).toBeInTheDocument();
});

const waiverRow = { invoiceId: "invoice", invoiceNumber: "INV-1", currency: "NGN", beforeMinor: 5_500_000,
  amountMinor: 100_099, afterMinor: 5_399_901, version: "reviewed-invoice-version", conflict: null,
};

it("requests a fixed waiver with the exact reviewed version and no payment", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request");
  const input = { invoiceId: "invoice", kind: "waiver", calculation: { mode: "fixed", amountMinor: 100_099 } };
  mocks.preview.mockResolvedValue({ row: waiverRow, snapshot: { input, reviewedVersion: waiverRow.version }, directPolicyVersion: null });
  mocks.approvals.mockReturnValue({ results: [{ id: "approval", kind: "waiver", method: "fixed", invoiceNumber: "INV-1",
    currency: "NGN", targetCount: 1, amountMinor: 100_099, reason: "Fee assistance", requestedAt: 1764831600000, status: "pending" }], status: "Exhausted" });
  mocks.request.mockRejectedValueOnce(new Error("Disconnected")).mockResolvedValueOnce("approval");
  render(<BillingPage />);
  expect(screen.queryByRole("button", { name: "Approvals" })).not.toBeInTheDocument();
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Waiver amount (NGN)"), { target: { value: "1000.99" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: " Fee assistance " } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const request = await dialog.findByRole("button", { name: "Request approval" });
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId: "school", input });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(dialog.getByRole("region", { name: "Waiver" })).toHaveTextContent(/Amount due after reduction.*53,999.01/);
  fireEvent.click(request);
  await dialog.findByRole("alert");
  fireEvent.click(dialog.getByRole("button", { name: "Request approval" }));
  await dialog.findByText(/reduction requested/i);
  const args = { schoolId: "school", relief: { kind: "invoice_reduction", input,
    reviewedVersion: waiverRow.version }, reason: "Fee assistance", idempotencyKey: expect.any(String) };
  expect(mocks.request.mock.calls).toEqual([[args], [mocks.request.mock.calls[0][0]]]);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.approvals).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Back to invoice" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Invoice details" })).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "My requests" }));
  expect(screen.getByText("Waiting for approval")).toBeInTheDocument();
  expect(getFunctionName(mocks.approvals.mock.calls[0][0])).toBe("functions/billingApprovals:listOwnReliefRequests");
});

it("uses the reviewed percentage and policy revision when direct apply is offered", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request", "finance.waivers.apply_direct");
  const input = { invoiceId: "invoice", kind: "discount", calculation: { mode: "percentage", rateBps: 1250,
    categories: ["tuition", "boarding", "transport", "exam", "activity", "other"] } };
  mocks.preview.mockResolvedValue({ row: waiverRow, snapshot: { input, reviewedVersion: waiverRow.version, baseMinor: 5_500_000, rateBps: 1250 }, directPolicyVersion: 4 });
  mocks.apply.mockResolvedValue("direct-entry");
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Reduction type"), { target: { value: "discount" } });
  fireEvent.change(dialog.getByLabelText("How to calculate"), { target: { value: "percentage" } });
  fireEvent.change(dialog.getByLabelText("Percentage (%)"), { target: { value: "12.50" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: "Fee assistance" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const apply = await dialog.findByRole("button", { name: "Apply reduction" });
  expect(dialog.getByText("12.5%")).toBeInTheDocument();
  expect(mocks.preview.mock.calls[0][1]).toEqual({ schoolId: "school", input });
  expect(mocks.apply).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await screen.findByRole("dialog", { name: "Invoice details" });
  expect(mocks.successToast).toHaveBeenCalledWith("Reduction applied");
  expect(mocks.apply).toHaveBeenCalledWith({ schoolId: "school", input, reviewedVersion: waiverRow.version,
    policyVersion: 4, idempotencyKey: expect.any(String), reason: "Fee assistance" });
  expect(mocks.request).not.toHaveBeenCalled();
});

it("reviews all server-selected family invoices without offering subset or direct apply", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.request");
  const input = { invoiceId: "invoice", kind: "discount", calculation: { mode: "sibling" } };
  mocks.preview.mockResolvedValue({ row: waiverRow, rows: [waiverRow, { ...waiverRow, invoiceNumber: "INV-2" }], candidates: [],
    snapshot: { input, reviewedVersion: waiverRow.version, baseMinor: 5_500_000, rateBps: 1250 }, siblingScope: "family",
    tierMinimum: 3, householdCount: 3, directPolicyVersion: null });
  mocks.request.mockResolvedValue("approval");
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce invoice" }));
  const dialog = within(screen.getByRole("dialog", { name: "Reduce invoice" }));
  fireEvent.change(dialog.getByLabelText("Reduction type"), { target: { value: "sibling" } });
  fireEvent.change(dialog.getByLabelText("Reason for reduction"), { target: { value: "Apply the school rule" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review reduction" }));
  const request = await dialog.findByRole("button", { name: "Request approval" });
  expect(dialog.getByRole("region", { name: "Sibling discount" })).toHaveTextContent(/INV-1.*INV-2/);
  expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(dialog.queryByRole("button", { name: "Apply reduction" })).not.toBeInTheDocument();
  fireEvent.click(request);
  await dialog.findByText(/Reduction requested/);
  expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ relief: { kind: "invoice_reduction", input, reviewedVersion: waiverRow.version } }));
});

it("opens only direct apply from the invoice even with gateway access, and confirms a positive cap with the shared toast", async () => {
  mocks.capabilities.push("finance.waivers.request", "finance.waivers.configure");
  mocks.policy.mockReturnValue({ revision: 0, directEnabled: false, canConfigure: true });
  mocks.preview.mockResolvedValue({});
  mocks.savePolicy.mockResolvedValue(1);
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce invoice" }));
  fireEvent.click(screen.getByRole("link", { name: "Set up direct apply" }));
  const settings = within(screen.getByRole("region", { name: "Direct apply for fee reductions" }));
  expect(settings.getByLabelText("Cap per reduction (NGN)")).toHaveValue("");
  expect(window.location.hash).toBe("#direct-apply");
  expect(screen.queryByText("Allow manual cash or bank-transfer receipts")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Sibling discount" })).not.toBeInTheDocument();
  fireEvent.change(settings.getByLabelText("Cap per reduction (NGN)"), { target: { value: "50" } });
  fireEvent.click(settings.getByLabelText("Enable direct apply"));
  fireEvent.click(settings.getByRole("button", { name: "Review settings" }));
  const save = await settings.findByRole("button", { name: "Save and enable" });
  expect(mocks.successToast).not.toHaveBeenCalled();
  fireEvent.click(save);
  await settings.findByText("Direct apply is on.");
  expect(mocks.savePolicy).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school", directCapMinor: 5000, directEnabled: true, expectedRevision: 0 }));
  expect(mocks.successToast).toHaveBeenCalledWith("Direct apply enabled");
});

it("opens an authorized direct-apply deep link and preserves ordinary Billing settings", () => {
  window.history.replaceState(null, "", "/billing#direct-apply");
  mocks.capabilities.push("finance.waivers.configure");
  mocks.policy.mockReturnValue({ revision: 0, directEnabled: false, canConfigure: true });
  render(<BillingPage />);
  expect(screen.getByRole("region", { name: "Direct apply for fee reductions" })).toBeInTheDocument();
  expect(screen.queryByText("Paystack merchant settings")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to Billing" }));
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("region", { name: "Direct apply for fee reductions" })).toBeInTheDocument();
  expect(screen.getByText("Paystack merchant settings")).toBeInTheDocument();
});

it("does not offer or render direct apply settings without configure permission", () => {
  mocks.capabilities.push("finance.waivers.request");
  const { unmount } = render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Reduce invoice" }));
  expect(screen.queryByRole("link", { name: "Set up direct apply" })).not.toBeInTheDocument();
  unmount();
  window.history.replaceState(null, "", "/billing#direct-apply");
  render(<BillingPage />);
  expect(screen.getByRole("status")).toHaveTextContent("You don’t have access to direct apply settings.");
  expect(screen.queryByRole("region", { name: "Direct apply for fee reductions" })).not.toBeInTheDocument();
  expect(screen.queryByText("Paystack merchant settings")).not.toBeInTheDocument();
});

it("opens an authorized approver's Home link and prevents approval after the invoice changes", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.approve");
  mocks.params = "approvalRequestId=approval";
  mocks.approvals.mockReturnValue({ results: [], status: "Exhausted" });
  mocks.decisionPreview.mockReturnValue({ approval: { _id: "approval", kind: "waiver", reason: "Fee assistance" }, rows: [waiverRow], canDecide: true, canApprove: false });
  mocks.decide.mockResolvedValue({ kind: "rejected" });
  render(<BillingPage />);
  const dialog = within(await screen.findByRole("dialog", { name: "Review waiver" }));
  expect(mocks.decisionPreview).toHaveBeenCalledWith({ schoolId: "school", approvalRequestId: "approval" });
  expect(dialog.getByRole("button", { name: "Approve waiver" })).toBeDisabled();
  expect(dialog.getByRole("status")).toHaveTextContent(/invoice changed/i);
  fireEvent.click(dialog.getByRole("button", { name: "Reject request" }));
  await dialog.findByText("Rejected");
  expect(mocks.decide).toHaveBeenCalledWith({ schoolId: "school", approvalRequestId: "approval", decision: "rejected", idempotencyKey: expect.any(String) });
});

const sponsorCredit = { _id: "credit", entryId: "deposit-entry", remainingMinor: 4_000_000, reversed: false, receipt: {
  externalReference: "SPONSOR-BANK-1", sponsorPaymentMethod: "bank_transfer", reason: "Sponsor for tuition",
  amountMinor: 4_000_000, recordedAt: 1764831600000,
} };

it("recovers the exact sponsor allocation after a committed reply is lost and Billing remounts", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.payments.record_manual");
  mocks.deposit.mockResolvedValue("credit");
  const posted = new Map<string, string[]>();
  mocks.allocate.mockImplementation(async ({ idempotencyKey }: { idempotencyKey: string }) => {
    const existing = posted.get(idempotencyKey);
    if (existing) return existing;
    posted.set(idempotencyKey, ["allocation"]);
    throw new Error("Response lost after commit");
  });
  mocks.pages.mockImplementation((fn: string) => ({ status: "Exhausted", results: fn.endsWith(":listSponsorCredits") ? [sponsorCredit]
    : fn.endsWith(":listSponsorAllocations") && posted.size > 0
      ? [{ entryId: "allocation", invoiceId: "invoice", amountMinor: 2_500_000, receiptNumber: "SPONSOR-COMMITTED", reversed: false }] : [] }));
  mocks.query.mockImplementation((fn: string) => fn.endsWith(":getSponsorCredit") ? sponsorCredit : undefined);
  mocks.preview.mockImplementation(async (fn: string) => fn.endsWith(":previewSponsorCredit") ? { conflict: null } : {
    totalMinor: 2_500_000, remainingMinor: 4_000_000, conflict: null, version: "reviewed", rows: [
      { invoiceId: "invoice", amountMinor: 2_500_000, beforeMinor: 5_500_000, conflict: null },
    ],
  });
  const { unmount } = render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Record sponsor payment" }));
  const deposit = within(screen.getByRole("dialog", { name: "Record sponsor payment" }));
  fireEvent.change(deposit.getByLabelText("Amount received (NGN)"), { target: { value: "40000" } });
  fireEvent.change(deposit.getByLabelText("Original transfer reference"), { target: { value: "SPONSOR-BANK-1" } });
  fireEvent.change(deposit.getByLabelText("Sponsor and what the payment covers"), { target: { value: "Sponsor for tuition" } });
  fireEvent.click(deposit.getByRole("button", { name: "Review deposit" }));
  const postDeposit = await deposit.findByRole("button", { name: "Record deposit" });
  expect(mocks.deposit).not.toHaveBeenCalled();
  fireEvent.click(postDeposit);
  const credit = within(await screen.findByRole("dialog", { name: "Sponsor deposit" }));
  expect(mocks.allocate).not.toHaveBeenCalled();
  fireEvent.click(credit.getByRole("button", { name: "Allocate credit" }));
  fireEvent.change(credit.getByLabelText(/Allocation for INV-1/), { target: { value: "25000" } });
  fireEvent.change(credit.getByLabelText("Reason for allocation"), { target: { value: "Tuition" } });
  fireEvent.click(credit.getByRole("button", { name: "Review allocation" }));
  const post = await credit.findByRole("button", { name: "Post allocation" });
  expect(credit.getByRole("region", { name: "Review allocation" })).toHaveTextContent(/Credit left after posting.*15,000/);
  fireEvent.click(post);
  expect(await credit.findByRole("alert")).toHaveTextContent(/retry this same allocation/);
  expect(credit.getByRole("region", { name: "Allocation history" })).toBeVisible();
  expect(credit.getByRole("button", { name: "Edit allocation" })).toBeDisabled();
  expect(credit.getByRole("button", { name: "Back to deposit" })).toBeDisabled();
  expect(window.sessionStorage.getItem('melo.billing.sponsor-allocation.v1:["staff","school","credit"]')).not.toBeNull();
  unmount();
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "View deposit" }));
  const recovered = within(await screen.findByRole("dialog", { name: "Sponsor deposit" }));
  expect(recovered.getByRole("region", { name: "Allocation to check" })).toHaveTextContent("Tuition");
  expect(recovered.getByText(/SPONSOR-COMMITTED/)).toBeInTheDocument();
  expect(recovered.queryByRole("button", { name: "Allocate credit" })).not.toBeInTheDocument();
  fireEvent.click(recovered.getByRole("button", { name: "Retry same allocation" }));
  await recovered.findByText(/Allocation posted/);
  expect(window.sessionStorage.getItem('melo.billing.sponsor-allocation.v1:["staff","school","credit"]')).toBeNull();
  expect(posted.size).toBe(1);
  expect(mocks.deposit).toHaveBeenCalledTimes(1);
  expect(mocks.allocate.mock.calls).toEqual([[expect.objectContaining({ sponsorCreditId: "credit", reviewedVersion: "reviewed" })], mocks.allocate.mock.calls[0]]);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.link).not.toHaveBeenCalled();
});

it("reviews a sponsor correction and bars deposit reversal until allocations are reversed", async () => {
  mocks.managed = true;
  mocks.capabilities.push("finance.waivers.approve");
  mocks.pages.mockImplementation((fn: string) => ({ status: "Exhausted", results: fn.endsWith(":listSponsorCredits")
    ? [sponsorCredit] : [{ entryId: "allocation-entry", invoiceId: "invoice", amountMinor: 2_500_000, receiptNumber: "SPONSOR-RECEIPT-1", reversed: false }] }));
  mocks.query.mockImplementation((fn: string, args: { entryId?: string }) => fn.endsWith(":getSponsorCredit") ? sponsorCredit
    : fn.endsWith(":previewLedgerReversal") ? { entry: { amountMinor: 4_000_000 }, invoiceBalanceChangeMinor: 2_500_000,
      alreadyReversed: false, blockedReason: args.entryId === "deposit-entry" ? "Reverse the allocations before reversing this deposit." : null } : undefined);
  mocks.reverse.mockResolvedValue("reversal-entry");
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Sponsor payments" }));
  fireEvent.click(screen.getByRole("button", { name: "View deposit" }));
  const detail = within(screen.getByRole("dialog", { name: "Sponsor deposit" }));
  fireEvent.click(detail.getByRole("button", { name: "Review deposit reversal" }));
  expect(detail.getByRole("alert")).toHaveTextContent("Reverse the allocations before reversing this deposit.");
  expect(detail.queryByRole("button", { name: "Confirm reversal" })).not.toBeInTheDocument();
  fireEvent.click(detail.getByRole("button", { name: "Back to deposit" }));
  expect(detail.getByText(/SPONSOR-RECEIPT-1/)).toBeInTheDocument();
  fireEvent.click(detail.getByRole("button", { name: "Review allocation reversal" }));
  fireEvent.change(detail.getByLabelText("Reason for reversal"), { target: { value: "Wrong invoice" } });
  fireEvent.click(detail.getByRole("button", { name: "Confirm reversal" }));
  await detail.findByText(/Allocation reversed/);
  expect(mocks.reverse).toHaveBeenCalledWith(expect.objectContaining({ entryId: "allocation-entry", reason: "Wrong invoice" }));
});


it.each([
  { routingMode: "mode_a_direct", mode: "test", routing: "School-direct", description: /school’s Paystack account|school's Paystack account/i },
  { routingMode: "mode_b_split", mode: "live", routing: "Melo-managed split", description: /splits eligible online payments/i },
])("shows honest Billing guide copy for $routingMode and $mode", ({ mode, routingMode, routing, description }) => {
  mocks.query.mockImplementation((name: string) => name.endsWith(":getBillingGuideContext") ? {
    routingMode, mode, onlinePaymentsEnabled: false, partialPaymentsAllowed: true, billingEmailEnabled: false, oldestFirstEnabled: false,
  } : undefined);
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Billing guide" }));
  const setup = within(screen.getByRole("region", { name: "Routing and Test or Live" }));
  expect(setup.getAllByText(routing)).toHaveLength(2);
  expect(setup.getByText(mode === "live" ? "Live" : "Test", { exact: true })).toBeVisible();
  expect(setup.getByText(description)).toBeVisible();
  expect(screen.getByText(/does not prove that the bank received a payout/)).toBeVisible();
  expect(screen.getByText(/billing emails are not available/i)).toBeVisible();
  expect(screen.queryByText(/ACCT_|sk_(test|live)_/)).toBeNull();
});


it("opens cancellation on the invoice's exact batch and confirms only the reviewed version", async () => {
  mocks.capabilities.push("finance.fee_plans.manage", "finance.invoices.issue");
  const baseline = mocks.billingData();
  mocks.billingData.mockReturnValue({ ...baseline, data: { ...baseline.data,
    invoices: [{ ...invoice, invoice: { ...invoice.invoice, feePlanApplicationId: "batch-1" } }],
  } });
  mocks.query.mockImplementation((name: string) => name.endsWith(":previewCancelFeePlanBatch") ? {
    schoolName: "School", planName: "Tuition", className: "Primary 4", termName: "First Term", issuedAt: 1764586800000,
    counts: { cancellable: 1, paid: 1, in_flight: 1, already_cancelled: 0, unchanged: 0 }, bills: [],
    noticeCount: 0, noticesAvailable: false, reviewedVersion: "reviewed-batch-version",
  } : undefined);
  mocks.record.mockResolvedValue({ cancelledCount: 1, noticeCount: 0 });
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Review batch cancellation" }));
  const panel = within(screen.getByRole("dialog", { name: "Cancel bills from this batch" }));
  expect(mocks.query).toHaveBeenCalledWith("functions/billing:previewCancelFeePlanBatch", { feePlanApplicationId: "batch-1", sendNotices: false });
  expect(panel.getByText("Payments still being checked")).toBeVisible();
  expect(panel.queryByRole("checkbox")).toBeNull();
  expect(panel.getByRole("button", { name: "Review cancellation" })).toBeDisabled();
  fireEvent.change(panel.getByLabelText("Reason for cancelling this batch"), { target: { value: "Wrong class" } });
  fireEvent.click(panel.getByRole("button", { name: "Review cancellation" }));
  expect(mocks.record).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole("button", { name: "Confirm cancellation" }));
  expect(await screen.findByText(/1 bill cancelled/)).toBeVisible();
  expect(mocks.record).toHaveBeenCalledWith({ feePlanApplicationId: "batch-1", sendNotices: false, reason: "Wrong class",
    reviewedVersion: "reviewed-batch-version", idempotencyKey: expect.any(String) });
});
