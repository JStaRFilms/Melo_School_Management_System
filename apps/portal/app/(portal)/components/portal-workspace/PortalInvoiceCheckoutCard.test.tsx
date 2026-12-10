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
  lineItems: [{ id: "1", label: "Tuition", amount: 20_000, category: "tuition", order: 0 }],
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
  it("disables checkout and hides un-grossed totals while split quote is loading or stale, then submits expectedGrossAmountKobo", () => {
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

    // 3. Matching fresh quote: button enables with exact gross total and passes expectedGrossAmountKobo
    mockState.preview = {
      routingMode: "mode_b_split",
      allowPartialPayments: true,
      payoutReady: true,
      requestedAmountKobo: 2_000_000,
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
    expect(onPayNow).toHaveBeenCalledWith(sampleInvoice, {
      expectedGrossAmountKobo: 2_243_655,
    });
  });
});
