import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { adminPath, adminScopeArgs, resolveAdminReadScope } from "./adminReadScope";
import {
  activityLimit, approvalCountLimit, approvalTitle, confirmedPayments, pendingApprovals, resultReleases, timelineChanges,
} from "./adminHomeActivity";
import {
  activeTermAcademicsPulse,
  activeTermResultHoldCount,
  gateAttendancePulse,
  pendingProfileCorrections,
  pendingStudentTransfers,
  pendingUsageExceptions,
  resolveOptionalDateKey,
  schoolCommsHealthPulse,
} from "./adminHomePulse";
import { listVisibleBranchAuditAlertsHelper } from "./academic/audit";
import { getActiveSession } from "./academic/sessionScope";
import { isActiveEnrolledStudent } from "./academic/studentEnrollmentCounts";
import { nairaToMinor } from "./billingShared";

const notificationArgs = { ...adminScopeArgs, lastVisitedAt: v.optional(v.number()) };
const homeArgs = {
  ...notificationArgs,
  now: v.optional(v.number()),
  dateKey: v.optional(v.string()),
};
const countLimit = 750;
const queueLimit = 10;

function visitTime(lastVisitedAt?: number) {
  if (lastVisitedAt === undefined) return 0;
  if (!Number.isSafeInteger(lastVisitedAt) || lastVisitedAt < 0) {
    throw new ConvexError("Enter a valid last visit time");
  }
  return lastVisitedAt;
}

async function activeStudents(ctx: QueryCtx, schoolId: Id<"schools">) {
  const cached = await ctx.db.query("schoolEnrollmentCounts")
    .withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
  if (cached) return cached.currentStudentCount;
  const rows = await ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(countLimit + 1);
  if (rows.length > countLimit) return null;
  const active = await Promise.all(rows.map(async student =>
    isActiveEnrolledStudent(student, await ctx.db.get("users", student.userId), schoolId)));
  return active.filter(Boolean).length;
}

async function activeClasses(ctx: QueryCtx, schoolId: Id<"schools">) {
  const rows = await ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(countLimit + 1);
  return rows.length > countLimit ? null : rows.filter(row => !row.isArchived).length;
}

async function currentTerm(ctx: QueryCtx, schoolId: Id<"schools">, sessionId: Id<"academicSessions">) {
  const terms = await ctx.db.query("academicTerms").withIndex("by_school_active", q =>
    q.eq("schoolId", schoolId).eq("isActive", true)).take(2);
  return terms.length === 1 && terms[0].sessionId === sessionId && !terms[0].isArchived ? terms[0] : null;
}

async function termCollections(ctx: QueryCtx, term: Doc<"academicTerms">) {
  const invoices = await ctx.db.query("studentInvoices").withIndex("by_school_and_session_term", q =>
    q.eq("schoolId", term.schoolId).eq("sessionId", term.sessionId).eq("termId", term._id)).take(countLimit + 1);
  const scope = { sessionId: term.sessionId, termId: term._id };
  if (invoices.length > countLimit) return { ...scope, status: "limit_reached" as const };
  const totals = new Map<string, { currency: string; expectedMinor: number; collectedMinor: number; unpaidMinor: number }>();
  for (const invoice of invoices) {
    if (invoice.status === "draft" || invoice.status === "cancelled") continue;
    const total = totals.get(invoice.currency) ?? { currency: invoice.currency, expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0 };
    total.expectedMinor += nairaToMinor(invoice.totalAmount);
    total.collectedMinor += nairaToMinor(invoice.amountPaid);
    total.unpaidMinor += nairaToMinor(invoice.balanceDue);
    totals.set(invoice.currency, total);
  }
  return {
    ...scope,
    status: "available" as const,
    totals: [...totals.values()].map(total => ({
      ...total,
      collectionRatePercent:
        total.expectedMinor > 0
          ? Math.round((total.collectedMinor / total.expectedMinor) * 100)
          : null,
    })),
  };
}

async function pendingApplications(ctx: QueryCtx, schoolId: Id<"schools">) {
  const byState = await Promise.all((["submitted", "under_review"] as const).map(state =>
    ctx.db.query("admissionsApplications").withIndex("by_school_and_state_and_updated_at", q =>
      q.eq("schoolId", schoolId).eq("state", state)).order("desc").take(countLimit + 1)));
  return {
    count: byState.some(rows => rows.length > countLimit) ? null : byState[0].length + byState[1].length,
    recent: byState.flatMap(rows => rows.slice(0, queueLimit))
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, queueLimit),
  };
}

export const getAdminHomeSummary = query({
  args: homeArgs,
  handler: async (ctx, args) => {
    const { schoolId } = args;
    const { actor, isSchoolAdmin, can } = await resolveAdminReadScope(ctx, args);
    const since = visitTime(args.lastVisitedAt);
    const canManageClasses = isSchoolAdmin && can("academic.classes.manage");
    const canViewStudents = isSchoolAdmin && can("enrollment.intakes.manage");
    const canViewFinance = Boolean(actor.userId) && can("finance.reports.view");
    const canApprove = Boolean(actor.userId) && can("finance.waivers.approve");
    const canViewReportCards =
      isSchoolAdmin &&
      Boolean(actor.userId) &&
      (can("academic.report_cards.preview") || can("academic.report_cards.publish_final"));
    const canViewAcademics = canManageClasses || canViewReportCards;
    const canViewAudit = can("audit.branch.view");
    const canViewAttendance = canManageClasses || canViewStudents;
    const canViewCommsHealth = can("comms.outbox.view");
    const wantsApplications = Boolean(actor.userId && actor.membershipId && can("enrollment.applications.list"));
    const school = wantsApplications || canViewAttendance
      ? await ctx.db.get("schools", schoolId) : null;
    const canListApplications = wantsApplications && school?.status === "active" && school.features?.admissions === true;
    const session = canViewAcademics || canViewFinance ? await getActiveSession(ctx, schoolId) : null;
    const term = session ? await currentTerm(ctx, schoolId, session._id) : null;
    const attendanceDateKey = canViewAttendance
      ? resolveOptionalDateKey({ dateKey: args.dateKey, now: args.now }, school?.timezone)
      : null;

    const [
      studentCount,
      classes,
      collections,
      resultHoldCount,
      payments,
      approvalPage,
      timeline,
      applications,
      profileCorrections,
      studentTransfers,
      leadershipAlerts,
      usageExceptions,
      academicsPulse,
      commsHealth,
    ] = await Promise.all([
      canViewStudents || canViewAttendance ? activeStudents(ctx, schoolId) : undefined,
      canManageClasses ? activeClasses(ctx, schoolId) : undefined,
      canViewFinance && term ? termCollections(ctx, term) : null,
      canViewFinance && term ? activeTermResultHoldCount(ctx, schoolId, term) : null,
      canViewFinance ? confirmedPayments(ctx, schoolId) : [],
      canApprove ? pendingApprovals(ctx, schoolId, approvalCountLimit + 1, canViewFinance) : null,
      canManageClasses ? timelineChanges(ctx, schoolId, since) : [],
      canListApplications ? pendingApplications(ctx, schoolId) : null,
      canViewStudents ? pendingProfileCorrections(ctx, schoolId, { countLimit, queueLimit }) : null,
      canViewStudents ? pendingStudentTransfers(ctx, schoolId, { countLimit, queueLimit }) : null,
      canViewAudit ? listVisibleBranchAuditAlertsHelper(ctx, schoolId, { countLimit, recentLimit: queueLimit }) : null,
      canViewFinance ? pendingUsageExceptions(ctx, schoolId, { countLimit, queueLimit }) : null,
      canViewReportCards ? activeTermAcademicsPulse(ctx, schoolId, term) : null,
      canViewCommsHealth && args.now !== undefined
        ? schoolCommsHealthPulse(ctx, schoolId, args.now)
        : undefined,
    ]);

    const attendance = canViewAttendance
      ? await gateAttendancePulse(ctx, schoolId, {
          dateKey: attendanceDateKey,
          expectedCount: studentCount ?? null,
        })
      : undefined;

    const setup = canManageClasses && !term ? [{
      kind: "academic_setup" as const, id: session?._id ?? schoolId,
      title: session ? "Set an active term" : "Set an active academic session",
      href: adminPath("sessions-terms"),
    }] : [];
    const approvals = approvalPage?.rows ?? [];
    const approvalCountUnavailable = approvalPage?.scanIncomplete || approvals.length > approvalCountLimit;
    const actionableApprovals = approvals.filter(approval =>
      approval.requestedBy !== actor.userId && (!actor.personId || approval.requestedByPersonId !== actor.personId));
    const approvalQueue = actionableApprovals
      .slice(0, queueLimit).map(approval => ({
        kind: "finance_approval" as const, id: approval._id, title: approvalTitle(approval),
        timestamp: approval.requestedAt, href: `${adminPath("billing-invoices")}?approvalRequestId=${approval._id}`,
      }));
    const admissionsQueue = applications?.recent.map(application => ({
      kind: "admissions_application" as const, id: application._id,
      title: application.state === "submitted" ? "Review submitted application" : "Continue application review",
      subtitle: application.publicId, timestamp: application.updatedAt,
      href: can("enrollment.applications.view_basic")
        ? adminPath("application-review").replace("[publicId]", encodeURIComponent(application.publicId))
        : adminPath("admissions"),
    })) ?? [];
    const leadershipAlertQueue = leadershipAlerts?.recent.map(alert => ({
      kind: "leadership_alert" as const,
      id: alert._id,
      title: alert.title,
      subtitle: alert.tier,
      timestamp: alert.createdAt,
      href: adminPath("audit"),
    })) ?? [];
    const mergedTimedQueue = [
      ...approvalQueue,
      ...admissionsQueue,
      ...(profileCorrections?.items ?? []),
      ...(studentTransfers?.items ?? []),
      ...leadershipAlertQueue,
      ...(usageExceptions?.items ?? []),
    ].sort((a, b) => b.timestamp - a.timestamp);

    const hasAnyQueueAccess =
      canApprove || canListApplications || canViewStudents || canViewAudit || canViewFinance;
    const queueCounts = hasAnyQueueAccess
      ? {
          financeApprovals: canApprove
            ? approvalCountUnavailable
              ? null
              : actionableApprovals.length
            : null,
          admissions: applications ? applications.count : null,
          profileCorrections: profileCorrections ? profileCorrections.count : null,
          studentTransfers: studentTransfers ? studentTransfers.count : null,
          leadershipAlerts: leadershipAlerts ? leadershipAlerts.count : null,
          usageExceptions: usageExceptions ? usageExceptions.count : null,
        }
      : undefined;

    return {
      branchId: schoolId,
      people: canViewStudents ? { activeStudentCount: studentCount ?? null } : undefined,
      academics: canViewAcademics ? {
        activeClassCount: canManageClasses ? (classes ?? null) : null,
        sessionId: session?._id ?? null,
        termId: term?._id ?? null,
        timelineChanges: timeline,
        ...(academicsPulse ?? {}),
      } : undefined,
      finance: canViewFinance || canApprove ? {
        ...(canViewFinance ? {
          collections,
          resultHoldCount,
          recentPayments: payments.filter(payment => payment.timestamp > since),
        } : {}),
        ...(canApprove ? { pendingApprovalCount: approvalCountUnavailable ? null : approvals.length } : {}),
      } : undefined,
      admissions: applications ? { pendingApplicationCount: applications.count } : undefined,
      attendance,
      commsHealth,
      queueCounts,
      decisionQueue: [...setup, ...mergedTimedQueue].slice(0, queueLimit),
    };
  },
});

export const listAdminNotifications = query({
  args: notificationArgs,
  handler: async (ctx, args) => {
    const { schoolId } = args;
    const { actor, isSchoolAdmin, can } = await resolveAdminReadScope(ctx, args);
    const since = visitTime(args.lastVisitedAt);
    const [payments, approvals, releases, timeline] = await Promise.all([
      actor.userId && can("finance.reports.view") ? confirmedPayments(ctx, schoolId) : [],
      actor.userId && can("finance.waivers.approve") ? pendingApprovals(ctx, schoolId, activityLimit, can("finance.reports.view")) : null,
      actor.userId && can("academic.report_cards.preview") ? resultReleases(ctx, schoolId) : [],
      isSchoolAdmin && can("academic.classes.manage") ? timelineChanges(ctx, schoolId, 0) : [],
    ]);
    const approvalEvents = (approvals?.rows ?? []).map(approval => ({
      kind: "finance_approval" as const, id: approval._id, timestamp: approval.requestedAt,
      title: approvalTitle(approval), href: `${adminPath("billing-invoices")}?approvalRequestId=${approval._id}`,
    }));
    return [...payments, ...approvalEvents, ...releases, ...timeline]
      .sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id))
      .slice(0, activityLimit)
      .map(item => ({ ...item, branchId: schoolId, unread: item.timestamp > since }));
  },
});
