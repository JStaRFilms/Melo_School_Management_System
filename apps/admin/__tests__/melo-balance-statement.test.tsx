import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { MeloBalanceStatement } from "../app/billing/subscription/MeloBalanceStatement";
import { BillingOverview } from "../app/billing/components/BillingOverview";

const mocks = vi.hoisted(() => ({ start: vi.fn(), verify: vi.fn(), statement: vi.fn(), toast: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: (_ref: unknown, args: unknown) => mocks.statement(args),
  useAction: (ref: FunctionReference<"action">) => getFunctionName(ref).endsWith(":initializeSchoolMeloBalancePayment") ? mocks.start : mocks.verify,
}));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.toast } }));

const schoolId = "school" as Id<"schools">;
const checkoutViewer = "finance-admin" as Id<"users">;
const reference = `melo_${"a".repeat(32)}`;
const noRecentPayments: { reference: string; status: string; provider: string; providerMode?: string; billingPeriodKey?: string }[] = [];
const statement = {
  activeMode: "test", period: { billingPeriodKey: "term:2", periodLabel: "Second Term · 2026/27" },
  balanceComplete: true, netBalanceOwedKobo: 300000, expectedSaasKobo: 300000, autoCollectedSplitsKobo: 0,
  overcollectedCreditKobo: 0, directPaymentsPaidKobo: 0, routing: {}, recentPayments: noRecentPayments,
};
const verified = { reference, providerMode: "test", billingPeriodKey: "term:2", amountKobo: 300000 };
const storageKey = `melo.balance:${schoolId}:${checkoutViewer}`;
const view = (viewer: Id<"users"> | null = checkoutViewer, school = schoolId) =>
  <MeloBalanceStatement key={`${school}:${viewer}`} schoolId={school} schoolName="Maple Campus" checkoutViewer={viewer} />;

function respondWithPayment(payment: object | null, base = statement) {
  mocks.statement.mockImplementation(({ paymentReference }) => ({ ...base, exactPayment: paymentReference ? payment : undefined }));
}

function startCheckout() {
  fireEvent.click(screen.getByRole("button", { name: /Pay Melo balance/ }));
  fireEvent.click(screen.getByRole("button", { name: "Continue to Test checkout" }));
}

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

it("does not promote a malformed or foreign callback or overwrite the old workspace's saved attempt", async () => {
  const otherSchool = "other" as Id<"schools">;
  sessionStorage.setItem(storageKey, reference);
  for (const candidate of ["invalid", reference]) {
    window.history.replaceState(null, "", `/billing/subscription?reference=${candidate}`);
    respondWithPayment(null);
    const page = render(view(checkoutViewer, otherSchool));
    expect(await screen.findByRole("button", { name: /Pay Melo balance/ })).toBeEnabled();
    expect(sessionStorage.getItem(`melo.balance:${otherSchool}:${checkoutViewer}`)).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBe(reference);
    expect(mocks.verify).not.toHaveBeenCalled();
    page.unmount();
  }
});

it("ignores late initialization after leaving and returning to the same scope", async () => {
  let complete!: (value: { reference: string; authorizationUrl: string }) => void;
  mocks.start.mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const page = render(view());
  startCheckout();
  expect(sessionStorage.getItem(storageKey)).toBe("unconfirmed");
  page.rerender(view(checkoutViewer, "other" as Id<"schools">));
  page.rerender(view());
  await act(async () => complete({ reference, authorizationUrl: `${window.location.href}#stale-checkout` }));
  expect(window.location.hash).toBe("");
  expect(sessionStorage.getItem(storageKey)).toBe("unconfirmed");
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
});

it("ignores a late verification from the former account", async () => {
  const pending = { ...verified, recordedStatus: "pending" };
  window.history.replaceState(null, "", `/billing/subscription?reference=${reference}`);
  let complete!: (value: object) => void;
  mocks.verify.mockReturnValue(new Promise(resolve => { complete = resolve; }));
  respondWithPayment(pending);
  const page = render(view());
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledWith({ schoolId, reference }));
  expect(sessionStorage.getItem(storageKey)).toBe(reference);
  const otherAccount = "another-user" as Id<"users">;
  page.rerender(view(otherAccount));
  const otherUrl = `/billing/subscription?reference=${reference}&return=other-account`;
  window.history.replaceState(null, "", otherUrl);
  await act(async () => complete({ ...verified, status: "paid", recordedStatus: "paid" }));
  expect(window.location.pathname + window.location.search).toBe(otherUrl);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey)).toBe(reference);
  expect(sessionStorage.getItem(`melo.balance:${schoolId}:${otherAccount}`)).toBeNull();
});

it.each([null, "unconfirmed"])("blocks checkout for an unscoped pending payment with saved marker %s", async (marker) => {
  if (marker) sessionStorage.setItem(storageKey, marker);
  const legacy = { reference, providerMode: "test", amountKobo: 300000 };
  const pending = { ...legacy, status: "pending", provider: "paystack" };
  respondWithPayment({ ...legacy, billingPeriodKey: null, recordedStatus: "pending" }, { ...statement, recentPayments: [
    { ...pending, reference: `melo_${"b".repeat(32)}`, providerMode: "live" },
    { ...pending, reference: `melo_${"c".repeat(32)}`, billingPeriodKey: "term:1" },
    pending,
  ] });
  const paid = { ...legacy, billingPeriodKey: null, recordedStatus: "paid" };
  mocks.verify.mockResolvedValue({ ...paid, status: "paid" });
  const page = render(view());
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check pending Paystack payment" }));
  await screen.findByText(/statement balance is still refreshing/);
  expect(mocks.verify.mock.calls).toEqual([[{ schoolId, reference }]]);
  expect(sessionStorage.getItem(storageKey)).toBe(marker ?? reference);
  respondWithPayment(paid);
  page.rerender(view());
  expect(await screen.findByText(/No billing period was saved for this payment/)).toBeInTheDocument();
  expect(sessionStorage.getItem(storageKey)).toBe(marker);
  if (marker) expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
  else expect(screen.getByRole("button", { name: /Pay Melo balance/ })).toBeEnabled();
  expect(mocks.start).not.toHaveBeenCalled();
});

it("keeps a raw reversal pending, then waits for exact statement evidence outside history and reacts to a later reversal", async () => {
  window.history.replaceState(null, "", `/billing/subscription?reference=${reference}`);
  respondWithPayment({ ...verified, recordedStatus: "pending" });
  mocks.verify.mockResolvedValueOnce({ ...verified, status: "reversed", providerStatus: "reversed", recordedStatus: "pending" })
    .mockResolvedValue({ ...verified, status: "paid", providerStatus: "success", recordedStatus: "paid" });
  const page = render(view());
  await screen.findByText(/hasn’t confirmed this payment/);
  expect(screen.getByRole("region", { name: "Last confirmed balance" })).toHaveTextContent(/3,000/);
  expect(sessionStorage.getItem(storageKey)).toBe(reference);
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
  expect(mocks.toast).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Check this payment again" }));
  const paymentStatus = within(screen.getByRole("region", { name: "Paystack payment" })).getByRole("status");
  await waitFor(() => expect(paymentStatus).toHaveTextContent(/^The statement balance is still refreshing\.$/));
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Unavailable");
  expect(mocks.verify.mock.calls).toEqual([[{ schoolId, reference }], [{ schoolId, reference }]]);
  expect(mocks.toast).not.toHaveBeenCalled();

  respondWithPayment({ ...verified, recordedStatus: "paid" }, { ...statement, netBalanceOwedKobo: 0, directPaymentsPaidKobo: 300000 });
  page.rerender(view());
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Settled");
  expect(paymentStatus).toHaveTextContent(/3,000.*recorded/);
  expect(screen.getByRole("region", { name: "Recent direct payments to Melo" })).not.toHaveTextContent(reference);
  expect(mocks.toast.mock.calls).toEqual([["Test payment recorded"]]);
  await waitFor(() => expect(sessionStorage.getItem(storageKey)).toBeNull());

  respondWithPayment({ ...verified, recordedStatus: "reversed" });
  page.rerender(view());
  expect(screen.getByText("This payment was reversed.")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent(/3,000/);
  page.unmount();
  render(view());
  expect(await screen.findByText("This payment was reversed.")).toBeInTheDocument();
  expect(mocks.toast).toHaveBeenCalledTimes(1);
});

it("keeps a returned payment separate from an incomplete statement after mode or period rollover", async () => {
  sessionStorage.setItem(storageKey, reference);
  respondWithPayment({ ...verified, recordedStatus: "paid" }, { ...statement, activeMode: "live",
    period: { billingPeriodKey: "term:3", periodLabel: "Third Term" }, balanceComplete: false, netBalanceOwedKobo: 0 });
  mocks.verify.mockResolvedValue({ ...verified, status: "paid", recordedStatus: "paid" });
  render(view());
  expect(await screen.findByText(/belongs to a different billing period or payment mode/)).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Balance owed to Melo" })).toHaveTextContent("Unavailable");
  expect(screen.queryByText("Settled")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Pay Melo balance/ })).not.toBeInTheDocument();
});
