import { ConvexError, v } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "../../_generated/server";
import { isMaintenanceReplay, makeReviewToken, recordMaintenanceBatch } from "../platform/auditMaintenance";
import { DIRECT_REFUND_LEG_LIMIT, findDirectMeloSettlement, matchesDirectMeloSettlement, readDirectRefundEvidence } from "./directMeloRefundEvidence";

const targetValidator = v.union(
  v.object({ kind: v.literal("scan"), cursor: v.union(v.string(), v.null()) }),
  v.object({ kind: v.literal("period"), billingPeriodKey: v.string(), providerMode: v.union(v.literal("test"), v.literal("live")) }),
  v.object({ kind: v.literal("unscoped"), paymentId: v.id("platformSchoolPayments") }),
);
const argsValidator = v.object({ schoolId: v.id("schools"), target: targetValidator });
const OPERATION = "direct_melo_refunds";
const PERIOD_PAYMENT_LIMIT = 500;

type PaymentState = { refundedKobo: number; status: Doc<"platformSchoolPayments">["status"] };
type PaymentReview = {
  paymentId: Doc<"platformSchoolPayments">["_id"];
  billingPeriodKey: string | null;
  providerMode: "test" | "live";
  before: PaymentState;
  blocked: string | null;
  legCount: number;
  duplicateLegCount: number;
  correction?: PaymentState & { reversedAt: number | null };
};

async function reviewPayment(ctx: QueryCtx, payment: Doc<"platformSchoolPayments">, budget?: { remaining: number }): Promise<PaymentReview> {
  const { settlement, ambiguous } = await findDirectMeloSettlement(ctx, payment.schoolId, payment.reference);
  const before = { refundedKobo: payment.refundedAmountKobo ?? 0, status: payment.status };
  const base = { paymentId: payment._id, billingPeriodKey: payment.billingPeriodKey ?? null,
    providerMode: payment.providerMode ?? "test", before } as const;
  if (!Number.isSafeInteger(payment.amountKobo) || payment.amountKobo <= 0 || ambiguous ||
    (settlement && !matchesDirectMeloSettlement(settlement, payment))) {
    return { ...base, blocked: "settlement_mismatch", legCount: 0, duplicateLegCount: 0 } as const;
  }
  if (!settlement) {
    return { ...base, blocked: before.refundedKobo !== 0 || payment.status === "reversed" ? "missing_evidence" : null,
      legCount: 0, duplicateLegCount: 0 } as const;
  }
  const history = await readDirectRefundEvidence(ctx, settlement, budget);
  const { legCount, duplicateLegCount, refundedKobo, lastReversalAt } = history;
  const status = refundedKobo >= payment.amountKobo ? "reversed" : payment.status === "reversed" && payment.paidAt !== undefined
    ? "paid" : payment.status;
  const blocked = !history.complete ? "leg_budget_exhausted" : history.conflictingEvidence ? "conflicting_evidence" :
    status === "reversed" && refundedKobo < payment.amountKobo ? "unknown_prior_status" : null;
  const drift = refundedKobo !== before.refundedKobo || status !== before.status;
  return { ...base, blocked, legCount, duplicateLegCount,
    ...(drift && !blocked ? { correction: { refundedKobo, status, reversedAt: status === "reversed" ? payment.reversedAt ?? lastReversalAt : null } } : {}) };
}

const isFlagged = (row: PaymentReview) => row.blocked || row.legCount >= 100 || row.duplicateLegCount > 0 || row.correction;

async function reviewDirectRefunds(ctx: QueryCtx, args: typeof argsValidator.type) {
  const { schoolId, target } = args;
  if (!await ctx.db.get(schoolId)) throw new ConvexError("School not found");
  if (target.kind === "scan") {
    const page = await ctx.db.query("platformSchoolPayments")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .paginate({ cursor: target.cursor, numItems: 3 });
    const payments: PaymentReview[] = [];
    for (const payment of page.page) {
      if (payment.provider === "paystack") payments.push(await reviewPayment(ctx, payment));
    }
    const periods = page.page.flatMap((payment) => payment.billingPeriodKey ? [{ billingPeriodKey: payment.billingPeriodKey,
      providerMode: payment.providerMode ?? (payment.provider === "bank_transfer" ? "live" : "test") }] : []);
    return { totalScanned: page.page.length, payments: payments.filter(isFlagged), periods,
      nextCursor: page.continueCursor, isDone: page.isDone, blocked: null, aggregate: null, reviewToken: null };
  }
  if (target.kind === "unscoped") {
    const payment = await ctx.db.get(target.paymentId);
    if (!payment || payment.schoolId !== schoolId || payment.provider !== "paystack" || payment.billingPeriodKey) {
      throw new ConvexError("Unscoped direct Melo payment not found");
    }
    const review = await reviewPayment(ctx, payment);
    // Legacy unscoped paid rows may have been included in more than one historical baseline.
    const blocked = review.blocked ?? (review.correction && (payment.status === "paid" || payment.paidAt !== undefined)
      ? "unscoped_paid_credit_requires_review" : null);
    return { totalScanned: 1, payments: [review], nextCursor: null, isDone: true, blocked, aggregate: null,
      reviewToken: blocked ? null : await makeReviewToken([args, review]) };
  }

  const { billingPeriodKey, providerMode } = target;
  if (!billingPeriodKey.trim() || billingPeriodKey.length > 200) throw new ConvexError("Invalid billing period key");
  const inMode = (p: Doc<"platformSchoolPayments">) => (p.providerMode ?? (p.provider === "bank_transfer" ? "live" : "test")) === providerMode;
  // A legacy unscoped credit may have been included in a period's opening baseline.
  const [unscopedPaid, unscopedReversed] = await Promise.all((["paid", "reversed"] as const).map((status) =>
    ctx.db.query("platformSchoolPayments").withIndex("by_school_and_status_and_period",
      (q) => q.eq("schoolId", schoolId).eq("status", status).eq("billingPeriodKey", undefined)).take(PERIOD_PAYMENT_LIMIT + 1)));
  const aggregate = await ctx.db.query("schoolReceivablesPeriodAggregates")
    .withIndex("by_school_and_period_and_mode", (q) => q.eq("schoolId", schoolId).eq("billingPeriodKey", billingPeriodKey)
      .eq("providerMode", providerMode)).unique();
  let blocked: string | null = unscopedPaid.length > PERIOD_PAYMENT_LIMIT || unscopedReversed.length > PERIOD_PAYMENT_LIMIT ||
    unscopedPaid.some(inMode) || unscopedReversed.some((row) => row.paidAt !== undefined && inMode(row))
    ? "unscoped_paid_credit_requires_review" : null;
  let totalScanned = 0;
  let expectedKobo = 0;
  const payments: PaymentReview[] = [];
  const budget = { remaining: DIRECT_REFUND_LEG_LIMIT };
  for (const status of ["pending", "paid", "failed", "reversed"] as const) {
    const rows = await ctx.db.query("platformSchoolPayments").withIndex("by_school_and_status_and_period",
      (q) => q.eq("schoolId", schoolId).eq("status", status).eq("billingPeriodKey", billingPeriodKey))
      .take(PERIOD_PAYMENT_LIMIT - totalScanned + 1);
    if (totalScanned + rows.length > PERIOD_PAYMENT_LIMIT) { blocked = "payment_budget_exhausted"; break; }
    totalScanned += rows.length;
    for (const payment of rows.filter(inMode)) {
      const review = payment.provider === "paystack" ? await reviewPayment(ctx, payment, budget) : null;
      if (review && isFlagged(review)) payments.push(review);
      if (review?.blocked) blocked ??= review.blocked;
      if ((review?.correction?.status ?? payment.status) === "paid") {
        expectedKobo += Math.max(0, payment.amountKobo - (review?.correction?.refundedKobo ?? payment.refundedAmountKobo ?? 0));
      }
    }
  }
  if (!Number.isSafeInteger(expectedKobo)) blocked ??= "invalid_credit_total";
  if (!aggregate && expectedKobo !== 0) blocked ??= "missing_aggregate";
  const aggregateReview = { aggregateId: aggregate?._id ?? null, beforeKobo: aggregate?.directPaymentsPaidKobo ?? null,
    expectedKobo: blocked ? null : expectedKobo };
  return { totalScanned, payments, nextCursor: null, isDone: true, blocked, aggregate: aggregateReview,
    reviewToken: blocked ? null : await makeReviewToken([args, payments, aggregateReview]) };
}

// Internal only: operator access is the deployment's authenticated CLI/dashboard, not a school role.
export const previewDirectMeloRefundReconciliation = internalQuery({ args: argsValidator.fields, handler: reviewDirectRefunds });

export const reconcileDirectMeloRefundEvidence = internalMutation({
  args: argsValidator.extend({ confirmation: v.literal("APPLY_DIRECT_MELO_REFUND_REPAIR"), idempotencyKey: v.string(), reviewToken: v.string() }).fields,
  handler: async (ctx, { schoolId, target, idempotencyKey, reviewToken }) => {
    const batch = { schoolId, idempotencyKey, reviewToken };
    if (await isMaintenanceReplay(ctx, OPERATION, batch)) return { replayed: true, paymentsCorrected: 0, aggregateCorrected: false };
    if (target.kind === "scan") throw new ConvexError("Review the affected billing period or unscoped payment before applying");
    const review = await reviewDirectRefunds(ctx, { schoolId, target });
    if (review.blocked || review.reviewToken !== reviewToken) throw new ConvexError("The review changed or could not establish complete totals. Run the preview again.");
    let paymentsCorrected = 0;
    const now = Date.now();
    for (const { paymentId, correction } of review.payments) {
      if (!correction) continue;
      await ctx.db.patch("platformSchoolPayments", paymentId, { refundedAmountKobo: correction.refundedKobo,
        status: correction.status, reversedAt: correction.reversedAt ?? undefined, updatedAt: now });
      paymentsCorrected++;
    }
    let aggregateCorrected = false;
    const aggregate = review.aggregate;
    if (aggregate?.aggregateId && aggregate.expectedKobo !== null && aggregate.expectedKobo !== aggregate.beforeKobo) {
      await ctx.db.patch("schoolReceivablesPeriodAggregates", aggregate.aggregateId, { directPaymentsPaidKobo: aggregate.expectedKobo, updatedAt: now });
      aggregateCorrected = true;
    }
    await recordMaintenanceBatch(ctx, OPERATION, batch, "commercial",
      `Corrected ${paymentsCorrected} direct Melo payment projections and ${Number(aggregateCorrected)} period aggregate. Evidence legs were preserved.`,
      aggregateCorrected ? `Direct paid kobo ${aggregate?.beforeKobo} → ${aggregate?.expectedKobo}` : undefined);
    return { replayed: false, paymentsCorrected, aggregateCorrected };
  },
});
