import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import BillingPage from "../app/billing/page";
import type { BillingDashboardData } from "../app/billing/types";

const mocks = vi.hoisted(() => ({ managed: false, record: vi.fn(), link: vi.fn(), billingData: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "staff", role: "admin" } },
  workspaceAccess: { state: "ready", branch: { schoolId: "school" }, compatibility: { permissionManaged: mocks.managed }, effectiveCapabilities: ["finance.reports.view"] },
}) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => "online" }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({}) }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => vi.fn(async () => true) }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => mocks.record, useAction: () => mocks.link }));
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

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.managed = false;
  mocks.record.mockReset();
  mocks.link.mockReset();
  mocks.billingData.mockReturnValue({ data: {
    school: { id: "school", name: "School", slug: "school" },
    settings: { invoicePrefix: "INV", defaultCurrency: "NGN", defaultDueDays: 14, paymentProviderMode: "test", allowManualPayments: true, allowOnlinePayments: true },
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

it("uses the server's applied amount and balance after recording against the selected invoice", async () => {
  mocks.record.mockResolvedValue({ payment: { status: "successful", amountApplied: 25000, reference: "RCT-1" }, invoice: { balanceDue: 30000 } });
  render(<BillingPage />);
  const detail = openInvoice();
  fireEvent.click(detail.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  expect(form.getByLabelText("Invoice")).toHaveValue("invoice");
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.change(form.getByLabelText(/Receipt or transfer reference/), { target: { value: "RCT-1" } });
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recorded" }));
  expect(outcome.getByRole("status")).toHaveTextContent(/25,000.*applied to INV-1/);
  expect(outcome.getByRole("region", { name: "Updated invoice balance" })).toHaveTextContent(/Still due.*30,000/);
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "invoice", reference: "RCT-1", amountReceived: 25000 }));
  fireEvent.click(outcome.getByRole("button", { name: "Back to Payments" }));
  expect(screen.getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "page");
});

it("keeps the original reference when recording is not confirmed", async () => {
  mocks.record.mockRejectedValue(new Error("Disconnected"));
  render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const form = within(screen.getByRole("dialog", { name: "Record payment" }));
  fireEvent.change(form.getByLabelText("Invoice"), { target: { value: "invoice" } });
  fireEvent.change(form.getByLabelText("Amount received (NGN)"), { target: { value: "25000" } });
  fireEvent.change(form.getByLabelText(/Receipt or transfer reference/), { target: { value: "RCT-1" } });
  fireEvent.click(form.getByRole("button", { name: "Record payment" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment recording not confirmed" }));
  expect(outcome.getByRole("alert")).toHaveTextContent(/check payments for RCT-1/i);
  expect(outcome.getByLabelText(/Receipt or transfer reference/)).toHaveValue("RCT-1");
  expect(outcome.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
});

it("creates a link without recording a payment or changing the displayed invoice balance", async () => {
  mocks.link.mockResolvedValue({ authorizationUrl: "https://checkout.example.test/link" });
  render(<BillingPage />);
  fireEvent.click(openInvoice().getByRole("button", { name: "Create payment link" }));
  const form = within(screen.getByRole("dialog", { name: "Create payment link" }));
  expect(form.getByLabelText("Amount to request (NGN)")).toHaveValue(55000);
  fireEvent.change(form.getByLabelText("Payer email"), { target: { value: "parent@example.test" } });
  fireEvent.click(form.getByRole("button", { name: "Create payment link" }));
  const outcome = within(await screen.findByRole("dialog", { name: "Payment link ready" }));
  expect(outcome.getByRole("region", { name: "Checkout link" })).toHaveTextContent(/Invoice still due.*55,000/);
  expect(outcome.getByRole("link", { name: "Open checkout" })).toHaveAttribute("href", "https://checkout.example.test/link");
  expect(mocks.record).not.toHaveBeenCalled();
});

it("allows read-only Finance staff to inspect invoices without exposing legacy operations", () => {
  mocks.managed = true;
  render(<BillingPage />);
  expect(screen.queryByRole("region", { name: "Payment desk" })).not.toBeInTheDocument();
  const detail = openInvoice();
  expect(detail.getByRole("region", { name: "Outstanding balance" })).toHaveTextContent(/55,000/);
  expect(detail.queryByRole("region", { name: "Invoice actions" })).not.toBeInTheDocument();
});
