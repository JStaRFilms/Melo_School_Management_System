import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { payrollPayeeKind, payrollReviewDecision } from "../schema/v2Payroll";
import { checkedInteger, checkSchoolDay, finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

const requirePayrollAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["payroll"], ...capabilities);
import { checkMonth, operatingExpenseVoidImpact, postOperatingExpense, postOperatingExpenseVoid } from "./opsFinance";

const manage = "finance.payroll.manage";
const approve = "finance.payroll.approve";
const key = { idempotencyKey: v.string() };
const submission = { ...scope, payeeUserId: v.id("users"), payeeKind: payrollPayeeKind, periodStartDay: v.string(),
  periodEndDay: v.string(), amountMinor: v.number(), currency: v.literal("NGN"), reason: v.string() };
const target = { ...scope, obligationId: v.id("payrollObligations"), expectedVersion: v.number() };
const review = { ...target, decision: payrollReviewDecision, reason: v.string() };
const reversal = { ...target, reason: v.string() };

type Obligation = Doc<"payrollObligations">;
type Target = { schoolId: Id<"schools">; obligationId: Id<"payrollObligations">; expectedVersion: number };
type Actor = Awaited<ReturnType<typeof requirePayrollAccess>>;

async function getPayee(ctx: ReadCtx, { schoolId, payeeUserId, payeeKind }: Pick<Obligation, "schoolId" | "payeeUserId" | "payeeKind">) {
  const payee = await ctx.db.get(payeeUserId);
  if (!payee || payee.schoolId !== schoolId || (payee.role !== "staff" && payee.role !== "teacher" && payee.role !== "admin") ||
      (payeeKind === "bus_driver" && payee.role !== "staff")) throw new ConvexError("Choose a staff record in this school for this payment type.");
  return payee;
}

async function submitImpact(ctx: ReadCtx, args: Pick<Obligation, "schoolId" | "payeeUserId" | "payeeKind" | "periodStartDay" | "periodEndDay" | "amountMinor" | "currency" | "reason">) {
  const { schoolId, payeeUserId, payeeKind, periodStartDay, periodEndDay, amountMinor, currency } = args;
  checkSchoolDay(periodStartDay);
  checkSchoolDay(periodEndDay);
  const monthKey = periodStartDay.slice(0, 7);
  if (periodEndDay < periodStartDay || periodEndDay.slice(0, 7) !== monthKey) throw new ConvexError("Choose a pay period within one month.");
  checkedInteger(amountMinor, "Amount in kobo", 1);
  const reason = requiredText(args.reason, "Payroll reason", 500);
  const payee = await getPayee(ctx, args);
  const previous = await ctx.db.query("payrollObligations").withIndex("by_school_and_payee_user_id_and_month_key", (q) =>
    q.eq("schoolId", schoolId).eq("payeeUserId", payeeUserId).eq("monthKey", monthKey)).take(101);
  if (previous.length > 100) throw new ConvexError("There are too many payroll records for this worker and month. Review them before continuing.");
  const conflicts = previous.filter((row) => row.cancelledAt === undefined && row.decision?.kind !== "reject" && !row.reversal &&
    row.periodStartDay <= periodEndDay && row.periodEndDay >= periodStartDay).map((row) => row._id);
  // Snapshot recorded absences as review context, not as rules for calculating pay.
  let teacherAbsenceDays: string[] | undefined;
  if (payee.role === "teacher") {
    const days = Array.from({ length: Number(periodEndDay.slice(-2)) - Number(periodStartDay.slice(-2)) + 1 }, (_, index) =>
      `${monthKey}-${String(Number(periodStartDay.slice(-2)) + index).padStart(2, "0")}`);
    const rows = await Promise.all(days.map((day) => ctx.db.query("teacherAbsenceDays").withIndex("by_school_and_day_and_teacher_id", (q) =>
      q.eq("schoolId", schoolId).eq("day", day).eq("teacherId", payeeUserId)).unique()));
    teacherAbsenceDays = rows.flatMap((row) => row?.absent ? [row.day] : []);
  }
  return { fields: { schoolId, payeeUserId, payeeKind, periodStartDay, periodEndDay, monthKey, amountMinor, currency, reason, teacherAbsenceDays }, conflicts };
}

export const previewSubmitObligation = query({
  args: submission,
  handler: async (ctx, args) => {
    await requirePayrollAccess(ctx, args, manage);
    return submitImpact(ctx, args);
  },
});

export const submitObligation = mutation({
  args: { ...submission, ...key },
  handler: async (ctx, args) => {
    const actor = await requirePayrollAccess(ctx, args, manage);
    const op = await startOperation(ctx, actor, "payrollObligations", "payroll.submit", args);
    if (op.resultId) return { obligationId: op.resultId, replayed: true };
    const { fields, conflicts } = await submitImpact(ctx, args);
    if (conflicts.length) throw new ConvexError("This worker already has a payroll obligation that overlaps the pay period.");
    const obligationId = await ctx.db.insert("payrollObligations", { ...fields, submittedByPersonId: actor.personId, version: 1 });
    await finishOperation(ctx, actor, op, "payrollObligations", obligationId, "finance", "payroll.submit", "Submitted a payroll obligation for review.");
    return { obligationId, replayed: false };
  },
});

async function getObligation(ctx: ReadCtx, args: Target) {
  const row = await ctx.db.get(args.obligationId);
  if (!row || row.schoolId !== args.schoolId) throw new ConvexError("Payroll obligation not found in this school.");
  if (row.version !== args.expectedVersion) throw new ConvexError("The payroll obligation changed. Review it again before saving.");
  return row;
}

async function reviewImpact(ctx: ReadCtx, actor: Actor, args: Target & { decision: "approve" | "reject"; reason: string }) {
  const obligation = await getObligation(ctx, args);
  if (obligation.submittedByPersonId === actor.personId) throw new ConvexError("Another reviewer must review this payroll obligation.");
  if (obligation.cancelledAt !== undefined || obligation.decision) throw new ConvexError("This obligation is no longer waiting for review.");
  if (args.decision === "approve") await getPayee(ctx, obligation);
  return { obligation, reason: requiredText(args.reason, "Review reason", 500), decision: args.decision,
    expenseChangeMinor: args.decision === "approve" ? obligation.amountMinor : 0 };
}

export const previewReviewObligation = query({
  args: review,
  handler: async (ctx, args) => reviewImpact(ctx, await requirePayrollAccess(ctx, args, approve), args),
});

export const reviewObligation = mutation({
  args: { ...review, ...key },
  handler: async (ctx, args) => {
    const actor = await requirePayrollAccess(ctx, args, approve);
    const op = await startOperation(ctx, actor, "payrollObligations", "payroll.review", args);
    if (op.resultId) return { obligationId: op.resultId, replayed: true };
    const { obligation, reason, decision, expenseChangeMinor } = await reviewImpact(ctx, actor, args);
    const expenseEntryId = decision === "approve" ? await postOperatingExpense(ctx, actor, op.key, {
      monthKey: obligation.monthKey, category: "staff", amountMinor: expenseChangeMinor, description: "Approved payroll obligation", source: "payroll",
    }) : undefined;
    await ctx.db.patch(obligation._id, { decision: { kind: decision, reason, at: Date.now(), actorPersonId: actor.personId, expenseEntryId }, version: obligation.version + 1 });
    await finishOperation(ctx, actor, op, "payrollObligations", obligation._id, "finance", "payroll.review",
      decision === "approve" ? "Approved and booked a payroll obligation." : "Rejected a payroll obligation.");
    return { obligationId: obligation._id, replayed: false };
  },
});

async function cancelImpact(ctx: ReadCtx, actor: Actor, args: Target) {
  const row = await getObligation(ctx, args);
  if (row.submittedByPersonId !== actor.personId || row.cancelledAt !== undefined || row.decision) {
    throw new ConvexError("Only the submitter can withdraw this obligation before review.");
  }
  return row;
}

export const previewWithdrawObligation = query({
  args: target,
  handler: async (ctx, args) => cancelImpact(ctx, await requirePayrollAccess(ctx, args, manage), args),
});

export const withdrawObligation = mutation({
  args: { ...target, ...key },
  handler: async (ctx, args) => {
    const actor = await requirePayrollAccess(ctx, args, manage);
    const op = await startOperation(ctx, actor, "payrollObligations", "payroll.withdraw", args);
    if (op.resultId) return { obligationId: op.resultId, replayed: true };
    const row = await cancelImpact(ctx, actor, args);
    await ctx.db.patch(row._id, { cancelledAt: Date.now(), version: row.version + 1 });
    await finishOperation(ctx, actor, op, "payrollObligations", row._id, "finance", "payroll.withdraw", "Withdrew an unreviewed payroll obligation.");
    return { obligationId: row._id, replayed: false };
  },
});

async function reverseImpact(ctx: ReadCtx, args: Target & { reason: string }) {
  const obligation = await getObligation(ctx, args);
  const entryId = obligation.decision?.expenseEntryId;
  if (obligation.decision?.kind !== "approve" || !entryId || obligation.reversal) throw new ConvexError("Choose an approved payroll obligation that has not been reversed.");
  return { obligation, reason: requiredText(args.reason, "Reversal reason", 500), entryId };
}

export const previewReverseObligation = query({
  args: reversal,
  handler: async (ctx, args) => {
    await requirePayrollAccess(ctx, args, approve);
    const { obligation, reason, entryId } = await reverseImpact(ctx, args);
    const { entry, voidEntryId } = await operatingExpenseVoidImpact(ctx, { schoolId: args.schoolId, entryId, reason, source: "payroll" });
    if (voidEntryId) throw new ConvexError("This payroll expense has already been reversed.");
    return { obligation, expenseChangeMinor: -entry.amountMinor };
  },
});

export const reverseObligation = mutation({
  args: { ...reversal, ...key },
  handler: async (ctx, args) => {
    const actor = await requirePayrollAccess(ctx, args, approve);
    const op = await startOperation(ctx, actor, "payrollObligations", "payroll.reverse", args);
    if (op.resultId) return { obligationId: op.resultId, replayed: true };
    const { obligation, reason, entryId } = await reverseImpact(ctx, args);
    const expenseEntryId = await postOperatingExpenseVoid(ctx, actor, op.key, {
      entryId, reason: "Reversed payroll obligation", source: "payroll",
    });
    await ctx.db.patch(obligation._id, { reversal: { reason, expenseEntryId, at: Date.now(), actorPersonId: actor.personId }, version: obligation.version + 1 });
    await finishOperation(ctx, actor, op, "payrollObligations", obligation._id, "finance", "payroll.reverse", "Reversed a booked payroll obligation.");
    return { obligationId: obligation._id, replayed: false };
  },
});

export const listObligations = query({
  args: { ...scope, monthKey: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requirePayrollAccess(ctx, args, manage, approve);
    checkMonth(args.monthKey);
    const result = await ctx.db.query("payrollObligations").withIndex("by_school_and_month_key", (q) =>
      q.eq("schoolId", args.schoolId).eq("monthKey", args.monthKey)).order("desc")
      .paginate({ ...args.paginationOpts, maximumRowsRead: 100 });
    return { ...result, page: await Promise.all(result.page.map(async (row) => {
      const staff = await ctx.db.get(row.payeeUserId);
      return { ...row, payeeName: staff?.schoolId === args.schoolId ? staff.name : null };
    })) };
  },
});

// Payroll managers may not have access to the general staff directory.
export const searchPayees = query({
  args: { ...scope, name: v.string(), payeeKind: payrollPayeeKind },
  handler: async (ctx, args) => {
    await requirePayrollAccess(ctx, args, manage);
    const name = args.name.trim();
    if (name.length < 2 || name.length > 100 || !/[\p{L}\p{N}]/u.test(name)) return [];
    const { page: staff } = await ctx.db.query("users").withSearchIndex("search_name_and_school", (q) =>
      q.search("name", name).eq("schoolId", args.schoolId))
      .filter(q => q.and(
        q.neq(q.field("isArchived"), true),
        q.neq(q.field("employmentStatus"), "departed"),
        args.payeeKind === "bus_driver" ? q.eq(q.field("role"), "staff") :
          q.or(q.eq(q.field("role"), "staff"), q.eq(q.field("role"), "teacher"), q.eq(q.field("role"), "admin")),
      ))
      .paginate({ cursor: null, numItems: 15, maximumRowsRead: 256 });
    return staff.map(user => ({ userId: user._id, name: user.name, role: user.role }));
  },
});
