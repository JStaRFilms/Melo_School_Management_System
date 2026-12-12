import { ConvexError, v, type Infer } from "convex/values";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { financeActor, financeBatchSize, financeInvoice } from "./billingFinanceAccess";
import { invoiceVersion, requirePositiveMinor } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const reviewArgs = v.object({
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  amountMinor: v.number(),
});
type ReviewArgs = Infer<typeof reviewArgs>;

export async function reviewOldestFirstPayment(ctx: QueryCtx, args: ReviewArgs) {
  requirePositiveMinor(args.amountMinor);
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

  const totalBeforeMinor = eligible.reduce((total, row) => total + row.balanceMinor, 0);
  if (!Number.isSafeInteger(totalBeforeMinor)) throw new ConvexError("The total unpaid fees are outside the supported range");
  let remainingMinor = args.amountMinor;
  const rows = eligible.map(({ invoice, period, sessionName, balanceMinor }) => {
    const appliedMinor = Math.min(balanceMinor, remainingMinor);
    remainingMinor -= appliedMinor;
    return { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, sessionId: invoice.sessionId, termId: invoice.termId,
      sessionName, termName: period.name, dueDate: invoice.dueDate,
      manuallyRecorded: Boolean(invoice.manualOutstandingFee),
      group: period._id === anchorTerm._id && !invoice.manualOutstandingFee ? "current" as const : "outstanding" as const,
      beforeMinor: balanceMinor, appliedMinor, afterMinor: balanceMinor - appliedMinor };
  });
  if (remainingMinor > 0) throw new ConvexError("This payment exceeds the unpaid fees in the review");
  // Bind even untouched rows, so a change elsewhere in the reviewed set invalidates the plan.
  const reviewed = JSON.stringify([args.schoolId, anchor.studentId, anchor.currency, anchor._id, args.amountMinor,
    eligible.map(({ invoice, period }, i) => [rows[i], invoiceVersion(invoice), invoice.issuedAt, period.startDate, period.endDate])]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reviewed));
  return { studentId: student._id, sessionId: anchor.sessionId, termId: anchor.termId, currency: anchor.currency, amountMinor: args.amountMinor, totalBeforeMinor, totalAfterMinor: totalBeforeMinor - args.amountMinor, rows,
    reviewedVersion: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") };
}

export const readOldestFirstReview = internalQuery({ args: reviewArgs, handler: reviewOldestFirstPayment });

export const previewOldestFirstPayment = query({
  args: reviewArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return reviewOldestFirstPayment(ctx, args);
  },
});
