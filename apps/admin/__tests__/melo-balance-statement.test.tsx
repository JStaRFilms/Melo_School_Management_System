import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { MeloBalanceStatement } from "../app/billing/subscription/MeloBalanceStatement";
import { BillingOverview } from "../app/billing/components/BillingOverview";

const mocks = vi.hoisted(() => ({ start: vi.fn(), verify: vi.fn(), statement: vi.fn(), toast: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: () => mocks.statement(),
  useAction: (ref: FunctionReference<"action">) => getFunctionName(ref).endsWith(":initializeSchoolMeloBalancePayment") ? mocks.start : mocks.verify,
}));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.toast } }));

const schoolId = "school" as Id<"schools">;
const checkoutViewer = "finance-admin" as Id<"users">;
const reference = `melo_${"a".repeat(32)}`;
const statement = {
  activeMode: "test", period: { billingPeriodKey: "term:2", periodLabel: "Second Term · 2026/27" },
  balanceComplete: true, netBalanceOwedKobo: 300000, expectedSaasKobo: 300000, autoCollectedSplitsKobo: 0,
  overcollectedCreditKobo: 0, directPaymentsPaidKobo: 0, routing: {}, recentPayments: [],
};
const verified = { reference, providerMode: "test", billingPeriodKey: "term:2", amountKobo: 300000 };
const view = (viewer: Id<"users"> | null = checkoutViewer) => <MeloBalanceStatement schoolId={schoolId} schoolName="Maple Campus" checkoutViewer={viewer} />;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  window.history.replaceState(null, "", "/billing/subscription");
  sessionStorage.clear();
  vi.resetAllMocks();
  mocks.statement.mockReturnValue(statement);
});

it("links from Billing Overview only when the viewer has statement access", () => {
  const props = { invoices: [], defaultCurrency: "NGN", canViewCollections: false, onViewPayments: vi.fn(), onViewInvoices: vi.fn() };
  const { rerender } = render(<BillingOverview {...props} canViewMeloBalance={false} />);
  expect(screen.queryByRole("link", { name: "View Melo balance" })).not.toBeInTheDocument();
  rerender(<BillingOverview {...props} canViewMeloBalance />);
  expect(screen.getByRole("link", { name: "View Melo balance" })).toHaveAttribute("href", "/billing/subscription");
});

it("distinguishes an unavailable balance from zero and leaves statement-only and transfer access read-only", () => {
  mocks.statement.mockReturnValue({ ...statement, balanceComplete: false, netBalanceOwedKobo: 0 });
  const { rerender } = render(view(null));
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Unavailable");
  expect(screen.queryByText("Settled")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Bank transfer instructions" }));
  const transfer = within(screen.getByRole("dialog", { name: "Bank transfer to Melo" }));
  expect(transfer.getByText(/Do not send real money/)).toBeInTheDocument();
  expect(transfer.getByText(/Receipt status is not tracked here/)).toBeInTheDocument();
  mocks.statement.mockReturnValue(statement);
  rerender(view(null));
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
  expect(mocks.start).not.toHaveBeenCalled();
});

it("sends only the exact reviewed scope and blocks a new checkout after an uncertain initialization and reload", async () => {
  mocks.start.mockRejectedValue(new Error("Disconnected"));
  const { unmount } = render(view());
  fireEvent.click(screen.getByRole("button", { name: /Pay Melo balance/ }));
  const review = within(screen.getByRole("dialog", { name: "Pay Melo balance" }));
  expect(review.getByText(/Test checkout only/)).toBeInTheDocument();
  fireEvent.click(review.getByRole("button", { name: "Continue to Test checkout" }));
  await screen.findByRole("alert");
  expect(mocks.start.mock.calls).toEqual([[{ schoolId, returnOrigin: window.location.origin,
    reviewedBalance: { billingPeriodKey: "term:2", providerMode: "test", amountKobo: 300000 } }]]);
  unmount();
  render(view());
  expect(screen.getByText(/Contact Melo Support before trying another payment/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
});

it("checks the same returned reference until verification, then waits for the statement and toasts once", async () => {
  window.history.replaceState(null, "", `/billing/subscription?reference=${reference}`);
  mocks.verify.mockResolvedValueOnce({ ...verified, status: "pending" }).mockResolvedValueOnce({ ...verified, status: "pending" })
    .mockResolvedValue({ ...verified, status: "paid" });
  const first = render(view());
  await screen.findByText(/hasn’t confirmed this payment/);
  expect(screen.getByRole("region", { name: "Last confirmed balance" })).toHaveTextContent(/3,000/);
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
  expect(mocks.toast).not.toHaveBeenCalled();
  first.unmount();
  window.history.replaceState(null, "", "/billing/subscription");
  const reopened = render(view());
  await screen.findByText(/hasn’t confirmed this payment/);
  fireEvent.click(screen.getByRole("button", { name: "Check this payment again" }));
  await screen.findByText(/statement balance is still refreshing/);
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Unavailable");
  expect(mocks.verify.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ schoolId, reference }]));
  expect(mocks.toast.mock.calls).toEqual([["Test payment recorded"]]);
  mocks.statement.mockReturnValue({ ...statement, netBalanceOwedKobo: 0, directPaymentsPaidKobo: 300000,
    recentPayments: [{ ...verified, status: "paid", provider: "paystack" }] });
  reopened.rerender(view());
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Settled");
  expect(screen.getByRole("region", { name: "Recent direct payments to Melo" })).toHaveTextContent(reference);
  reopened.unmount();
  window.history.replaceState(null, "", `/billing/subscription?reference=${reference}`);
  render(view());
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(4));
  await screen.findByText(/Check the statement for the current balance/);
  expect(mocks.toast).toHaveBeenCalledTimes(1);
  expect(mocks.start).not.toHaveBeenCalled();
});
