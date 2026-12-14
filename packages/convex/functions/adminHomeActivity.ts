import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { formatClassDisplayName } from "@school/shared/name-format";
import { adminPath } from "./adminReadScope";
import { paymentLedgerEntry, receiptStatus } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

export const activityLimit = 20;
export const approvalCountLimit = 100;

export async function pendingApprovals(ctx: QueryCtx, schoolId: Id<"schools">, limit: number, canViewSiblings: boolean) {
  const pending = ctx.db.query("approvalRequests").withIndex("by_school_and_decision", q =>
    q.eq("schoolId", schoolId).eq("decision", undefined)).order("desc");
  if (canViewSiblings) {
    const rows = await pending.take(limit);
    return { rows, scanIncomplete: false };
  }
  // Legacy discounts with no calculation were sibling requests. Filter before taking the page,
  // but bound the scan in case most of this school's pending requests are hidden.
  const page = await pending.filter(q => q.or(q.eq(q.field("kind"), "waiver"),
    q.eq(q.field("reduction.input.calculation.mode"), "fixed"), q.eq(q.field("reduction.input.calculation.mode"), "percentage")))
    .paginate({ cursor: null, numItems: limit, maximumRowsRead: approvalCountLimit * 5 });
  return { rows: page.page, scanIncomplete: !page.isDone };
}

export function approvalTitle(approval: Doc<"approvalRequests">) {
  return approval.kind === "waiver" ? "Fee waiver awaiting approval" : "Discount awaiting approval";
}

export async function confirmedPayments(ctx: QueryCtx, schoolId: Id<"schools">) {
  const payments = await ctx.db.query("billingPayments").withIndex("by_school", q =>
    q.eq("schoolId", schoolId)).order("desc").take(activityLimit * 3);
  const recent = await Promise.all(payments.map(async payment => {
    if (payment.status !== "successful" && payment.status !== "reconciled") return null;
    const [status, invoice, ledger] = await Promise.all([
      receiptStatus(ctx, payment),
      ctx.db.get("studentInvoices", payment.invoiceId),
      paymentLedgerEntry(ctx, payment._id),
    ]);
    if (status === "reversed" || invoice?.schoolId !== schoolId || (ledger && ledger.schoolId !== schoolId)) return null;
    return {
      kind: "payment_confirmed" as const, id: payment._id, timestamp: ledger?.recordedAt ?? payment.createdAt,
      title: "Payment confirmed", amountMinor: ledger?.amountMinor ?? nairaToMinor(payment.amountReceived),
      currency: ledger?.currency ?? invoice.currency, href: `${adminPath("billing-invoices")}?paymentId=${payment._id}`,
    };
  }));
  return recent.filter(item => item !== null).sort((a, b) => b.timestamp - a.timestamp).slice(0, activityLimit);
}

const timelineTitles = {
  session_dates_updated: "Session dates updated",
  term_dates_updated: "Term dates updated",
  term_activated: "Term activated",
  unused_timeline_deleted: "Academic timeline updated",
  production_timeline_repair: "Academic timeline corrected",
} satisfies Record<Doc<"academicTimelineAuditEvents">["eventType"], string>;

export async function timelineChanges(ctx: QueryCtx, schoolId: Id<"schools">, since: number) {
  const events = await ctx.db.query("academicTimelineAuditEvents").withIndex("by_school_and_createdAt", q =>
    q.eq("schoolId", schoolId).gt("createdAt", since)).order("desc").take(activityLimit);
  return events.map(event => ({
    kind: "academic_timeline_changed" as const, id: event._id, timestamp: event.createdAt,
    title: timelineTitles[event.eventType], subtitle: event.entityName, href: adminPath("sessions-terms"),
  }));
}

export async function resultReleases(ctx: QueryCtx, schoolId: Id<"schools">) {
  const rows = await Promise.all((["released", undefined] as const).map(status =>
    ctx.db.query("classResultPublications").withIndex("by_school_and_status", q =>
      q.eq("schoolId", schoolId).eq("status", status)).filter(q => q.neq(q.field("releaseKind"), "midterm_ca")).order("desc").take(activityLimit)));
  const recent = rows.flat().sort((a, b) => b.releasedAt - a.releasedAt).slice(0, activityLimit);
  const releases = await Promise.all(recent.map(async release => {
    const [klass, session, term] = await Promise.all([
      ctx.db.get("classes", release.classId),
      ctx.db.get("academicSessions", release.sessionId),
      ctx.db.get("academicTerms", release.termId),
    ]);
    if (klass?.schoolId !== schoolId || klass.isArchived || session?.schoolId !== schoolId || session.isArchived ||
      term?.schoolId !== schoolId || term.isArchived || term.sessionId !== session._id) return null;
    const params = new URLSearchParams({ schoolId, classId: klass._id, sessionId: session._id, termId: term._id });
    return {
      kind: "results_released" as const, id: release._id, timestamp: release.releasedAt,
      title: "Class results released", subtitle: formatClassDisplayName(klass),
      href: `${adminPath("report-card-release")}?${params}`,
    };
  }));
  return releases.filter(item => item !== null);
}
