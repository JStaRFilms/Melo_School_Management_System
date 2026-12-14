/**
 * Pure integer-kobo split pricing & Paystack NGN local gross-up engine.
 *
 * Shared across:
 *  - Portal invoice checkout (full + proportional partial payments)
 *  - Admin front-desk payment links
 *  - Admissions form purchases
 *  - Frontend live checkout previews
 *
 * Zero Convex database dependencies so both backend functions and Next.js
 * client components can compute identical kobo-exact figures.
 */

export type RoutingMode = "mode_a_direct" | "mode_b_split";
export type BillingCadence = "termly" | "annually";
export type SplitTransactionKind = "tuition_invoice" | "non_tuition" | "admissions";

export const DEFAULT_SAAS_FEE_PER_STUDENT_KOBO = 100_000; // ₦1,000.00 (matches Core/Basic anchor)
export const DEFAULT_CONVENIENCE_FEE_BPS = 100; // 1.00%
export const DEFAULT_CONVENIENCE_FEE_CAP_KOBO = 50_000; // ₦500.00
export const MIN_PARTIAL_PAYMENT_KOBO = 100_000; // ₦1,000.00 minimum partial payment
export const MIN_PARTIAL_SCHOOL_PAYOUT_KOBO = 10_000; // ₦100.00 minimum positive school share

// Standard Paystack Nigeria local NGN fee schedule:
// 1.5% + ₦100 (₦100 flat fee waived strictly below ₦2,500), capped at ₦2,000.
export const PAYSTACK_LOCAL_NGN_WAIVER_THRESHOLD_KOBO = 250_000; // ₦2,500.00
export const PAYSTACK_LOCAL_NGN_FLAT_FEE_KOBO = 10_000; // ₦100.00
export const PAYSTACK_LOCAL_NGN_FEE_CAP_KOBO = 200_000; // ₦2,000.00
export const PAYSTACK_LOCAL_NGN_RATE_BPS = 150; // 1.50%

export interface SplitPricingInput {
  routingMode: RoutingMode;
  transactionKind: SplitTransactionKind;
  /** Invoice remaining balance in kobo (for admissions/non-tuition, equals requestedAmountKobo). */
  balanceDueKobo: number;
  /** Amount the parent wants to pay right now in kobo (before Paystack gross-up). */
  requestedAmountKobo: number;
  /** Remaining unpaid Melo SaaS fee for this student in the active billing period (kobo). */
  meloSaasRemainingKobo: number;
  /** Convenience fee basis points (default 100 = 1%). Applied when meloSaasFeeKobo === 0. */
  convenienceFeeBps?: number;
  /** Convenience fee cap in kobo (default 50_000 = ₦500). */
  convenienceFeeCapKobo?: number;
  /** Currency code (gross-up formulas apply to NGN; other currencies fall back to 0 estimate). */
  currency?: string;
  invoicePolicy?: { allowPartialPayments: boolean; firstPaymentMinMinor?: number };
}

export interface SplitPricingBreakdown {
  routingMode: RoutingMode;
  isPartialPayment: boolean;
  /** Exact amount credited to the school subaccount and applied to the student's invoice. */
  schoolAmountKobo: number;
  /** Portion of Melo's per-student term/session SaaS fee collected in this transaction. */
  meloSaasFeeKobo: number;
  /** Convenience fee (e.g. 1% capped at ₦500) collected on non-tuition / admissions / post-settled payments. */
  meloConvenienceFeeKobo: number;
  /** Estimated Paystack local processing fee in kobo. */
  estimatedPaystackFeeKobo: number;
  /** Total Melo + Paystack fee shown to parent under the single "Portal service fee" line. */
  portalServiceFeeKobo: number;
  /** Value passed as Paystack `transaction_charge` (kobo) with `bearer: "account"`. */
  transactionChargeKobo: number;
  /** Total charged to the payer at Paystack (`amount` in kobo). */
  grossAmountKobo: number;
  /** Expected remaining student SaaS fee after this payment succeeds. */
  meloSaasRemainingAfterKobo: number;
  /** Expected remaining invoice balance after this payment succeeds. */
  invoiceBalanceAfterKobo: number;
  /** Minimum partial payment allowed for this invoice (in kobo), or null if partial payment is unavailable. */
  minimumPartialPaymentKobo: number | null;
}

function assertNonNegativeSafeInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer in kobo`);
  }
  return value;
}

export function nairaToKobo(naira: number): number {
  if (!Number.isFinite(naira) || naira < 0) {
    throw new Error("Amount must be a non-negative finite number");
  }
  return Math.round(naira * 100);
}

export function koboToNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

/**
 * Forward Paystack Nigeria local NGN fee for a given gross amount (in kobo).
 */
export function estimatePaystackLocalNgnFeeKobo(grossKobo: number): number {
  assertNonNegativeSafeInt(grossKobo, "grossKobo");
  if (grossKobo === 0) return 0;
  const percentageFee = Math.round((grossKobo * PAYSTACK_LOCAL_NGN_RATE_BPS) / 10_000);
  if (grossKobo < PAYSTACK_LOCAL_NGN_WAIVER_THRESHOLD_KOBO) {
    return Math.min(PAYSTACK_LOCAL_NGN_FEE_CAP_KOBO, percentageFee);
  }
  return Math.min(
    PAYSTACK_LOCAL_NGN_FEE_CAP_KOBO,
    percentageFee + PAYSTACK_LOCAL_NGN_FLAT_FEE_KOBO,
  );
}

/**
 * Exact inverse gross-up for Paystack Nigeria local NGN fees.
 * Finds the smallest integer `grossKobo` such that:
 *   `grossKobo - estimatePaystackLocalNgnFeeKobo(grossKobo) >= targetNetKobo`
 *
 * Handles the ₦2,500 waiver cliff and the ₦2,000 fee cap cleanly to the single kobo.
 */
export function grossUpPaystackLocalNgnKobo(targetNetKobo: number): number {
  assertNonNegativeSafeInt(targetNetKobo, "targetNetKobo");
  if (targetNetKobo === 0) return 0;

  // Try sub-₦2,500 waiver regime first.
  const lowCandidate = Math.ceil((targetNetKobo * 10_000) / (10_000 - PAYSTACK_LOCAL_NGN_RATE_BPS));
  let gross: number;
  if (
    lowCandidate < PAYSTACK_LOCAL_NGN_WAIVER_THRESHOLD_KOBO &&
    lowCandidate - estimatePaystackLocalNgnFeeKobo(lowCandidate) >= targetNetKobo
  ) {
    gross = lowCandidate;
  } else {
    const midCandidate = Math.ceil(
      ((targetNetKobo + PAYSTACK_LOCAL_NGN_FLAT_FEE_KOBO) * 10_000) /
        (10_000 - PAYSTACK_LOCAL_NGN_RATE_BPS),
    );
    const cappedCandidate = targetNetKobo + PAYSTACK_LOCAL_NGN_FEE_CAP_KOBO;
    gross = Math.min(midCandidate, cappedCandidate);
  }

  // Exact single-kobo convergence (guarantees net >= targetNetKobo and minimal gross).
  while (gross - estimatePaystackLocalNgnFeeKobo(gross) < targetNetKobo) {
    gross += 1;
  }
  while (gross > targetNetKobo && gross - 1 - estimatePaystackLocalNgnFeeKobo(gross - 1) >= targetNetKobo) {
    gross -= 1;
  }

  return gross;
}

/**
 * Computes the convenience fee (default 1% capped at ₦500).
 */
export function calculateConvenienceFeeKobo(
  baseAmountKobo: number,
  convenienceFeeBps = DEFAULT_CONVENIENCE_FEE_BPS,
  convenienceFeeCapKobo = DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
): number {
  assertNonNegativeSafeInt(baseAmountKobo, "baseAmountKobo");
  assertNonNegativeSafeInt(convenienceFeeBps, "convenienceFeeBps");
  assertNonNegativeSafeInt(convenienceFeeCapKobo, "convenienceFeeCapKobo");
  if (baseAmountKobo === 0 || convenienceFeeBps === 0 || convenienceFeeCapKobo === 0) {
    return 0;
  }
  const computed = Math.round((baseAmountKobo * convenienceFeeBps) / 10_000);
  return Math.min(convenienceFeeCapKobo, computed);
}

/**
 * Determines the minimum partial payment allowed (in kobo) for a Mode B tuition invoice,
 * or null if the invoice must be paid in full.
 */
export function computeMinimumPartialPaymentKobo(args: {
  balanceDueKobo: number;
  meloSaasRemainingKobo: number;
  routingMode: RoutingMode;
}): number | null {
  assertNonNegativeSafeInt(args.balanceDueKobo, "balanceDueKobo");
  assertNonNegativeSafeInt(args.meloSaasRemainingKobo, "meloSaasRemainingKobo");

  if (args.balanceDueKobo <= MIN_PARTIAL_PAYMENT_KOBO) {
    return null;
  }

  if (args.routingMode === "mode_a_direct") {
    return MIN_PARTIAL_PAYMENT_KOBO;
  }

  // When Melo's remaining fee >= invoice balance, a proportional slice would consume
  // 100% of a partial payment leaving ₦0 for the school subaccount (Paystack rejects
  // transaction_charge >= amount). Require full payment so Melo's fee goes on top.
  if (args.meloSaasRemainingKobo >= args.balanceDueKobo) {
    return null;
  }

  // Ensure the school always receives at least MIN_PARTIAL_SCHOOL_PAYOUT_KOBO.
  const schoolFraction = (args.balanceDueKobo - args.meloSaasRemainingKobo) / args.balanceDueKobo;
  const minForSchoolShare = Math.ceil(MIN_PARTIAL_SCHOOL_PAYOUT_KOBO / schoolFraction);
  const floor = Math.max(MIN_PARTIAL_PAYMENT_KOBO, minForSchoolShare);

  return floor < args.balanceDueKobo ? floor : null;
}

/**
 * Computes the complete kobo-exact split breakdown for a checkout attempt.
 *
 * Rules:
 * - Mode A (`mode_a_direct`): zero Melo fees, zero gross-up; 100% goes to the school's own Paystack.
 * - Mode B (`mode_b_split`):
 *   1. Tuition invoice, FULL payment (`requestedAmountKobo === balanceDueKobo`):
 *      - If `meloSaasRemainingKobo > 0`: Melo's remaining SaaS fee is added ON TOP of `balanceDueKobo`
 *        (convenience fee = 0), then Paystack fee is grossed up on top. School receives 100% of `balanceDueKobo`.
 *      - If `meloSaasRemainingKobo === 0`: 1% convenience fee (capped at ₦500) is added ON TOP,
 *        then Paystack fee is grossed up. School receives 100% of `balanceDueKobo`.
 *   2. Tuition invoice, PARTIAL payment (`requestedAmountKobo < balanceDueKobo`):
 *      - Must satisfy `minimumPartialPaymentKobo`.
 *      - If `meloSaasRemainingKobo > 0`: proportional slice
 *        `meloSlice = round(meloSaasRemainingKobo * requestedAmountKobo / balanceDueKobo)`
 *        is taken FROM INSIDE `requestedAmountKobo` so `schoolAmount = requestedAmountKobo - meloSlice`,
 *        convenience fee = 0, and Paystack processing fee is added ON TOP of `requestedAmountKobo`.
 *      - If `meloSaasRemainingKobo === 0`: school receives `requestedAmountKobo`; 1% convenience fee
 *        (capped at ₦500) + Paystack fee go ON TOP.
 *   3. Non-tuition / Admissions:
 *      - Never charges the per-student tuition SaaS fee.
 *      - School receives `requestedAmountKobo`; 1% convenience fee (capped at ₦500) + Paystack fee go ON TOP.
 */
export function calculateSplitPricing(input: SplitPricingInput): SplitPricingBreakdown {
  const balanceDueKobo = assertNonNegativeSafeInt(input.balanceDueKobo, "balanceDueKobo");
  const requestedAmountKobo = assertNonNegativeSafeInt(input.requestedAmountKobo, "requestedAmountKobo");
  const meloSaasRemainingKobo = assertNonNegativeSafeInt(
    input.meloSaasRemainingKobo,
    "meloSaasRemainingKobo",
  );
  const convenienceFeeBps = assertNonNegativeSafeInt(
    input.convenienceFeeBps ?? DEFAULT_CONVENIENCE_FEE_BPS,
    "convenienceFeeBps",
  );
  const convenienceFeeCapKobo = assertNonNegativeSafeInt(
    input.convenienceFeeCapKobo ?? DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
    "convenienceFeeCapKobo",
  );
  const currency = (input.currency ?? "NGN").toUpperCase();

  if (requestedAmountKobo <= 0) {
    throw new Error("Payment amount must be greater than zero");
  }
  if (balanceDueKobo <= 0) {
    throw new Error("Invoice balance must be greater than zero");
  }
  if (requestedAmountKobo > balanceDueKobo) {
    throw new Error("Payment amount cannot exceed the remaining invoice balance");
  }

  const isPartialPayment =
    input.transactionKind === "tuition_invoice" && requestedAmountKobo < balanceDueKobo;
  let minimumPartialPaymentKobo =
    input.transactionKind === "tuition_invoice"
      ? computeMinimumPartialPaymentKobo({
          balanceDueKobo,
          meloSaasRemainingKobo,
          routingMode: input.routingMode,
        })
      : null;

  if (input.invoicePolicy) {
    const minimum = input.transactionKind === "tuition_invoice" ? minimumPartialPaymentKobo : MIN_PARTIAL_PAYMENT_KOBO;
    const effective = minimum === null ? null : Math.max(minimum, input.invoicePolicy.firstPaymentMinMinor ?? 0);
    minimumPartialPaymentKobo = input.invoicePolicy.allowPartialPayments && effective !== null && effective < balanceDueKobo
      ? effective : null;
    if (requestedAmountKobo < balanceDueKobo) {
      if (minimumPartialPaymentKobo === null) throw new Error("Pay the full remaining balance for this invoice.");
      if (requestedAmountKobo < minimumPartialPaymentKobo) {
        throw new Error(`Part payments start at ${(minimumPartialPaymentKobo / 100).toLocaleString("en-NG", { style: "currency", currency })}.`);
      }
    }
  }

  if (input.routingMode === "mode_a_direct") {
    return {
      routingMode: "mode_a_direct",
      isPartialPayment,
      schoolAmountKobo: requestedAmountKobo,
      meloSaasFeeKobo: 0,
      meloConvenienceFeeKobo: 0,
      estimatedPaystackFeeKobo: 0,
      portalServiceFeeKobo: 0,
      transactionChargeKobo: 0,
      grossAmountKobo: requestedAmountKobo,
      meloSaasRemainingAfterKobo: meloSaasRemainingKobo,
      invoiceBalanceAfterKobo: balanceDueKobo - requestedAmountKobo,
      minimumPartialPaymentKobo,
    };
  }

  let schoolAmountKobo: number;
  let meloSaasFeeKobo = 0;
  let meloConvenienceFeeKobo = 0;

  if (input.transactionKind === "tuition_invoice") {
    if (isPartialPayment) {
      if (minimumPartialPaymentKobo === null || requestedAmountKobo < minimumPartialPaymentKobo) {
        const minLabel =
          minimumPartialPaymentKobo !== null
            ? `₦${(minimumPartialPaymentKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`
            : "the full balance";
        throw new Error(`Partial payment must be at least ${minLabel}`);
      }

      if (meloSaasRemainingKobo > 0) {
        // Proportional Melo-first slice taken from inside requestedAmountKobo.
        const balance = BigInt(balanceDueKobo);
        const rawSlice = Number(
          (BigInt(meloSaasRemainingKobo) * BigInt(requestedAmountKobo) + balance / BigInt(2)) / balance,
        );
        const maxAllowedMeloSlice = Math.min(
          meloSaasRemainingKobo,
          requestedAmountKobo - MIN_PARTIAL_SCHOOL_PAYOUT_KOBO,
        );
        meloSaasFeeKobo = Math.max(0, Math.min(rawSlice, maxAllowedMeloSlice));
        schoolAmountKobo = requestedAmountKobo - meloSaasFeeKobo;
        meloConvenienceFeeKobo = 0;
      } else {
        // Student's Melo SaaS fee is already settled for the period; apply convenience fee on top.
        schoolAmountKobo = requestedAmountKobo;
        meloSaasFeeKobo = 0;
        meloConvenienceFeeKobo = calculateConvenienceFeeKobo(
          requestedAmountKobo,
          convenienceFeeBps,
          convenienceFeeCapKobo,
        );
      }
    } else {
      // Full payment: school gets 100% of balanceDueKobo; Melo fee goes ON TOP.
      schoolAmountKobo = balanceDueKobo;
      if (meloSaasRemainingKobo > 0) {
        meloSaasFeeKobo = meloSaasRemainingKobo;
        meloConvenienceFeeKobo = 0;
      } else {
        meloSaasFeeKobo = 0;
        meloConvenienceFeeKobo = calculateConvenienceFeeKobo(
          balanceDueKobo,
          convenienceFeeBps,
          convenienceFeeCapKobo,
        );
      }
    }
  } else {
    // Non-tuition or admissions: never charges tuition SaaS fee; applies convenience fee on top.
    schoolAmountKobo = requestedAmountKobo;
    meloSaasFeeKobo = 0;
    meloConvenienceFeeKobo = calculateConvenienceFeeKobo(
      requestedAmountKobo,
      convenienceFeeBps,
      convenienceFeeCapKobo,
    );
  }

  const targetNetKobo = schoolAmountKobo + meloSaasFeeKobo + meloConvenienceFeeKobo;
  const grossAmountKobo =
    currency === "NGN" ? grossUpPaystackLocalNgnKobo(targetNetKobo) : targetNetKobo;
  const estimatedPaystackFeeKobo = grossAmountKobo - targetNetKobo;
  const transactionChargeKobo = meloSaasFeeKobo + meloConvenienceFeeKobo + estimatedPaystackFeeKobo;
  const portalServiceFeeKobo = transactionChargeKobo;

  if (schoolAmountKobo <= 0 || transactionChargeKobo >= grossAmountKobo) {
    throw new Error("School payout must remain positive after portal service fees");
  }

  return {
    routingMode: "mode_b_split",
    isPartialPayment,
    schoolAmountKobo,
    meloSaasFeeKobo,
    meloConvenienceFeeKobo,
    estimatedPaystackFeeKobo,
    portalServiceFeeKobo,
    transactionChargeKobo,
    grossAmountKobo,
    meloSaasRemainingAfterKobo: Math.max(0, meloSaasRemainingKobo - meloSaasFeeKobo),
    invoiceBalanceAfterKobo: balanceDueKobo - schoolAmountKobo,
    minimumPartialPaymentKobo,
  };
}

/**
 * Builds the canonical billing period key for a student's SaaS fee ledger.
 */
export function buildBillingPeriodKey(args: {
  cadence: BillingCadence;
  sessionId: string;
  termId?: string | null;
}): string {
  if (args.cadence === "annually" || !args.termId) {
    return `session:${args.sessionId}`;
  }
  return `term:${args.termId}`;
}

/**
 * Classifies an invoice as `"tuition_invoice"` vs `"non_tuition"` based on its active line items.
 * - Any invoice containing an active `"tuition"` line item (or untagged legacy invoice with no items)
 *   carries the per-student period SaaS fee when unpaid.
 * - Strictly non-tuition invoices (e.g., transport, books, uniform, excursion, levies) carry only
 *   the small convenience fee + processing so families are never billed tuition SaaS on an add-on invoice.
 */
export function classifyInvoiceTransactionKind(
  lineItems: ReadonlyArray<{
    category?: string;
    isOptional?: boolean;
    isSelected?: boolean;
    amount?: number;
  }> | null | undefined,
): "tuition_invoice" | "non_tuition" {
  if (!lineItems || lineItems.length === 0) {
    return "tuition_invoice";
  }
  const activeItems = lineItems.filter(
    (item) => (!item.isOptional || item.isSelected !== false) && (item.amount ?? 0) > 0,
  );
  const candidates = activeItems.length > 0 ? activeItems : lineItems;
  const hasTuition = candidates.some(
    (item) => !item.category || item.category.trim().toLowerCase() === "tuition",
  );
  return hasTuition ? "tuition_invoice" : "non_tuition";
}
