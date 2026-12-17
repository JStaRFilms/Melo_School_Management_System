import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { financeActor, financeBatchSize, financeInvoice } from "./billingFinanceAccess";
import { invoiceVersion, matchesPortalCheckoutPeriod, requirePositiveMinor, unmatchedBySettlement } from "./billingLedger";
import { activeBillingProviderMode, nairaToMinor, oldestFirstAttemptScope } from "./billingShared";
import { resolvePortalStudentContext } from "./academic/portalIdentity";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import {
  getSubaccountForMode,
  loadStudentPeriodSaasState,
  resolveEffectiveSchoolRouting,
  type computeInvoiceSplitPricingContext,
  type SplitPeriodAllocationInput,
} from "./academic/splitBilling";
import {
  buildBillingPeriodKey,
  calculateConvenienceFeeKobo,
  calculateSplitPricing,
  classifyInvoiceTransactionKind,
  computeMinimumPartialPaymentKobo,
  grossUpPaystackLocalNgnKobo,
  MIN_PARTIAL_PAYMENT_KOBO,
  type BillingCadence,
} from "./foundation/splitPricing";

const reviewArgs = v.object({
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  amountMinor: v.number(),
});
const quoteArgs = v.object({
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  amountMinor: v.optional(v.number()),
});
const allocationArgs = reviewArgs.extend({ billingPeriodKey: v.optional(v.string()),
  transactionKind: v.optional(v.union(v.literal("tuition_invoice"), v.literal("non_tuition"))),
  verifiedRecovery: v.optional(v.literal(true)) });
type ReviewArgs = Infer<typeof allocationArgs>;
type QuoteArgs = Infer<typeof quoteArgs>;

async function readUnpaidFees(ctx: QueryCtx, args: Pick<ReviewArgs, "schoolId" | "invoiceId" | "verifiedRecovery">) {
  const anchor = await financeInvoice(ctx, args.schoolId, args.invoiceId);
  const student = await ctx.db.get("students", anchor.studentId);
  if (student?.schoolId !== args.schoolId) throw new ConvexError("Student not found for this school");
  // Read the complete bounded history. Taking just the first open bills could hide older debt.
  const invoices = await ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", anchor.studentId)).take(101);
  if (invoices.length > 100) throw new ConvexError("This student's invoice history is too large to review here");
  const issued = invoices.filter(invoice => invoice.schoolId === args.schoolId && invoice.currency === anchor.currency &&
    invoice.status !== "draft" && invoice.status !== "cancelled" && invoice.revokedAt == null);
  const periods = new Map((await Promise.all([...new Set(issued.map(invoice => invoice.termId))].map(async id =>
    [id, await ctx.db.get("academicTerms", id)] as const))));
  const anchorTerm = periods.get(anchor.termId);
  if (!anchorTerm || !issued.some(invoice => invoice._id === anchor._id)) throw new ConvexError("Choose an issued bill");
  const sessions = new Map((await Promise.all([...new Set(issued.map(invoice => invoice.sessionId))].map(async id =>
    [id, await ctx.db.get("academicSessions", id)] as const))));

  const eligible = issued.flatMap(invoice => {
    if (invoice.balanceDue === 0 && (invoice.status === "paid" || invoice.status === "waived")) return [];
    const period = periods.get(invoice.termId);
    const session = sessions.get(invoice.sessionId);
    if (period?.schoolId !== args.schoolId || period.sessionId !== invoice.sessionId ||
        session?.schoolId !== args.schoolId || !Number.isSafeInteger(period.startDate) ||
        !Number.isSafeInteger(period.endDate) || period.endDate <= period.startDate) {
      throw new ConvexError("Review the school term on each unpaid bill before allocating a payment");
    }
    if (period._id !== anchorTerm._id && period.startDate >= anchorTerm.endDate) return [];
    const balanceMinor = nairaToMinor(invoice.balanceDue);
    const paidMinor = nairaToMinor(invoice.amountPaid);
    const totalMinor = nairaToMinor(invoice.totalAmount);
    if (balanceMinor <= 0 || paidMinor < 0 || invoice.status === "paid" || invoice.status === "waived" ||
        totalMinor - paidMinor !== balanceMinor ||
        nairaToMinor(invoice.subtotal) - nairaToMinor(invoice.waiverAmount) - nairaToMinor(invoice.discountAmount) !== totalMinor) {
      throw new ConvexError("Review inconsistent invoice balances before allocating a payment");
    }
    if (!invoice.invoiceNumber || !Number.isSafeInteger(invoice.dueDate) || !Number.isFinite(new Date(invoice.dueDate).getTime()) ||
        !Number.isSafeInteger(invoice.issuedAt)) {
      throw new ConvexError("Review the reference and dates on each unpaid bill");
    }
    return [{ invoice, period, sessionName: session.name, balanceMinor }];
  }).sort((a, b) => a.period.startDate - b.period.startDate ||
    a.invoice.dueDate - b.invoice.dueDate ||
    a.invoice.issuedAt - b.invoice.issuedAt || a.invoice._id.localeCompare(b.invoice._id));

  const paidCutoff = args.verifiedRecovery && anchor.status === "paid" && anchor.balanceDue === 0 &&
    anchorTerm.schoolId === args.schoolId && anchorTerm.sessionId === anchor.sessionId && sessions.get(anchor.sessionId)?.schoolId === args.schoolId &&
    Number.isSafeInteger(anchorTerm.startDate) && Number.isSafeInteger(anchorTerm.endDate) && anchorTerm.startDate < anchorTerm.endDate;
  if (!eligible.length || (!paidCutoff && !eligible.some(row => row.invoice._id === anchor._id))) {
    throw new ConvexError("Choose a bill with an unpaid balance");
  }
  if (eligible.length > financeBatchSize) throw new ConvexError("There are too many unpaid bills to review together");
  const orderedPeriods = [...new Map([anchorTerm, ...eligible.map(row => row.period)].map(period => [period._id, period])).values()].sort((a, b) => a.startDate - b.startDate);
  if (new Set(eligible.map(row => row.invoice.invoiceNumber)).size !== eligible.length ||
      orderedPeriods.some((period, i) => orderedPeriods[i - 1]?.endDate > period.startDate)) {
    throw new ConvexError("Review duplicate references or overlapping terms before allocating a payment");
  }

  return { anchor, anchorTerm, eligible, history: invoices.filter(invoice => invoice.schoolId === args.schoolId) };
}

function periodFor(invoice: Doc<"studentInvoices">, cadence: BillingCadence) {
  return buildBillingPeriodKey({ cadence, sessionId: invoice.sessionId, termId: invoice.termId });
}

function firstPricedBills(fees: Awaited<ReturnType<typeof readUnpaidFees>>, billingPeriodKey: string, transactionKind: NonNullable<ReviewArgs["transactionKind"]>) {
  const cadence = billingPeriodKey.startsWith("session:") ? "annually" : "termly";
  const stop = fees.eligible.findIndex(({ invoice }) => periodFor(invoice, cadence) !== billingPeriodKey ||
    classifyInvoiceTransactionKind(invoice.lineItems) !== transactionKind);
  return stop < 0 ? fees.eligible : fees.eligible.slice(0, stop);
}

type EligibleBill = Awaited<ReturnType<typeof readUnpaidFees>>["eligible"][number];
type PricedBucket = {
  billingPeriodKey: string;
  transactionKind: "tuition_invoice" | "non_tuition";
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  sessionName: string;
  termName: string;
  bills: EligibleBill[];
  balanceMinor: number;
};

function groupPricingBuckets(eligible: EligibleBill[], cadence: BillingCadence): PricedBucket[] {
  const buckets: PricedBucket[] = [];
  for (const row of eligible) {
    const billingPeriodKey = periodFor(row.invoice, cadence);
    const transactionKind = classifyInvoiceTransactionKind(row.invoice.lineItems);
    const previous = buckets[buckets.length - 1];
    if (previous && previous.billingPeriodKey === billingPeriodKey && previous.transactionKind === transactionKind) {
      previous.bills.push(row);
      previous.balanceMinor += row.balanceMinor;
    } else {
      buckets.push({
        billingPeriodKey,
        transactionKind,
        sessionId: row.invoice.sessionId,
        termId: row.invoice.termId,
        sessionName: row.sessionName,
        termName: row.period.name,
        bills: [row],
        balanceMinor: row.balanceMinor,
      });
    }
  }
  return buckets;
}

function computeOldestFirstPartialPolicy(args: {
  buckets: PricedBucket[];
  totalPayableMinor: number;
  routingAllowPartial: boolean;
  initialSaasRemainingByPeriod: Map<string, number>;
}): { allowPartialPayments: boolean; minimumPartialMinor: number | null } {
  if (!args.routingAllowPartial || !args.buckets.length) {
    return { allowPartialPayments: false, minimumPartialMinor: null };
  }
  const first = args.buckets[0];
  const { invoice, balanceMinor } = first.bills[0];
  const policy = oldestFirstInvoicePolicy(invoice, args.routingAllowPartial);
  const saasRemaining = first.transactionKind === "tuition_invoice"
    ? args.initialSaasRemainingByPeriod.get(first.billingPeriodKey) ?? 0 : 0;
  const splitMinimum = first.transactionKind === "tuition_invoice"
    ? computeMinimumPartialPaymentKobo({
        balanceDueKobo: first.balanceMinor, meloSaasRemainingKobo: saasRemaining, routingMode: "mode_b_split",
      })
    : MIN_PARTIAL_PAYMENT_KOBO;
  let minimum = balanceMinor;
  if (policy.allowPartialPayments && splitMinimum !== null) {
    const invoiceMinimum = Math.max(MIN_PARTIAL_PAYMENT_KOBO, policy.firstPaymentMinMinor ?? 0);
    let requestedMinimum = invoiceMinimum;
    if (first.bills.length > 1 && saasRemaining > 0 && saasRemaining < first.balanceMinor) {
      // Invert the rounded SaaS deduction so the amount applied to the bill meets its minimum.
      const bucketBalance = BigInt(first.balanceMinor);
      const schoolShare = bucketBalance - BigInt(saasRemaining);
      requestedMinimum = Number((BigInt(invoiceMinimum) * bucketBalance - (bucketBalance - BigInt(1)) / BigInt(2) + schoolShare - BigInt(1)) / schoolShare);
    }
    minimum = Math.min(balanceMinor, Math.max(splitMinimum, requestedMinimum));
  }
  return minimum < args.totalPayableMinor
    ? { allowPartialPayments: true, minimumPartialMinor: minimum }
    : { allowPartialPayments: false, minimumPartialMinor: null };
}

function oldestFirstInvoicePolicy(invoice: Doc<"studentInvoices">, routingAllowPartial: boolean) {
  return {
    allowPartialPayments: routingAllowPartial && invoice.allowPartialPayments !== false,
    firstPaymentMinMinor: nairaToMinor(invoice.amountPaid) === 0 ? invoice.firstPaymentMinMinor : undefined,
  };
}

async function allocateFees(fees: Awaited<ReturnType<typeof readUnpaidFees>>, amountMinor: number,
  billingPeriodKey?: string, transactionKind?: ReviewArgs["transactionKind"]) {
  requirePositiveMinor(amountMinor);
  const { anchor, anchorTerm, eligible } = fees;
  const pricedBills = billingPeriodKey && transactionKind ? firstPricedBills(fees, billingPeriodKey, transactionKind) : eligible;
  if (billingPeriodKey && (!transactionKind || !pricedBills.length)) {
    throw new ConvexError("The oldest unpaid fees changed. Review the fees again");
  }
  const totalBeforeMinor = eligible.reduce((total, row) => total + row.balanceMinor, 0);
  if (!Number.isSafeInteger(totalBeforeMinor)) throw new ConvexError("The total unpaid fees are outside the supported range");
  let remainingMinor = amountMinor;
  const rows = eligible.map(({ invoice, period, sessionName, balanceMinor }, i) => {
    const appliedMinor = i < pricedBills.length ? Math.min(balanceMinor, remainingMinor) : 0;
    remainingMinor -= appliedMinor;
    return { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, sessionId: invoice.sessionId, termId: invoice.termId,
      sessionName, termName: period.name, dueDate: invoice.dueDate,
      manuallyRecorded: Boolean(invoice.manualOutstandingFee),
      group: period._id === anchorTerm._id && !invoice.manualOutstandingFee ? "current" as const : "outstanding" as const,
      beforeMinor: balanceMinor, appliedMinor, afterMinor: balanceMinor - appliedMinor };
  });
  if (remainingMinor > 0) throw new ConvexError(billingPeriodKey ? "This payment exceeds the unpaid fees in the oldest billing period" : "This payment exceeds the unpaid fees in the review");
  // Bind even untouched rows, so a change elsewhere in the reviewed set invalidates the plan.
  const reviewed = JSON.stringify([anchor.schoolId, anchor.studentId, anchor.currency, anchor._id, amountMinor,
    eligible.map(({ invoice, period }, i) => [rows[i], invoiceVersion(invoice), invoice.issuedAt, period.startDate, period.endDate]),
    ...(billingPeriodKey ? [billingPeriodKey, transactionKind] : [])]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reviewed));
  return { studentId: anchor.studentId, sessionId: anchor.sessionId, termId: anchor.termId, currency: anchor.currency, amountMinor,
    totalBeforeMinor, totalAfterMinor: totalBeforeMinor - amountMinor, rows,
    reviewedVersion: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") };
}

export async function reviewOldestFirstPayment(ctx: QueryCtx, args: ReviewArgs) {
  requirePositiveMinor(args.amountMinor);
  return allocateFees(await readUnpaidFees(ctx, args), args.amountMinor, args.billingPeriodKey, args.transactionKind);
}

export const readOldestFirstReview = internalQuery({ args: allocationArgs, handler: reviewOldestFirstPayment });

export async function quoteOldestFirstCheckout(ctx: QueryCtx, args: QuoteArgs) {
  if (args.amountMinor !== undefined) requirePositiveMinor(args.amountMinor);
  const fees = await readUnpaidFees(ctx, args);
  const totalPayableMinor = fees.eligible.reduce((sum, row) => sum + row.balanceMinor, 0);
  if (!Number.isSafeInteger(totalPayableMinor)) {
    throw new ConvexError("The total unpaid fees are outside the supported range");
  }
  const requestedAmountKobo = args.amountMinor ?? totalPayableMinor;
  if (requestedAmountKobo > totalPayableMinor) {
    throw new ConvexError("Payment amount cannot exceed the total unpaid balance");
  }

  const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  if (routing.routingMode !== "mode_b_split") {
    return { review: await allocateFees(fees, requestedAmountKobo), checkout: null, history: fees.history };
  }

  const oldest = fees.eligible[0].invoice;
  const mode = await activeBillingProviderMode(ctx, args.schoolId);
  const buckets = groupPricingBuckets(fees.eligible, routing.billingCadence);
  const uniquePeriodKeys = [...new Set(buckets.map(bucket => bucket.billingPeriodKey))];
  const periodStates = await Promise.all(
    uniquePeriodKeys.map(async billingPeriodKey => [
      billingPeriodKey,
      await loadStudentPeriodSaasState(ctx, {
        schoolId: args.schoolId,
        studentId: oldest.studentId,
        billingPeriodKey,
        providerMode: mode,
        routing,
      }),
    ] as const),
  );
  const saasTargetByPeriod = new Map<string, number>();
  const initialSaasRemainingByPeriod = new Map<string, number>();
  const remainingSaasByPeriod = new Map<string, number>();
  for (const [key, state] of periodStates) {
    saasTargetByPeriod.set(key, state.meloSaasTargetKobo);
    initialSaasRemainingByPeriod.set(key, state.meloSaasRemainingKobo);
    remainingSaasByPeriod.set(key, state.meloSaasRemainingKobo);
  }
  const partialPolicy = computeOldestFirstPartialPolicy({
    buckets,
    totalPayableMinor,
    routingAllowPartial: routing.allowPartialPayments,
    initialSaasRemainingByPeriod,
  });

  let remainingBudgetKobo = requestedAmountKobo;
  let totalSchoolAmountKobo = 0;
  let totalMeloSaasFeeKobo = 0;
  let convenienceBaseKobo = 0;
  let anyBucketPartial = false;
  const saasChargedInPeriod = new Set<string>();
  const touchedBuckets: PricedBucket[] = [];
  const periodMap = new Map<string, SplitPeriodAllocationInput>();

  for (const bucket of buckets) {
    if (remainingBudgetKobo <= 0) break;
    const bucketRequestedKobo = Math.min(remainingBudgetKobo, bucket.balanceMinor);
    remainingBudgetKobo -= bucketRequestedKobo;
    const isBucketPartial = bucketRequestedKobo < bucket.balanceMinor;
    if (isBucketPartial && !routing.allowPartialPayments) {
      throw new ConvexError("Partial online payments are not enabled for this school");
    }
    const meloSaasRemainingKobo = remainingSaasByPeriod.get(bucket.billingPeriodKey) ?? 0;
    const alreadyChargedSaasInPeriod = saasChargedInPeriod.has(bucket.billingPeriodKey);
    const singleBill = bucket.bills.length === 1 ? bucket.bills[0].invoice : undefined;
    const invoicePolicy = singleBill ? oldestFirstInvoicePolicy(singleBill, routing.allowPartialPayments) : undefined;
    // Once the first bill is covered, collect any remaining SaaS fee on top, as for a full bill.
    // This lets the allocation land on invoice boundaries instead of deducting SaaS from a full bill.
    const pricingBalanceKobo = bucketRequestedKobo >= bucket.bills[0].balanceMinor
      ? bucketRequestedKobo : bucket.balanceMinor;

    let bucketBreakdown: ReturnType<typeof calculateSplitPricing>;
    try {
      bucketBreakdown = calculateSplitPricing({
        routingMode: "mode_b_split",
        transactionKind: bucket.transactionKind,
        balanceDueKobo: pricingBalanceKobo,
        requestedAmountKobo: bucketRequestedKobo,
        meloSaasRemainingKobo,
        convenienceFeeBps: 0,
        convenienceFeeCapKobo: 0,
        currency: oldest.currency,
        invoicePolicy,
      });
    } catch (error) {
      if (!(error instanceof Error) || error instanceof ConvexError) throw error;
      throw new ConvexError(singleBill && buckets.length > 1 ? `${singleBill.invoiceNumber}: ${error.message}` : error.message);
    }

    const bucketSchoolAmountKobo = bucketBreakdown.schoolAmountKobo;
    const bucketMeloSaasFeeKobo = bucketBreakdown.meloSaasFeeKobo;
    remainingSaasByPeriod.set(bucket.billingPeriodKey, Math.max(0, meloSaasRemainingKobo - bucketMeloSaasFeeKobo));
    if (bucketMeloSaasFeeKobo > 0) {
      saasChargedInPeriod.add(bucket.billingPeriodKey);
    }
    if (
      bucket.transactionKind === "non_tuition" ||
      (bucket.transactionKind === "tuition_invoice" && meloSaasRemainingKobo === 0 && !alreadyChargedSaasInPeriod)
    ) {
      convenienceBaseKobo += bucketSchoolAmountKobo;
    }

    totalSchoolAmountKobo += bucketSchoolAmountKobo;
    totalMeloSaasFeeKobo += bucketMeloSaasFeeKobo;
    if (isBucketPartial) anyBucketPartial = true;
    touchedBuckets.push(bucket);

    const existingPeriod = periodMap.get(bucket.billingPeriodKey);
    if (existingPeriod) {
      existingPeriod.schoolAmountKobo += bucketSchoolAmountKobo;
      existingPeriod.meloSaasFeeKobo += bucketMeloSaasFeeKobo;
    } else {
      periodMap.set(bucket.billingPeriodKey, {
        billingPeriodKey: bucket.billingPeriodKey,
        sessionId: bucket.sessionId,
        ...(routing.billingCadence === "termly" ? { termId: bucket.termId } : {}),
        cadence: routing.billingCadence,
        targetKobo: saasTargetByPeriod.get(bucket.billingPeriodKey) ?? routing.saasFeePerStudentKobo,
        schoolAmountKobo: bucketSchoolAmountKobo,
        meloSaasFeeKobo: bucketMeloSaasFeeKobo,
      });
    }
  }

  const totalMeloConvenienceFeeKobo = calculateConvenienceFeeKobo(
    convenienceBaseKobo,
    routing.convenienceFeeBps,
    routing.convenienceFeeCapKobo,
  );
  const targetNetKobo = totalSchoolAmountKobo + totalMeloSaasFeeKobo + totalMeloConvenienceFeeKobo;
  const grossAmountKobo =
    oldest.currency.toUpperCase() === "NGN" ? grossUpPaystackLocalNgnKobo(targetNetKobo) : targetNetKobo;
  const estimatedPaystackFeeKobo = grossAmountKobo - targetNetKobo;
  const transactionChargeKobo = totalMeloSaasFeeKobo + totalMeloConvenienceFeeKobo + estimatedPaystackFeeKobo;
  const portalServiceFeeKobo = transactionChargeKobo;
  if (totalSchoolAmountKobo <= 0 || transactionChargeKobo >= grossAmountKobo) {
    throw new ConvexError("School payout must remain positive after portal service fees");
  }

  const review = await allocateFees(fees, totalSchoolAmountKobo);
  const rowByInvoiceId = new Map(review.rows.map(row => [row.invoiceId, row]));
  for (const bucket of touchedBuckets) {
    if (bucket.bills.length <= 1) continue;
    for (const { invoice } of bucket.bills) {
      const row = rowByInvoiceId.get(invoice._id);
      if (!row?.appliedMinor || row.afterMinor === 0) continue;
      try {
        // Aggregate checkout fees do not count toward the amount applied to an individual bill.
        calculateSplitPricing({
          routingMode: "mode_a_direct",
          transactionKind: bucket.transactionKind,
          balanceDueKobo: row.beforeMinor,
          requestedAmountKobo: row.appliedMinor,
          currency: invoice.currency,
          meloSaasRemainingKobo: 0,
          invoicePolicy: oldestFirstInvoicePolicy(invoice, routing.allowPartialPayments),
        });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        throw new ConvexError(`${invoice.invoiceNumber}: ${error.message}`);
      }
    }
  }

  const oldestBucket = touchedBuckets[0];
  const coveredPeriodLabels: string[] = [];
  const seenPeriodKeys = new Set<string>();
  for (const bucket of touchedBuckets) {
    if (seenPeriodKeys.has(bucket.billingPeriodKey)) continue;
    seenPeriodKeys.add(bucket.billingPeriodKey);
    coveredPeriodLabels.push(
      routing.billingCadence === "annually" ? bucket.sessionName : `${bucket.termName} · ${bucket.sessionName}`,
    );
  }
  const periodLabel = coveredPeriodLabels.join(", ");
  const periodAllocations = [...periodMap.values()];
  const oldestPeriodTarget = saasTargetByPeriod.get(oldestBucket.billingPeriodKey) ?? routing.saasFeePerStudentKobo;
  const oldestPeriodRemainingBefore = initialSaasRemainingByPeriod.get(oldestBucket.billingPeriodKey) ?? 0;
  const oldestPeriodSaasCharged = periodMap.get(oldestBucket.billingPeriodKey)?.meloSaasFeeKobo ?? 0;

  const pricing: Awaited<ReturnType<typeof computeInvoiceSplitPricingContext>> = {
    routingMode: "mode_b_split",
    billingCadence: routing.billingCadence,
    billingPeriodKey: oldestBucket.billingPeriodKey,
    subaccountCode: getSubaccountForMode(routing, mode),
    allowPartialPayments: partialPolicy.allowPartialPayments,
    convenienceFeeBps: routing.convenienceFeeBps,
    convenienceFeeCapKobo: routing.convenienceFeeCapKobo,
    meloSaasTargetKobo: oldestPeriodTarget,
    meloSaasRemainingKobo: oldestPeriodRemainingBefore,
    requestedAmountKobo,
    transactionKind: oldestBucket.transactionKind,
    breakdown: {
      routingMode: "mode_b_split",
      isPartialPayment: anyBucketPartial,
      schoolAmountKobo: totalSchoolAmountKobo,
      meloSaasFeeKobo: totalMeloSaasFeeKobo,
      meloConvenienceFeeKobo: totalMeloConvenienceFeeKobo,
      estimatedPaystackFeeKobo,
      portalServiceFeeKobo,
      transactionChargeKobo,
      grossAmountKobo,
      meloSaasRemainingAfterKobo: Math.max(0, oldestPeriodRemainingBefore - oldestPeriodSaasCharged),
      invoiceBalanceAfterKobo: review.totalAfterMinor,
      minimumPartialPaymentKobo: partialPolicy.minimumPartialMinor,
    },
  };

  return {
    review,
    checkout: {
      invoiceId: oldest._id,
      bookingSessionId: oldest.sessionId,
      bookingTermId: oldest.termId,
      termName: fees.eligible[0].period.name,
      sessionName: fees.eligible[0].sessionName,
      mode,
      billingPeriodKey: oldestBucket.billingPeriodKey,
      transactionKind: oldestBucket.transactionKind,
      pricing,
      requestedAmountKobo,
      totalPayableMinor,
      allowPartialPayments: partialPolicy.allowPartialPayments,
      minimumPartialMinor: partialPolicy.minimumPartialMinor,
      periodLabel,
      coveredPeriodLabels,
      periodAllocations,
    },
    history: fees.history,
  };
}

export async function familyOldestFirstQuote(ctx: QueryCtx, args: Pick<QuoteArgs, "invoiceId" | "amountMinor">) {
  const invoice = await ctx.db.get("studentInvoices", args.invoiceId);
  if (!invoice) throw new ConvexError("Bill not found");
  const access = await resolvePortalStudentContext(ctx, { studentId: invoice.studentId });
  if (access.role !== "parent" || access.schoolId !== invoice.schoolId) throw new ConvexError("Bill not found");
  await requireSchoolModule(ctx, access.schoolId, "billing", "familyPortal", "collectionsV2");
  const school = await ctx.db.get("schools", access.schoolId);
  if (school?.status !== "active") throw new ConvexError("School not available");
  const { review, checkout, history } = await quoteOldestFirstCheckout(ctx, { ...args, schoolId: access.schoolId });
  if (!checkout) throw new ConvexError("This payment review is not available for this school");
  const settings = await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", access.schoolId)).unique();
  const token = new TextEncoder().encode(JSON.stringify([review.reviewedVersion, checkout.requestedAmountKobo, checkout.invoiceId, checkout.billingPeriodKey,
    checkout.mode, checkout.transactionKind, checkout.pricing.subaccountCode, checkout.pricing.meloSaasTargetKobo, checkout.pricing.breakdown, checkout.periodAllocations]));
  const confirmation = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", token)), byte => byte.toString(16).padStart(2, "0")).join("");
  return { review, checkout, history, confirmation, school, guardianId: access.userId, canStart: Boolean(oldestFirstPaymentsEnabled() &&
    settings?.allowOnlinePayments && settings.preferredProvider === "paystack" && checkout.pricing.subaccountCode) };
}

export async function resumableOldestFirstCheckout(ctx: QueryCtx, attempt: Doc<"billingPaymentAttempts">, guardianId: Doc<"users">["_id"]) {
  const frozen = attempt.oldestFirstReview;
  if (!oldestFirstPaymentsEnabled() || !frozen || frozen.guardianId !== guardianId || attempt.checkoutOrigin !== "family_portal" ||
      attempt.provider !== "paystack" || attempt.routingMode !== "mode_b_split" || !attempt.providerMode || !attempt.authorizationUrl ||
      attempt.gatewayReference !== attempt.reference || attempt.paymentId || !attempt.grossAmountKobo ||
      attempt.grossAmountKobo !== nairaToMinor(attempt.amount) || attempt.schoolAmountKobo !== frozen.amountMinor ||
      (attempt.status !== "link_generated" && attempt.status !== "awaiting_payer_return" && attempt.status !== "manual_attention_needed")) return null;
  const [invoice, transfer, event, settings, reversal] = await Promise.all([
    ctx.db.get("studentInvoices", attempt.invoiceId), unmatchedBySettlement(ctx, attempt.schoolId, "paystack", attempt.providerMode, attempt.reference),
    attempt.gatewayEventId ? ctx.db.get("paymentGatewayEvents", attempt.gatewayEventId) : null,
    ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", attempt.schoolId)).unique(),
    ctx.db.query("pendingSettlementReversals").withIndex("by_school_and_ref", q =>
      q.eq("schoolId", attempt.schoolId).eq("transactionRef", attempt.reference))
      .filter(q => q.eq(q.field("providerMode"), attempt.providerMode)).first(),
  ]);
  if (transfer || reversal || !invoice || !settings?.allowOnlinePayments || settings.preferredProvider !== "paystack" ||
      (settings.paymentProviderMode ?? "test") !== attempt.providerMode || invoice.schoolId !== attempt.schoolId || invoice.studentId !== frozen.studentId ||
      invoice.currency !== attempt.currency || !await matchesPortalCheckoutPeriod(ctx, attempt, invoice)) return null;
  // An authenticated non-success observation is not proof of expiry, but does not invalidate the original link.
  if (attempt.gatewayEventId && (!event?.signatureValid || event.verificationStatus !== "ignored" || !event.eventType.startsWith("payment.") ||
      event.eventType === "payment.success" || event.schoolId !== attempt.schoolId || event.provider !== "paystack" ||
      event.providerMode !== attempt.providerMode || event.reference !== attempt.reference)) return null;
  try {
    await requireSchoolModule(ctx, attempt.schoolId, "billing", "familyPortal", "collectionsV2");
    const review = await reviewOldestFirstPayment(ctx, oldestFirstAttemptScope(attempt));
    if (review.reviewedVersion !== frozen.reviewedVersion) return null;
    const url = new URL(attempt.authorizationUrl);
    if (url.origin !== "https://checkout.paystack.com" || url.username || url.password) return null;
    return { authorizationUrl: url.href, grossMinor: attempt.grossAmountKobo };
  } catch (error) {
    if (error instanceof ConvexError || error instanceof TypeError) return null;
    throw error;
  }
}

export const previewOwnOldestFirstCheckout = query({
  args: quoteArgs.pick("invoiceId", "amountMinor"),
  handler: async (ctx, args) => {
    const { review, checkout, confirmation, canStart } = await familyOldestFirstQuote(ctx, args);
    const { breakdown } = checkout.pricing;
    return {
      ...review,
      confirmation,
      canStart,
      requestedMinor: checkout.requestedAmountKobo,
      totalPayableMinor: checkout.totalPayableMinor,
      allowPartialPayments: checkout.allowPartialPayments,
      minimumPartialMinor: checkout.minimumPartialMinor,
      isPartialPayment: breakdown.isPartialPayment,
      feeMinor: breakdown.portalServiceFeeKobo,
      grossMinor: breakdown.grossAmountKobo,
      periodLabel: checkout.periodLabel,
      coveredPeriods: checkout.coveredPeriodLabels,
    };
  },
});

export const previewOldestFirstCheckout = query({
  args: quoteArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const { review, checkout } = await quoteOldestFirstCheckout(ctx, args);
    if (!checkout) return { ...review, checkout: null };
    const { breakdown } = checkout.pricing;
    return {
      ...review,
      checkout: {
        sessionName: checkout.sessionName,
        termName: checkout.termName,
        periodLabel: checkout.periodLabel,
        coveredPeriods: checkout.coveredPeriodLabels,
        annually: checkout.billingPeriodKey.startsWith("session:"),
        requestedMinor: checkout.requestedAmountKobo,
        totalPayableMinor: checkout.totalPayableMinor,
        allowPartialPayments: checkout.allowPartialPayments,
        minimumPartialMinor: checkout.minimumPartialMinor,
        feeMinor: breakdown.portalServiceFeeKobo,
        grossMinor: breakdown.grossAmountKobo,
      },
    };
  },
});

export const previewOldestFirstPayment = query({
  args: reviewArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return reviewOldestFirstPayment(ctx, args);
  },
});
