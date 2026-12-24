import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { nairaToMinor } from "./billingShared";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";
import { boundedRows, pageCursor, pageOptions, period, type McpArgs, type McpReadContext } from "./agentMcpReadSupport";

function invoiceTotals(rows: Doc<"studentInvoices">[]) {
  const totals = new Map<string, { currency: string; invoiceCount: number; billedAmountMinor: number; paidAmountMinor: number; balanceAmountMinor: number }>();
  for (const invoice of rows) {
    if (invoice.status === "draft" || invoice.status === "cancelled") continue;
    const currency = invoice.currency.toUpperCase();
    const entry = totals.get(currency) ?? { currency, invoiceCount: 0, billedAmountMinor: 0, paidAmountMinor: 0, balanceAmountMinor: 0 };
    entry.invoiceCount++;
    entry.billedAmountMinor += nairaToMinor(invoice.totalAmount);
    entry.paidAmountMinor += nairaToMinor(invoice.amountPaid);
    entry.balanceAmountMinor += nairaToMinor(invoice.balanceDue);
    if (![entry.billedAmountMinor, entry.paidAmountMinor, entry.balanceAmountMinor].every(Number.isSafeInteger))
      throw new Error("Invoice totals exceed the supported range");
    totals.set(currency, entry);
  }
  return [...totals.values()];
}

export async function currentStudentFees(ctx: QueryCtx, actor: McpReadContext, student: Doc<"students">) {
  const { schoolId } = actor;
  if (!actor.scopes.includes("finance") || !actor.effectiveCapabilities.includes("finance.reports.view") ||
      !await isSchoolModuleEnabledForSchool(ctx, schoolId, "billing")) return {};
  const { session, term } = await period(ctx, schoolId, {}, true);
  if (!session || !term) return { currentTermFees: null };
  const invoices = await boundedRows(ctx.db.query("studentInvoices")
    .withIndex("by_student", (q) => q.eq("studentId", student._id)), 200);
  return { currentTermFees: { sessionId: session._id, termId: term._id, complete: invoices.complete,
    totals: invoices.complete ? invoiceTotals(invoices.rows.filter((row) => row.schoolId === schoolId && row.sessionId === session._id && row.termId === term._id)) : null } };
}

export async function listFeePlans(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs) {
  const { session, term } = await period(ctx, schoolId, args, true);
  if (!session) return { sessionId: null, termId: null, applications: [], nextCursor: null };
  // Plans are reusable templates. Their applications, not the templates, carry the academic period.
  const page = await ctx.db.query("feePlanApplications").withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .filter((q) => term ? q.and(q.eq(q.field("sessionId"), session._id), q.eq(q.field("termId"), term._id))
      : q.eq(q.field("sessionId"), session._id)).paginate(pageOptions(args));
  const applications = await Promise.all(page.page.map(async (application) => {
    const [plan, klass, appliedTerm] = await Promise.all([
      ctx.db.get(application.feePlanId), ctx.db.get(application.classId), term ?? ctx.db.get(application.termId),
    ]);
    if (!plan || plan.schoolId !== schoolId || !klass || klass.schoolId !== schoolId ||
        appliedTerm?.schoolId !== schoolId || appliedTerm.sessionId !== session._id) return null;
    return { applicationId: application._id, termId: appliedTerm._id, classId: klass._id, feePlanId: plan._id, name: plan.name,
      active: plan.isActive, currency: plan.currency, items: plan.lineItems.slice(0, 100)
        .map(({ label, amount, category, isOptional }) => ({ label, amountMinor: nairaToMinor(amount), category, optional: isOptional ?? false })),
      itemsComplete: plan.lineItems.length <= 100,
    };
  }));
  return { sessionId: session._id, termId: term?._id ?? null, applications: applications.filter((row) => row !== null), nextCursor: pageCursor(page) };
}

export async function listBillingSummary(ctx: QueryCtx, { schoolId }: McpReadContext, args: McpArgs) {
  const { session, term } = await period(ctx, schoolId, args, true);
  if (!session || !term) return { sessionId: session?._id ?? null, termId: null, pageTotals: [], completeTerm: false, nextCursor: null };
  const rows = await ctx.db.query("studentInvoices").withIndex("by_school_and_session_term", (q) =>
    q.eq("schoolId", schoolId).eq("sessionId", session._id).eq("termId", term._id)).paginate(pageOptions(args, 50));
  return { sessionId: session._id, termId: term._id, pageTotals: invoiceTotals(rows.page),
    completeTerm: rows.isDone && !args.cursor, nextCursor: pageCursor(rows) };
}

export async function listPendingApprovals(ctx: QueryCtx, actor: McpReadContext, args: McpArgs) {
  const canSeeDiscounts = actor.effectiveCapabilities.includes("finance.reports.view");
  const pending = ctx.db.query("approvalRequests").withIndex("by_school_and_decision", (q) =>
    q.eq("schoolId", actor.schoolId).eq("decision", undefined));
  const rows = await (canSeeDiscounts ? pending : pending.filter((q) => q.or(q.eq(q.field("kind"), "waiver"),
    q.eq(q.field("reduction.input.calculation.mode"), "fixed"),
    q.eq(q.field("reduction.input.calculation.mode"), "percentage")))).order("desc").paginate(pageOptions(args));
  // This read-scope tool intentionally omits amounts, invoice IDs and free-text reasons.
  return { approvals: rows.page.map((row) => ({ approvalId: row._id, kind: row.kind, requestedAt: row.requestedAt })), nextCursor: pageCursor(rows) };
}
