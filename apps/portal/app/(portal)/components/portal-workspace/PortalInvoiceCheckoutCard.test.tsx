// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortalBillingInvoice } from "@/portal-types";

const mockState = vi.hoisted(() => ({ preview: undefined as unknown }));
vi.mock("convex/react", () => ({
  useQuery: () => mockState.preview,
}));

import { PortalInvoiceCheckoutCard } from "./PortalInvoiceCheckoutCard";

afterEach(() => {
  cleanup();
  mockState.preview = undefined;
});

const sampleInvoice: PortalBillingInvoice = {
  invoiceId: "inv_1",
  studentId: "stu_1",
  invoiceNumber: "MSA-001",
  feePlanName: "Term 1 Tuition",
  currency: "NGN",
  lineItems: [{ id: "1", label: "Tuition", amount: 20_000, category: "tuition", order: 0, isOptional: false, isSelected: true }],
  subtotal: 20_000,
  discountAmount: 0,
  waiverAmount: 0,
  totalAmount: 20_000,
  amountPaid: 0,
  balanceDue: 20_000,
  status: "issued",
  dueDate: 1_760_000_000_000,
  issuedAt: 1_759_000_000_000,
  notes: null,
  canPayOnline: true,
  paymentInstructions: null,
};

describe("PortalInvoiceCheckoutCard", () => {
  it("disables checkout while the split quote is loading or stale, then submits the displayed quote", () => {
    const onPayNow = vi.fn().mockResolvedValue(undefined);

    // 1. Loading quote: button disabled and says "Calculating total...", never displays un-grossed ₦20,000.00
    mockState.preview = undefined;
    const view = render(
      <PortalInvoiceCheckoutCard
        invoice={sampleInvoice}
        allowPartialPayments
        isPaying={false}
        disabled={false}
        onPayNow={onPayNow}
      />,
    );
    const loadingBtn = screen.getByRole("button", { name: /Calculating total/i });
    expect(loadingBtn.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /20,000/ })).toBeNull();

    // 2. Stale quote (requestedAmountKobo doesn't match current target 2_000_000): still disabled
    mockState.preview = {
      routingMode: "mode_b_split",
      allowPartialPayments: true,
      payoutReady: true,
      requestedAmountKobo: 1_000_000,
      quote: "stale-quote",
      error: null,
      breakdown: {
        grossAmountKobo: 1_025_381,
        schoolAmountKobo: 900_000,
        portalServiceFeeKobo: 125_381,
        invoiceBalanceAfterKobo: 1_100_000,
        isPartialPayment: true,
        minimumPartialPaymentKobo: 100_000,
      },
    };
    view.rerender(
      <PortalInvoiceCheckoutCard
        invoice={sampleInvoice}
        allowPartialPayments
        isPaying={false}
        disabled={false}
        onPayNow={onPayNow}
      />,
    );
    expect(screen.getByRole("button", { name: /Calculating total/i }).hasAttribute("disabled")).toBe(
      true,
    );

    // 3. The button displays the exact gross and passes the quote for that breakdown.
    mockState.preview = {
      routingMode: "mode_b_split",
      allowPartialPayments: true,
      payoutReady: true,
      requestedAmountKobo: 2_000_000,
      quote: "current-quote",
      error: null,
      breakdown: {
        grossAmountKobo: 2_243_655,
        schoolAmountKobo: 2_000_000,
        portalServiceFeeKobo: 243_655,
        invoiceBalanceAfterKobo: 0,
        isPartialPayment: false,
        minimumPartialPaymentKobo: 100_000,
      },
    };
    view.rerender(
      <PortalInvoiceCheckoutCard
        invoice={sampleInvoice}
        allowPartialPayments
        isPaying={false}
        disabled={false}
        onPayNow={onPayNow}
      />,
    );
    const payBtn = screen.getByRole("button", { name: /Pay .*22,436\.55 now/i });
    expect(payBtn.hasAttribute("disabled")).toBe(false);
    fireEvent.click(payBtn);
    expect(onPayNow).toHaveBeenCalledWith(sampleInvoice, { quote: "current-quote" });
  });
});

it("uses only the server minimum and keeps full payment available during a custom quote", () => {
  const onPayNow = vi.fn().mockResolvedValue(undefined);
  mockState.preview = { routingMode: "mode_a_direct", allowPartialPayments: true, payoutReady: true,
    requestedAmountKobo: 2_000_000, quote: "full", error: null,
    breakdown: { grossAmountKobo: 2_000_000, minimumPartialPaymentKobo: 328_500 } };
  render(<PortalInvoiceCheckoutCard invoice={sampleInvoice} allowPartialPayments isPaying={false} disabled={false} onPayNow={onPayNow} />);
  fireEvent.click(screen.getByRole("button", { name: /pay custom amount/i }));
  const amount = screen.getByRole("spinbutton") as HTMLInputElement;
  expect(amount.value).toBe("3285");
  expect(amount.min).toBe("3285");
  expect(screen.getByText(/minimum part payment:.*3,285/i)).toBeTruthy();
  expect(screen.getByRole("button", { name: /calculating total/i }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /pay full balance/i }));
  fireEvent.click(screen.getByRole("button", { name: /pay .*20,000.* now/i }));
  expect(onPayNow).toHaveBeenCalledWith(sampleInvoice, { quote: "full" });
});
