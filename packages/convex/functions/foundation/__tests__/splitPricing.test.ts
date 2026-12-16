import { describe, expect, it } from "vitest";
import {
  buildBillingPeriodKey,
  calculateConvenienceFeeKobo,
  calculateSplitPricing,
  computeMinimumPartialPaymentKobo,
  DEFAULT_CONVENIENCE_FEE_BPS,
  DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
  DEFAULT_SAAS_FEE_PER_STUDENT_KOBO,
  estimatePaystackLocalNgnFeeKobo,
  grossUpPaystackLocalNgnKobo,
} from "../splitPricing";

describe("splitPricing — Paystack NGN local gross-up & split math", () => {
  it("grosses up exact amounts across waiver (<₦2,500), mid, cliff, and ₦2,000 cap boundaries", () => {
    const targets = [
      10_000, // ₦100
      100_000, // ₦1,000
      245_000, // ₦2,450 (strictly below ₦2,500 waiver)
      246_200, // ₦2,462 (right near ₦2,500 cliff)
      247_000, // ₦2,470 (gross crosses ₦2,500 so ₦100 flat fee kicks in)
      250_000, // ₦2,500 exact
      2_200_000, // ₦22,000 (termly walkthrough)
      2_500_000, // ₦25,000 (annual walkthrough)
      12_466_667, // cap boundary
      15_000_000, // ₦150,000 (capped at ₦2,000 fee)
      50_000_000, // ₦500,000 (capped at ₦2,000 fee)
    ];

    for (const target of targets) {
      const gross = grossUpPaystackLocalNgnKobo(target);
      const paystackFee = estimatePaystackLocalNgnFeeKobo(gross);
      expect(gross - paystackFee).toBeGreaterThanOrEqual(target);
      // Minimality check: 1 kobo less must not cover target
      expect(gross - 1 - estimatePaystackLocalNgnFeeKobo(gross - 1)).toBeLessThan(target);
    }

    // Exact cap check at ₦150,000 -> fee is exactly ₦2,000 (200_000 kobo)
    expect(grossUpPaystackLocalNgnKobo(15_000_000)).toBe(15_200_000);
    // Exact walkthrough examples:
    // ₦20,000 + ₦2,000 = ₦22,000 -> ₦22,436.55 (2_243_655 kobo)
    expect(grossUpPaystackLocalNgnKobo(2_200_000)).toBe(2_243_655);
    // ₦20,000 + ₦5,000 = ₦25,000 -> ₦25,482.23 (exact minimal gross: 2548223 - (round(38223.345) + 10000) = 2500000)
    expect(grossUpPaystackLocalNgnKobo(2_500_000)).toBe(2_548_223);
  });

  it("adds the standard ₦2,000 termly fee to full Mode B tuition and preserves the exact school payout", () => {
    const breakdown = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 2_000_000, // ₦20,000
      requestedAmountKobo: 2_000_000,
      meloSaasRemainingKobo: DEFAULT_SAAS_FEE_PER_STUDENT_KOBO,
    });

    expect(breakdown.isPartialPayment).toBe(false);
    expect(breakdown.schoolAmountKobo).toBe(2_000_000);
    expect(breakdown.meloSaasFeeKobo).toBe(200_000);
    expect(breakdown.meloConvenienceFeeKobo).toBe(0);
    expect(breakdown.grossAmountKobo).toBe(2_243_655);
    expect(breakdown.estimatedPaystackFeeKobo).toBe(43_655);
    expect(breakdown.transactionChargeKobo).toBe(243_655);
    expect(breakdown.grossAmountKobo - breakdown.transactionChargeKobo).toBe(2_000_000);
    expect(breakdown.meloSaasRemainingAfterKobo).toBe(0);
    expect(breakdown.invoiceBalanceAfterKobo).toBe(0);
  });

  it("balances 2-step proportional partial payments (50% then remaining balance) to the exact kobo", () => {
    // Step 1: parent pays ₦10,000 (50% of ₦20,000)
    const step1 = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 2_000_000,
      requestedAmountKobo: 1_000_000,
      meloSaasRemainingKobo: 200_000,
    });

    expect(step1.isPartialPayment).toBe(true);
    expect(step1.meloSaasFeeKobo).toBe(100_000); // 50% of ₦2,000 = ₦1,000
    expect(step1.schoolAmountKobo).toBe(900_000); // ₦9,000 credited to invoice
    expect(step1.meloConvenienceFeeKobo).toBe(0);
    expect(step1.grossAmountKobo).toBe(1_025_381); // ₦10,253.81
    expect(step1.estimatedPaystackFeeKobo).toBe(25_381);
    expect(step1.grossAmountKobo - step1.transactionChargeKobo).toBe(900_000);
    expect(step1.invoiceBalanceAfterKobo).toBe(1_100_000); // ₦11,000 remaining
    expect(step1.meloSaasRemainingAfterKobo).toBe(100_000); // ₦1,000 remaining

    // Step 2: parent pays remaining ₦11,000 in full
    const step2 = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: step1.invoiceBalanceAfterKobo,
      requestedAmountKobo: step1.invoiceBalanceAfterKobo,
      meloSaasRemainingKobo: step1.meloSaasRemainingAfterKobo,
    });

    expect(step2.isPartialPayment).toBe(false);
    expect(step2.schoolAmountKobo).toBe(1_100_000);
    expect(step2.meloSaasFeeKobo).toBe(100_000);
    expect(step2.invoiceBalanceAfterKobo).toBe(0);
    expect(step2.meloSaasRemainingAfterKobo).toBe(0);

    // Exact totals across both installments
    expect(step1.schoolAmountKobo + step2.schoolAmountKobo).toBe(2_000_000);
    expect(step1.meloSaasFeeKobo + step2.meloSaasFeeKobo).toBe(200_000);
  });

  it("balances 3-step proportional partial payments cleanly to the exact kobo", () => {
    const s1 = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 4_000_000, // ₦40,000
      requestedAmountKobo: 1_000_000, // 25% -> ₦10,000
      meloSaasRemainingKobo: 200_000, // ₦2,000
    });
    expect(s1.meloSaasFeeKobo).toBe(50_000);
    expect(s1.schoolAmountKobo).toBe(950_000);

    const s2 = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: s1.invoiceBalanceAfterKobo, // ₦30,500
      requestedAmountKobo: 1_500_000, // ₦15,000
      meloSaasRemainingKobo: s1.meloSaasRemainingAfterKobo, // ₦1,500
    });
    expect(s2.isPartialPayment).toBe(true);
    expect(s2.meloSaasFeeKobo).toBeGreaterThan(0);
    expect(s2.schoolAmountKobo).toBe(1_500_000 - s2.meloSaasFeeKobo);

    const s3 = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: s2.invoiceBalanceAfterKobo,
      requestedAmountKobo: s2.invoiceBalanceAfterKobo,
      meloSaasRemainingKobo: s2.meloSaasRemainingAfterKobo,
    });

    expect(s1.schoolAmountKobo + s2.schoolAmountKobo + s3.schoolAmountKobo).toBe(4_000_000);
    expect(s1.meloSaasFeeKobo + s2.meloSaasFeeKobo + s3.meloSaasFeeKobo).toBe(200_000);
    expect(s3.invoiceBalanceAfterKobo).toBe(0);
    expect(s3.meloSaasRemainingAfterKobo).toBe(0);
  });

  it("rounds an exact half-kobo share up even when the intermediate product is too large for a number", () => {
    const quote = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 200_000_002,
      requestedAmountKobo: 100_000_001,
      meloSaasRemainingKobo: 99_999_989,
    });
    expect(quote.meloSaasFeeKobo).toBe(49_999_995);
  });

  it("charges 1% convenience fee capped at ₦500 on settled-student follow-up invoices and admissions", () => {
    // 1% of ₦10,000 = ₦100
    expect(calculateConvenienceFeeKobo(1_000_000)).toBe(10_000);
    // 1% of ₦100,000 = ₦1,000 -> capped at ₦500 (50_000 kobo)
    expect(calculateConvenienceFeeKobo(10_000_000)).toBe(DEFAULT_CONVENIENCE_FEE_CAP_KOBO);
    expect(DEFAULT_CONVENIENCE_FEE_BPS).toBe(100);

    // Second invoice (e.g., Bus/Uniform) for student whose SaaS fee is already settled
    const bus = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 1_500_000, // ₦15,000
      requestedAmountKobo: 1_500_000,
      meloSaasRemainingKobo: 0,
    });
    expect(bus.meloSaasFeeKobo).toBe(0);
    expect(bus.meloConvenienceFeeKobo).toBe(15_000); // 1% = ₦150
    expect(bus.schoolAmountKobo).toBe(1_500_000);
    expect(bus.grossAmountKobo - bus.transactionChargeKobo).toBe(1_500_000);

    // Admissions form worth ₦80,000 -> convenience fee capped at ₦500, zero tuition SaaS fee
    const admissions = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "admissions",
      balanceDueKobo: 8_000_000,
      requestedAmountKobo: 8_000_000,
      meloSaasRemainingKobo: 200_000, // ignored for admissions
    });
    expect(admissions.meloSaasFeeKobo).toBe(0);
    expect(admissions.meloConvenienceFeeKobo).toBe(50_000);
    expect(admissions.schoolAmountKobo).toBe(8_000_000);
    expect(admissions.grossAmountKobo - admissions.transactionChargeKobo).toBe(8_000_000);
  });

  it("enforces minimum partial payment floor and requires full payment when Melo fee >= balance", () => {
    // Reject partial payment below ₦1,000 minimum floor
    expect(() =>
      calculateSplitPricing({
        routingMode: "mode_b_split",
        transactionKind: "tuition_invoice",
        balanceDueKobo: 2_000_000,
        requestedAmountKobo: 50_000, // ₦500 < ₦1,000 floor
        meloSaasRemainingKobo: 200_000,
      }),
    ).toThrow(/Partial payment must be at least/);

    // When Melo fee >= invoice balance, partial payment is disallowed (null floor)
    expect(
      computeMinimumPartialPaymentKobo({
        balanceDueKobo: 150_000, // ₦1,500
        meloSaasRemainingKobo: 200_000, // ₦2,000
        routingMode: "mode_b_split",
      }),
    ).toBeNull();

    // Full payment still works cleanly because Melo's fee goes on top
    const full = calculateSplitPricing({
      routingMode: "mode_b_split",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 150_000,
      requestedAmountKobo: 150_000,
      meloSaasRemainingKobo: 200_000,
    });
    expect(full.schoolAmountKobo).toBe(150_000);
    expect(full.meloSaasFeeKobo).toBe(200_000);
  });

  it("passes Mode A direct through with zero Melo fees and builds canonical period keys", () => {
    const modeA = calculateSplitPricing({
      routingMode: "mode_a_direct",
      transactionKind: "tuition_invoice",
      balanceDueKobo: 2_000_000,
      requestedAmountKobo: 2_000_000,
      meloSaasRemainingKobo: 200_000,
    });
    expect(modeA.grossAmountKobo).toBe(2_000_000);
    expect(modeA.schoolAmountKobo).toBe(2_000_000);
    expect(modeA.meloSaasFeeKobo).toBe(0);
    expect(modeA.portalServiceFeeKobo).toBe(0);

    expect(buildBillingPeriodKey({ cadence: "termly", sessionId: "s1", termId: "t1" })).toBe("term:t1");
    expect(buildBillingPeriodKey({ cadence: "annually", sessionId: "s1", termId: "t1" })).toBe("session:s1");
  });
});
