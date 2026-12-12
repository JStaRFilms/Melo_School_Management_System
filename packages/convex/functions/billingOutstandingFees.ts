import { ConvexError, v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { financeActor, financeBatchSize, financeInvoice } from "./billingFinanceAccess";
import { invoiceVersion, requirePositiveMinor } from "./billingLedger";
import { activeBillingProviderMode, nairaToMinor } from "./billingShared";
import { resolvePortalStudentContext } from "./academic/portalIdentity";
import { requireSchoolModule } from "./foundation/moduleAccess";
import { oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import { computeInvoiceSplitPricingContext, resolveEffectiveSchoolRouting } from "./academic/splitBilling";
import { buildBillingPeriodKey, classifyInvoiceTransactionKind, type BillingCadence } from "./foundation/splitPricing";

const reviewArgs = v.object({
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  amountMinor: v.number(),
});
const allocationArgs = reviewArgs.extend({ billingPeriodKey: v.optional(v.string()),
  transactionKind: v.optional(v.union(v.literal("tuition_invoice"), v.literal("non_tuition"))) });
type ReviewArgs = Infer<typeof allocationArgs>;

async function readUnpaidFees(ctx: QueryCtx, args: Pick<ReviewArgs, "schoolId" | "invoiceId">) {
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
    Number(a.period._id === anchorTerm._id && !a.invoice.manualOutstandingFee) - Number(b.period._id === anchorTerm._id && !b.invoice.manualOutstandingFee) ||
    a.invoice.dueDate - b.invoice.dueDate ||
    a.invoice.issuedAt - b.invoice.issuedAt || a.invoice._id.localeCompare(b.invoice._id));

  if (!eligible.some(row => row.invoice._id === anchor._id)) throw new ConvexError("Choose a bill with an unpaid balance");
  if (eligible.length > financeBatchSize) throw new ConvexError("There are too many unpaid bills to review together");
  const orderedPeriods = [...new Map(eligible.map(row => [row.period._id, row.period])).values()].sort((a, b) => a.startDate - b.startDate);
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

export async function quoteOldestFirstCheckout(ctx: QueryCtx, args: Infer<typeof reviewArgs>) {
  requirePositiveMinor(args.amountMinor);
  const fees = await readUnpaidFees(ctx, args);
  const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  if (routing.routingMode !== "mode_b_split") return { review: await allocateFees(fees, args.amountMinor), checkout: null, history: fees.history };

  const oldest = fees.eligible[0].invoice;
  const billingPeriodKey = periodFor(oldest, routing.billingCadence);
  const transactionKind = classifyInvoiceTransactionKind(oldest.lineItems);
  // Tuition and other fees use different existing pricing rules. Stop at the first change in kind, without skipping any bill.
  const pricedBills = firstPricedBills(fees, billingPeriodKey, transactionKind);
  const balanceDueKobo = pricedBills.reduce((sum, row) => sum + row.balanceMinor, 0);
  const requestedAmountKobo = Math.min(args.amountMinor, balanceDueKobo);
  const mode = await activeBillingProviderMode(ctx, args.schoolId);
  let pricing: Awaited<ReturnType<typeof computeInvoiceSplitPricingContext>>;
  try {
    pricing = await computeInvoiceSplitPricingContext(ctx, { schoolId: args.schoolId, studentId: oldest.studentId,
      sessionId: oldest.sessionId, termId: oldest.termId, currency: oldest.currency, balanceDueKobo, requestedAmountKobo, mode, transactionKind });
  } catch (error) {
    if (!(error instanceof Error) || error instanceof ConvexError) throw error;
    throw new ConvexError(error.message);
  }
  if (pricing.breakdown.isPartialPayment && !pricing.allowPartialPayments) throw new ConvexError("Partial online payments are not enabled for this school");
  const review = await allocateFees(fees, pricing.breakdown.schoolAmountKobo, billingPeriodKey, transactionKind);
  return { review, checkout: { invoiceId: oldest._id, bookingSessionId: oldest.sessionId, bookingTermId: oldest.termId,
    termName: fees.eligible[0].period.name, sessionName: fees.eligible[0].sessionName, mode, billingPeriodKey, transactionKind,
    pricing, requestedAmountKobo }, history: fees.history };
}

export async function familyOldestFirstQuote(ctx: QueryCtx, args: Pick<ReviewArgs, "invoiceId" | "amountMinor">) {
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
  const token = new TextEncoder().encode(JSON.stringify([review.reviewedVersion, args.amountMinor, checkout.invoiceId, checkout.billingPeriodKey,
    checkout.mode, checkout.transactionKind, checkout.pricing.subaccountCode, checkout.pricing.meloSaasTargetKobo, checkout.pricing.breakdown]));
  const confirmation = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", token)), byte => byte.toString(16).padStart(2, "0")).join("");
  return { review, checkout, history, confirmation, school, guardianId: access.userId, canStart: Boolean(oldestFirstPaymentsEnabled() &&
    settings?.allowOnlinePayments && settings.preferredProvider === "paystack" && checkout.pricing.subaccountCode) };
}

export const previewOwnOldestFirstCheckout = query({
  args: reviewArgs.pick("invoiceId", "amountMinor"),
  handler: async (ctx, args) => {
    const { review, checkout, confirmation, canStart } = await familyOldestFirstQuote(ctx, args);
    const { breakdown } = checkout.pricing;
    return { ...review, confirmation, canStart, feeMinor: breakdown.portalServiceFeeKobo, grossMinor: breakdown.grossAmountKobo,
      periodLabel: checkout.billingPeriodKey.startsWith("session:") ? checkout.sessionName : `${checkout.termName} · ${checkout.sessionName}` };
  },
});

export const previewOldestFirstCheckout = query({
  args: reviewArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const { review, checkout } = await quoteOldestFirstCheckout(ctx, args);
    if (!checkout) return { ...review, checkout: null };
    const { breakdown } = checkout.pricing;
    return { ...review, checkout: { sessionName: checkout.sessionName, termName: checkout.termName,
      annually: checkout.billingPeriodKey.startsWith("session:"), requestedMinor: checkout.requestedAmountKobo,
      feeMinor: breakdown.portalServiceFeeKobo, grossMinor: breakdown.grossAmountKobo } };
  },
});

export const previewOldestFirstPayment = query({
  args: reviewArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return reviewOldestFirstPayment(ctx, args);
  },
});
