import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { nairaToMinor } from "./billingShared";

// The policy dates in Finance are calendar days in West Africa Time (UTC+1).
export function clearanceDateTimestamp(date: string) {
  return Date.parse(`${date}T00:00:00+01:00`);
}

export function clearanceMilestones(policy: Doc<"feeClearancePolicies"> | null, asOf: number) {
  const schedule = policy?.enabled ? policy.milestones : [];
  const nextIndex = schedule.findIndex(milestone => clearanceDateTimestamp(milestone.effectiveOn) > asOf);
  return {
    current: (nextIndex < 0 ? schedule.at(-1) : schedule[nextIndex - 1]) ?? null,
    next: schedule[nextIndex] ?? null,
  };
}

export function latestClearancePolicy(ctx: QueryCtx, schoolId: Id<"schools">, termId: Id<"academicTerms">) {
  return ctx.db.query("feeClearancePolicies").withIndex("by_school_term_version", q =>
    q.eq("schoolId", schoolId).eq("termId", termId)).order("desc").first();
}

export async function activeGateClearancePolicy(ctx: QueryCtx, schoolId: Id<"schools">) {
  const terms = await ctx.db.query("academicTerms").withIndex("by_school_active", q =>
    q.eq("schoolId", schoolId).eq("isActive", true)).take(2);
  if (terms.length !== 1 || terms[0].isArchived) return null;
  const term = terms[0];
  const session = await ctx.db.get(term.sessionId);
  return session?.schoolId === schoolId && session.isActive && !session.isArchived
    ? latestClearancePolicy(ctx, schoolId, term._id) : null;
}

export function evaluateClearance(invoices: Doc<"studentInvoices">[], minimumPercent: number) {
  const totals = new Map<string, { billed: number; paid: number }>();
  for (const invoice of invoices) {
    if (invoice.status === "draft" || invoice.status === "cancelled" || invoice.manualOutstandingFee) continue;
    const currency = invoice.currency.trim().toUpperCase();
    const total = totals.get(currency) ?? { billed: 0, paid: 0 };
    try {
      total.billed += nairaToMinor(invoice.totalAmount);
      total.paid += nairaToMinor(invoice.amountPaid);
    } catch {
      // A malformed legacy amount needs review, not a failed attendance write.
      return minimumPercent > 0 ? "hold" : "cleared";
    }
    totals.set(currency, total);
  }
  let hasFees = false;
  for (const { billed, paid } of totals.values()) {
    if (billed <= 0) continue;
    hasFees = true;
    if (minimumPercent > 0 && (!Number.isSafeInteger(billed) || !Number.isSafeInteger(paid) ||
        BigInt(paid) * BigInt(100) < BigInt(billed) * BigInt(minimumPercent))) return "hold";
  }
  return hasFees ? "cleared" : "exempt";
}

export async function gateEntryStatusForStudent(ctx: QueryCtx, student: Doc<"students">,
  policy: Doc<"feeClearancePolicies"> | null, asOf: number) {
  const { current } = clearanceMilestones(policy, asOf);
  if (!policy || !current || current.minimumPercent === 0) return "cleared";
  // Read only the ledger's invoice projection, never payment or sponsor records.
  const invoices = await ctx.db.query("studentInvoices")
    .withIndex("by_student", q => q.eq("studentId", student._id)).order("desc").take(101);
  // An incomplete history cannot establish clearance. Attendance can still be recorded.
  if (invoices.length > 100) return "hold";
  const eligible = invoices.filter(invoice => invoice.schoolId === student.schoolId && invoice.termId === policy.termId);
  return evaluateClearance(eligible, current.minimumPercent) === "hold" ? "hold" : "cleared";
}
