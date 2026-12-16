// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { OldestFirstCheckoutReview } from "./OldestFirstCheckoutReview";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  connected: true,
  connectionCount: 1,
}));

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.query }),
  useConvexConnectionState: () => ({
    isWebSocketConnected: mocks.connected,
    connectionCount: mocks.connectionCount,
  }),
}));

const invoiceId = "inv_current" as Id<"studentInvoices">;

const fullMultiBucketReview = {
  studentId: "stu_1" as Id<"students">,
  sessionId: "sess_1" as Id<"academicSessions">,
  termId: "term_2" as Id<"academicTerms">,
  currency: "NGN",
  amountMinor: 15_950_000,
  requestedMinor: 15_950_000,
  totalBeforeMinor: 15_950_000,
  totalPayableMinor: 15_950_000,
  totalAfterMinor: 0,
  allowPartialPayments: true,
  minimumPartialMinor: 100_000,
  isPartialPayment: false,
  feeMinor: 350_000,
  grossMinor: 16_300_000,
  periodLabel: "First Term · 2026/27",
  coveredPeriods: ["First Term · 2026/27"],
  confirmation: "full-confirm-hash",
  reviewedVersion: "v1",
  canStart: true,
  rows: [
    {
      invoiceId: "inv_arrears" as Id<"studentInvoices">,
      invoiceNumber: "ARR-95K",
      sessionId: "sess_1" as Id<"academicSessions">,
      termId: "term_1" as Id<"academicTerms">,
      sessionName: "2026/27",
      termName: "First Term",
      dueDate: Date.UTC(2026, 8, 1),
      manuallyRecorded: true,
      group: "outstanding" as const,
      beforeMinor: 9_500_000,
      appliedMinor: 9_500_000,
      afterMinor: 0,
    },
    {
      invoiceId,
      invoiceNumber: "TUI-64K",
      sessionId: "sess_1" as Id<"academicSessions">,
      termId: "term_1" as Id<"academicTerms">,
      sessionName: "2026/27",
      termName: "First Term",
      dueDate: Date.UTC(2026, 8, 15),
      manuallyRecorded: false,
      group: "current" as const,
      beforeMinor: 6_450_000,
      appliedMinor: 6_450_000,
      afterMinor: 0,
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.connected = true;
  mocks.connectionCount = 1;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  cleanup();
});

describe("OldestFirstCheckoutReview", () => {
  it("auto-loads full combined balance by default and submits the server-validated amount", async () => {
    const onPay = vi.fn(async () => undefined);
    mocks.query.mockResolvedValue(fullMultiBucketReview);

    render(
      <OldestFirstCheckoutReview
        invoiceId={invoiceId}
        currency="NGN"
        busy={false}
        onClose={() => undefined}
        onPay={onPay}
      />,
    );

    const confirm = await screen.findByRole("button", { name: "Confirm and continue to Paystack" });
    const dialog = screen.getByRole("dialog", { name: "Review how your payment will be applied" });
    const options = screen.getByRole("group", { name: "Payment amount option" });
    expect([...dialog.classList]).toEqual(expect.arrayContaining(["fixed", "inset-0", "overflow-hidden", "m-0", "min-[721px]:mx-auto", "min-[721px]:bottom-auto"]));
    expect(dialog.classList.contains("sm:m-auto")).toBe(false);
    expect(options.classList.contains("grid-cols-2")).toBe(true);
    const body = options.closest(".overflow-y-auto");
    expect(body?.classList.contains("[scrollbar-width:thin]")).toBe(true);
    expect(body?.contains(confirm)).toBe(true);
    expect(body?.contains(screen.getByRole("button", { name: "Close" }))).toBe(false);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { invoiceId });
    expect(
      screen.getByRole("button", { name: /Pay full balance \(₦159,500\.00\)/i }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByText("₦3,500.00")).toBeTruthy();
    expect(screen.getByText("₦163,000.00")).toBeTruthy();
    expect(screen.queryByText(/separate checkout later/i)).toBeNull();

    fireEvent.click(confirm);
    expect(onPay).toHaveBeenCalledWith({
      oldestFirst: { amountMinor: 15_950_000, confirmation: "full-confirm-hash" },
    });
  });

  it("supports custom partial amount prefilled with the minimum and rejects over-max or invalid input without clamping", async () => {
    const onPay = vi.fn(async () => undefined);
    const minReview = {
      ...fullMultiBucketReview,
      amountMinor: 100_000,
      requestedMinor: 100_000,
      totalAfterMinor: 15_850_000,
      feeMinor: 2_539,
      grossMinor: 102_539,
      confirmation: "min-confirm-hash",
      rows: [
        { ...fullMultiBucketReview.rows[0], appliedMinor: 100_000, afterMinor: 9_400_000 },
        { ...fullMultiBucketReview.rows[1], appliedMinor: 0, afterMinor: 6_450_000 },
      ],
    };
    const partialReview = {
      ...fullMultiBucketReview,
      amountMinor: 11_961_240,
      requestedMinor: 12_000_000,
      totalAfterMinor: 3_988_760,
      isPartialPayment: true,
      feeMinor: 288_760,
      grossMinor: 12_250_000,
      confirmation: "partial-confirm-hash",
      rows: [
        { ...fullMultiBucketReview.rows[0], appliedMinor: 9_500_000, afterMinor: 0 },
        { ...fullMultiBucketReview.rows[1], appliedMinor: 2_461_240, afterMinor: 3_988_760 },
      ],
    };

    mocks.query.mockImplementation(async (_ref: unknown, args: { amountMinor?: number }) => {
      if (args.amountMinor === undefined) return fullMultiBucketReview;
      if (args.amountMinor === 100_000) return minReview;
      if (args.amountMinor === 12_000_000) return partialReview;
      throw new Error("Unexpected query amount");
    });

    render(
      <OldestFirstCheckoutReview
        invoiceId={invoiceId}
        currency="NGN"
        busy={false}
        onClose={() => undefined}
        onPay={onPay}
      />,
    );

    await screen.findByRole("button", { name: "Confirm and continue to Paystack" });
    fireEvent.click(screen.getByRole("button", { name: "Pay custom amount" }));

    const input = screen.getByLabelText("Amount to pay now (NGN)") as HTMLInputElement;
    expect(input.value).toBe("1000");
    await screen.findByText("₦1,025.39");
    expect(screen.getByText(/separate checkout later/i)).toBeTruthy();

    // Absurd over-max value is rejected inline and never sent to the server or clamped.
    fireEvent.change(input, { target: { value: "10000000000" } });
    expect(screen.getByRole("alert").textContent).toMatch(/cannot exceed the total unpaid balance/i);
    expect(screen.queryByRole("button", { name: "Confirm and continue to Paystack" })).toBeNull();

    // Below minimum partial is rejected inline.
    fireEvent.change(input, { target: { value: "500" } });
    expect(screen.getByRole("alert").textContent).toMatch(/at least ₦1,000\.00/i);

    // Invalid decimals are rejected inline.
    fireEvent.change(input, { target: { value: "2500.123" } });
    expect(screen.getByRole("alert").textContent).toMatch(/no more than two decimal places/i);

    // Valid custom partial amount refreshes live and submits the server-validated requestedMinor.
    fireEvent.change(input, { target: { value: "120000" } });
    const confirm = await screen.findByRole("button", { name: "Confirm and continue to Paystack" });
    expect(screen.getByText("₦122,500.00")).toBeTruthy();
    fireEvent.click(confirm);
    expect(onPay).toHaveBeenCalledWith({
      oldestFirst: { amountMinor: 12_000_000, confirmation: "partial-confirm-hash" },
    });
  });

  it("keeps the confirmation active after an equivalent amount edit", async () => {
    const onPay = vi.fn(async () => undefined);
    mocks.query.mockResolvedValueOnce(fullMultiBucketReview)
      .mockResolvedValueOnce({ ...fullMultiBucketReview, requestedMinor: 100_000, confirmation: "custom" });
    render(<OldestFirstCheckoutReview invoiceId={invoiceId} currency="NGN" busy={false} onClose={() => undefined} onPay={onPay} />);
    fireEvent.click(await screen.findByRole("button", { name: "Pay custom amount" }));
    await screen.findByRole("button", { name: "Confirm and continue to Paystack" });

    fireEvent.change(screen.getByLabelText("Amount to pay now (NGN)"), { target: { value: "1000.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and continue to Paystack" }));
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(onPay).toHaveBeenCalledWith({ oldestFirst: { amountMinor: 100_000, confirmation: "custom" } });
  });

  it.each(["full", "custom"])("can retry a failed %s preview without changing the amount", async mode => {
    if (mode === "custom") mocks.query.mockResolvedValueOnce(fullMultiBucketReview);
    mocks.query.mockRejectedValueOnce(new Error("Fees unavailable")).mockResolvedValueOnce(fullMultiBucketReview);
    render(<OldestFirstCheckoutReview invoiceId={invoiceId} currency="NGN" busy={false} onClose={() => undefined} onPay={vi.fn()} />);
    if (mode === "custom") fireEvent.click(await screen.findByRole("button", { name: "Pay custom amount" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm and continue to Paystack" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry fee breakdown" }));
    expect(await screen.findByRole("button", { name: "Confirm and continue to Paystack" })).toBeTruthy();
    const args = mode === "custom" ? { invoiceId, amountMinor: 100_000 } : { invoiceId };
    expect(mocks.query.mock.calls.filter(([, request]) => request.amountMinor === ("amountMinor" in args ? args.amountMinor : undefined))).toHaveLength(2);
    expect(mocks.query).toHaveBeenLastCalledWith(expect.anything(), args);
  });

  it("hides stale review details while offline and automatically refreshes on reconnect", async () => {
    const onPay = vi.fn(async () => undefined);
    mocks.query
      .mockResolvedValueOnce(fullMultiBucketReview)
      .mockResolvedValueOnce({ ...fullMultiBucketReview, confirmation: "reconnected-hash", grossMinor: 16_350_000 });

    const view = render(
      <OldestFirstCheckoutReview
        invoiceId={invoiceId}
        currency="NGN"
        busy={false}
        onClose={() => undefined}
        onPay={onPay}
      />,
    );

    await screen.findByText("₦163,000.00");

    // Go offline: stale quote and confirm CTA must disappear.
    mocks.connected = false;
    view.rerender(
      <OldestFirstCheckoutReview
        invoiceId={invoiceId}
        currency="NGN"
        busy={false}
        onClose={() => undefined}
        onPay={onPay}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/Reconnect to review/i);
    expect(screen.queryByRole("button", { name: "Confirm and continue to Paystack" })).toBeNull();

    // Reconnect with incremented connectionCount: fresh review auto-loads.
    mocks.connected = true;
    mocks.connectionCount = 2;
    view.rerender(
      <OldestFirstCheckoutReview
        invoiceId={invoiceId}
        currency="NGN"
        busy={false}
        onClose={() => undefined}
        onPay={onPay}
      />,
    );

    await waitFor(() => expect(screen.getByText("₦163,500.00")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Confirm and continue to Paystack" }));
    expect(onPay).toHaveBeenCalledWith({
      oldestFirst: { amountMinor: 15_950_000, confirmation: "reconnected-hash" },
    });
  });
});
