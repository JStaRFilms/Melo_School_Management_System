import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { RecentSchoolBalances, SplitRoutingAndReceivables } from "../app/commercial/SplitRoutingAndReceivables";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), record: vi.fn(), reverse: vi.fn(), toast: vi.fn(),
}));
vi.mock("@school/shared/toast", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/toast")>(), appToast: { success: mocks.toast } }));
vi.mock("convex/react", () => ({
  useMutation: (fn: FunctionReference<"mutation">) => getFunctionName(fn).endsWith(":reverseManualSchoolSaasPayment") ? mocks.reverse : mocks.record,
  useQuery: (fn: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(fn).split(":")[1], args),
}));

const school = { schoolId: "school-1" as Id<"schools">, name: "Juniper Steps", status: "active" } as const;
const period = { periodLabel: "Live first term", billingPeriodKey: "term:one" };
const testStatement = {
  activeMode: "test", period: { periodLabel: "Test first term", billingPeriodKey: "term:one" },
  netBalanceOwedKobo: 650_000, expectedSaasKobo: 800_000, balanceComplete: true, autoCollectedSplitsKobo: 150_000,
  activeBillableStudents: 8, excludedStudents: 1, rosterTruncated: false,
  overcollectedCreditKobo: 0, directPaymentsPaidKobo: 0, convenienceMarginKobo: 25_000, paystackFeeVarianceKobo: 300,
  routing: { routingMode: "mode_b_split", billingCadence: "termly", saasFeePerStudentKobo: 100_000 }, recentPayments: [],
};
const liveStatement = { ...testStatement, activeMode: "live", period, recentPayments: [{ _id: "payment-1", reference: "transfer-1", provider: "bank_transfer", status: "paid", amountKobo: 100_000, billingPeriodKey: "term:one" }] };
const validPreview = {
  schoolId: school.schoolId, schoolName: school.name, providerMode: "live", ...period, amountKobo: 50_000,
  currentOwedKobo: 300_000, afterOwedKobo: 250_000, overpaymentCreditKobo: 0, conflict: null, isReplay: false, balanceUnavailable: false,
};
let preview: unknown;
let live: typeof liveStatement;
let statement: typeof testStatement;

beforeEach(() => {
  vi.clearAllMocks();
  preview = undefined;
  live = liveStatement;
  statement = testStatement;
  mocks.query.mockImplementation((name: string, args: { providerMode?: string }) => {
    if (name === "getSchoolReceivablesStatement") return args.providerMode === "live" ? live : statement;
    if (name === "previewManualSchoolSaasPayment") return preview;
  });
});
afterEach(cleanup);

it("shows the fee calculation and estimates revenue from subscription and recorded convenience fees only", () => {
  render(<SplitRoutingAndReceivables school={school} />);
  expect(screen.getByText("8 active billable students × ₦1,000.00 / term = ₦8,000.00")).toBeVisible();
  expect(screen.getByText("1 student excluded from billing.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Approximate total Melo revenue (period)" })).toBeVisible();
  expect(screen.getByText("₦8,250.00")).toBeVisible();
  expect(screen.getByText(/excludes future convenience fees and differences in gateway charges/i)).toBeVisible();
});

it("distinguishes a zero rate from an empty roster and an unavailable count", () => {
  statement = { ...testStatement, expectedSaasKobo: 0, routing: { ...testStatement.routing, saasFeePerStudentKobo: 0 } };
  const view = render(<SplitRoutingAndReceivables school={school} />);
  expect(screen.getByText("8 active billable students × ₦0.00 / term = ₦0.00")).toBeVisible();
  expect(screen.getByText(/this school has a ₦0 subscription rate/i)).toBeVisible();

  statement = { ...testStatement, activeBillableStudents: 0, excludedStudents: 0, expectedSaasKobo: 0, routing: { ...testStatement.routing, billingCadence: "annually" } };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(screen.getByText("0 active billable students × ₦1,000.00 / session = ₦0.00")).toBeVisible();
  expect(screen.getByText("This school has no active billable students.")).toBeVisible();
  expect(screen.queryByText(/excluded from billing/i)).not.toBeInTheDocument();

  statement = { ...statement, rosterTruncated: true, balanceComplete: false };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(screen.getByText("The full billable student count is unavailable.")).toBeVisible();
  expect(screen.queryByText("This school has no active billable students.")).not.toBeInTheDocument();
});

function beginTransfer() {
  fireEvent.click(screen.getByRole("button", { name: "Record a bank transfer received" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByLabelText("Amount received (₦)")).toHaveValue(null);
  expect(dialog.getByLabelText("Bank transfer reference")).toHaveValue("");
  expect(dialog.getByText(/opened this from a Test balance/i)).toBeVisible();
  fireEvent.change(dialog.getByLabelText("Amount received (₦)"), { target: { value: "500" } });
  fireEvent.change(dialog.getByLabelText("Bank transfer reference"), { target: { value: "bank-ref" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review Live transfer" }));
  return dialog;
}

it("uses operator input and waits for a matching Live preview before recording against its period", async () => {
  const view = render(<SplitRoutingAndReceivables school={school} />);
  const dialog = beginTransfer();
  const recordButton = dialog.getByRole("button", { name: "Record transfer credit" });
  expect(recordButton).toBeDisabled();
  expect(mocks.query).toHaveBeenLastCalledWith("previewManualSchoolSaasPayment", { schoolId: school.schoolId, reference: "bank-ref", amountKobo: 50_000, providerMode: "live" });

  preview = { ...validPreview, providerMode: "test" };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(recordButton).toBeDisabled();
  expect(dialog.getByRole("alert")).toHaveTextContent(/does not match/);

  preview = validPreview;
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(dialog.getByText("Live first term", { exact: true })).toBeVisible();
  expect(dialog.getByText("₦3,000.00")).toBeVisible();
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to record"), { target: { value: "CONFIRM" } });
  preview = { ...validPreview, periodLabel: "Live second term", billingPeriodKey: "term:two" };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(recordButton).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to record"), { target: { value: "CONFIRM" } });

  let acknowledge!: () => void;
  mocks.record.mockImplementationOnce(() => new Promise<void>(resolve => { acknowledge = resolve; }));
  fireEvent.click(recordButton);
  expect(mocks.record.mock.calls).toEqual([[{ schoolId: school.schoolId, reference: "bank-ref", amountKobo: 50_000, providerMode: "live", billingPeriodKey: "term:two", confirmation: "CONFIRM" }]]);
  expect(mocks.toast).not.toHaveBeenCalled();
  await act(async () => acknowledge());
  expect(mocks.toast.mock.calls).toEqual([["Bank transfer recorded"]]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("cannot submit a Live credit without a reviewed billing period", () => {
  preview = validPreview;
  const view = render(<SplitRoutingAndReceivables school={school} />);
  const dialog = beginTransfer();
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to record"), { target: { value: "CONFIRM" } });

  preview = { ...validPreview, billingPeriodKey: null, periodLabel: "No active academic period", currentOwedKobo: null, afterOwedKobo: null, balanceUnavailable: true };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(dialog.getByRole("alert")).toHaveTextContent(/no active billing period/i);
  expect(dialog.queryByText(/you can record the verified transfer/i)).not.toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Record transfer credit" })).toBeDisabled();
  fireEvent.submit(dialog.getByRole("form", { name: "Review Live transfer details" }));
  expect(mocks.record).not.toHaveBeenCalled();
});

it("discards confirmation when a changed preview returns to its original facts", () => {
  preview = validPreview;
  const view = render(<SplitRoutingAndReceivables school={school} />);
  const dialog = beginTransfer();
  const confirmation = dialog.getByLabelText("Type CONFIRM to record");
  const button = dialog.getByRole("button", { name: "Record transfer credit" });
  fireEvent.change(confirmation, { target: { value: "CONFIRM" } });
  expect(button).toBeEnabled();

  preview = { ...validPreview, currentOwedKobo: 250_000, afterOwedKobo: 200_000 };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(confirmation).toHaveValue("");
  preview = validPreview;
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(confirmation).toHaveValue("");
  expect(button).toBeDisabled();
  fireEvent.submit(dialog.getByRole("form", { name: "Review Live transfer details" }));
  expect(mocks.record).not.toHaveBeenCalled();
});

it("blocks a conflicting reference, but permits a verified transfer with an unavailable balance", async () => {
  preview = { ...validPreview, conflict: "Reference already used" };
  const view = render(<SplitRoutingAndReceivables school={school} />);
  const dialog = beginTransfer();
  fireEvent.click(dialog.getByRole("button", { name: "Record transfer credit" }));
  expect(dialog.getByRole("alert")).toHaveTextContent("Reference already used");
  expect(mocks.record).not.toHaveBeenCalled();

  preview = { ...validPreview, currentOwedKobo: null, afterOwedKobo: null, balanceUnavailable: true };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(dialog.getAllByText("Unavailable", { exact: true })).toHaveLength(2);
  expect(dialog.queryByText("₦0.00")).not.toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to record"), { target: { value: "CONFIRM" } });
  mocks.record.mockRejectedValueOnce(new Error("Reference already used"));
  fireEvent.click(dialog.getByRole("button", { name: "Record transfer credit" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Reference already used");
  expect(mocks.record).toHaveBeenCalledTimes(1);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("keeps the original transfer visible after an audited credit reversal", async () => {
  mocks.reverse.mockImplementationOnce(async () => {
    live = { ...liveStatement, recentPayments: [{ ...liveStatement.recentPayments[0], status: "reversed" }] };
  });
  const view = render(<SplitRoutingAndReceivables school={school} />);
  fireEvent.click(screen.getByRole("button", { name: "Undo recorded credit" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Reason for reversal"), { target: { value: "Wrong period" } });
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to reverse"), { target: { value: "CONFIRM" } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Reverse transfer credit" })));
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  expect(mocks.reverse.mock.calls).toEqual([[{ schoolId: school.schoolId, paymentId: "payment-1", reason: "Wrong period", confirmation: "CONFIRM", idempotencyKey: "reverse:payment-1:transfer-1" }]]);
  expect(mocks.toast.mock.calls).toEqual([["Transfer credit reversed"]]);
  expect(screen.getByText(/transfer-1 · ₦1,000.00/)).toBeVisible();
  expect(screen.getByText("Reversed", { exact: true })).toBeVisible();
  expect(screen.getByText(/no bank refund/i)).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps the original reversal target and period when the Live period rolls over", async () => {
  mocks.reverse.mockResolvedValueOnce(null);
  const view = render(<SplitRoutingAndReceivables school={school} />);
  fireEvent.click(screen.getByRole("button", { name: "Undo recorded credit" }));

  live = {
    ...liveStatement,
    period: { periodLabel: "Live second term", billingPeriodKey: "term:two" },
    recentPayments: [{ ...liveStatement.recentPayments[0], _id: "payment-2", reference: "transfer-2", billingPeriodKey: "term:two" }],
  };
  view.rerender(<SplitRoutingAndReceivables school={school} />);
  const modal = screen.getByRole("dialog", { name: "Undo recorded credit" });
  expect(modal).toHaveAccessibleDescription("Juniper Steps · Live · Live first term");
  const dialog = within(modal);
  expect(dialog.getByText("transfer-1")).toBeVisible();
  expect(dialog.queryByText("transfer-2")).not.toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText("Reason for reversal"), { target: { value: "Wrong period" } });
  fireEvent.change(dialog.getByLabelText("Type CONFIRM to reverse"), { target: { value: "CONFIRM" } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Reverse transfer credit" })));
  expect(mocks.reverse.mock.calls).toEqual([[{ schoolId: school.schoolId, paymentId: "payment-1", reason: "Wrong period", confirmation: "CONFIRM", idempotencyKey: "reverse:payment-1:transfer-1" }]]);
});

it("shows per-school modes and distinguishes zero from unavailable without a fleet total", () => {
  mocks.query.mockReturnValueOnce({ totals: { netBalanceOwedKobo: 90_000_000 }, rows: [
    { schoolId: "test", schoolName: "Test school", activeMode: "test", routingMode: "mode_a_direct", periodLabel: "Term 1", netBalanceOwedKobo: null },
    { schoolId: "live", schoolName: "Live school", activeMode: "live", routingMode: "mode_b_split", periodLabel: "Session", netBalanceOwedKobo: 0 },
  ] });
  const select = vi.fn();
  render(<RecentSchoolBalances onSelectSchool={select} />);
  expect(screen.getByRole("button", { name: "Open school balance", description: /Test school.*Term 1.*Test.*Unavailable/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Open school balance", description: /Live school.*Session.*Live.*₦0.00/ }));
  expect(select.mock.calls).toEqual([[{ schoolId: "live", name: "Live school", status: "active" }]]);
  expect(screen.queryByText("₦900,000.00")).not.toBeInTheDocument();
});
