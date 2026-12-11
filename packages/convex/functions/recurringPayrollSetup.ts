import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { admissionsOpsScope } from "../schema/v2AdmissionsOps";
import { payrollPayeeKind } from "../schema/v2Payroll";
import { recurringPayrollCadence, recurringPayrollRateChange } from "../schema/v2RecurringPayroll";
import { checkedInteger, checkSchoolDay, finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import { isActiveStaff } from "./staffAttendanceSupport";

export const scheduleScope = { ...admissionsOpsScope, scheduleId: v.id("recurringPayrollSchedules") };
export const scheduleVersion = { ...scheduleScope, expectedVersion: v.number() };
export const requestKey = { idempotencyKey: v.string() };
const createInput = { ...admissionsOpsScope, name: v.string(), cadence: recurringPayrollCadence, anchorDay: v.string() };
const pauseInput = { ...scheduleVersion, paused: v.boolean() };
const payeeScope = { ...scheduleScope, payeeUserId: v.id("users") };
const rateInput = { ...payeeScope, expectedVersion: v.number(), payeeKind: payrollPayeeKind, effectiveDay: v.string(),
  change: recurringPayrollRateChange, reason: v.string() };
const manage = "finance.payroll.manage";
const dayMillis = 86_400_000;
type Schedule = Doc<"recurringPayrollSchedules">;
type ScheduleScope = { schoolId: Id<"schools">; scheduleId: Id<"recurringPayrollSchedules"> };

export const requirePayrollDraftAccess = (ctx: ReadCtx, args: BranchScope, write = false) =>
  requireAdmissionsOpsModule(ctx, args, ["payroll"], manage, ...(write ? [] : ["finance.payroll.approve"] as const));

export async function getSchedule(ctx: ReadCtx, { schoolId, scheduleId }: ScheduleScope) {
  const schedule = await ctx.db.get(scheduleId);
  if (!schedule || schedule.schoolId !== schoolId) throw new ConvexError("Choose a pay group in this school.");
  return schedule;
}

export function checkScheduleVersion(schedule: Schedule, expectedVersion: number) {
  if (schedule.version !== expectedVersion) throw new ConvexError("The pay group changed. Review it again before continuing.");
}

export function payPeriod({ cadence, anchorDay }: Pick<Schedule, "cadence" | "anchorDay">, periodStartDay: string) {
  checkSchoolDay(periodStartDay);
  const start = new Date(periodStartDay);
  if (periodStartDay < anchorDay || (cadence === "monthly" ? start.getUTCDate() !== 1 :
    (start.getTime() - Date.parse(anchorDay)) % (28 * dayMillis) !== 0)) {
    throw new ConvexError("Choose a start date on this pay group's schedule.");
  }
  const next = new Date(start);
  if (cadence === "monthly") next.setUTCMonth(start.getUTCMonth() + 1);
  else next.setUTCDate(start.getUTCDate() + 28);
  const end = new Date(next.getTime() - dayMillis);
  if (end.getUTCFullYear() > 9999) throw new ConvexError("Choose a valid end date for this pay period.");
  const periodEndDay = end.toISOString().slice(0, 10);
  return { periodStartDay, periodEndDay, crossMonth: periodStartDay.slice(0, 7) !== periodEndDay.slice(0, 7) };
}

function scheduleFields({ schoolId, name, cadence, anchorDay }: Pick<Schedule, "schoolId" | "name" | "cadence" | "anchorDay">) {
  const schedule = { schoolId, name: requiredText(name, "Pay group name", 100), cadence, anchorDay, paused: false, version: 1 };
  return { schedule, firstPeriod: payPeriod(schedule, anchorDay) };
}

export const listSchedules = query({
  args: { ...admissionsOpsScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args);
    return ctx.db.query("recurringPayrollSchedules").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .paginate({ ...args.paginationOpts, maximumRowsRead: 100 });
  },
});

export const previewCreateSchedule = query({
  args: createInput,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args, true);
    return scheduleFields(args);
  },
});

export const createSchedule = mutation({
  args: { ...createInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requirePayrollDraftAccess(ctx, args, true);
    const action = "payroll.recurring.schedule.create";
    const op = await startOperation(ctx, actor, "recurringPayrollSchedules", action, args);
    if (op.resultId) return { scheduleId: op.resultId, replayed: true };
    const scheduleId = await ctx.db.insert("recurringPayrollSchedules", scheduleFields(args).schedule);
    await finishOperation(ctx, actor, op, "recurringPayrollSchedules", scheduleId, "finance", action, "Created a recurring payroll schedule.");
    return { scheduleId, replayed: false };
  },
});

async function pauseImpact(ctx: ReadCtx, args: ScheduleScope & { expectedVersion: number; paused: boolean }) {
  const schedule = await getSchedule(ctx, args);
  checkScheduleVersion(schedule, args.expectedVersion);
  if (schedule.paused === args.paused) throw new ConvexError(args.paused ? "This pay group is already paused." : "This pay group is already active.");
  return { schedule, nextPaused: args.paused };
}

export const previewSetSchedulePaused = query({
  args: pauseInput,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args, true);
    return pauseImpact(ctx, args);
  },
});

export const setSchedulePaused = mutation({
  args: { ...pauseInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requirePayrollDraftAccess(ctx, args, true);
    const action = "payroll.recurring.schedule.pause";
    const op = await startOperation(ctx, actor, "recurringPayrollSchedules", action, args);
    if (op.resultId) return { scheduleId: op.resultId, replayed: true };
    const { schedule, nextPaused } = await pauseImpact(ctx, args);
    await ctx.db.patch(schedule._id, { paused: nextPaused, version: schedule.version + 1 });
    await finishOperation(ctx, actor, op, "recurringPayrollSchedules", schedule._id, "finance", action,
      nextPaused ? "Paused a recurring payroll schedule." : "Resumed a recurring payroll schedule.");
    return { scheduleId: schedule._id, replayed: false };
  },
});

type Payee = Doc<"recurringPayrollPayees">;
export function isPayrollStaff(user: Doc<"users"> | null, schoolId: Payee["schoolId"], kind: Payee["payeeKind"]) {
  return user?.schoolId === schoolId && isActiveStaff(user) && (kind !== "bus_driver" || user.role === "staff");
}

function payees(ctx: ReadCtx, { schoolId, scheduleId }: ScheduleScope) {
  return ctx.db.query("recurringPayrollPayees").withIndex("by_school_and_schedule_id_and_payee_user_id", (q) =>
    q.eq("schoolId", schoolId).eq("scheduleId", scheduleId));
}

function getPayee(ctx: ReadCtx, { schoolId, scheduleId, payeeUserId }: ScheduleScope & { payeeUserId: Id<"users"> }) {
  return ctx.db.query("recurringPayrollPayees").withIndex("by_school_and_schedule_id_and_payee_user_id", (q) =>
    q.eq("schoolId", schoolId).eq("scheduleId", scheduleId).eq("payeeUserId", payeeUserId)).unique();
}

function rates(ctx: ReadCtx, payee: Payee) {
  return ctx.db.query("recurringPayrollRates").withIndex("by_school_and_payee_id_and_effective_day", (q) =>
    q.eq("schoolId", payee.schoolId).eq("payeeId", payee._id));
}

export const listPayees = query({
  args: { ...scheduleScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args);
    await getSchedule(ctx, args);
    const result = await payees(ctx, args).paginate({ ...args.paginationOpts, maximumRowsRead: 100 });
    return { ...result, page: await Promise.all(result.page.map(async (payee) => {
      const staff = await ctx.db.get(payee.payeeUserId);
      return { ...payee, name: staff?.schoolId === args.schoolId ? staff.name : null };
    })) };
  },
});

export const listPayHistory = query({
  args: { ...payeeScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args);
    await getSchedule(ctx, args);
    const payee = await getPayee(ctx, args);
    if (!payee) throw new ConvexError("This staff member has no pay history in this group.");
    return { payee, history: await rates(ctx, payee).order("desc").paginate({ ...args.paginationOpts, maximumRowsRead: 100 }) };
  },
});

async function rateImpact(ctx: ReadCtx, args: ScheduleScope & Pick<Payee, "payeeKind" | "payeeUserId"> &
  Pick<Doc<"recurringPayrollRates">, "effectiveDay" | "change" | "reason"> & { expectedVersion: number }) {
  await getSchedule(ctx, args);
  const { schoolId, scheduleId, payeeUserId, payeeKind, effectiveDay, change } = args;
  const payee = await getPayee(ctx, args);
  if ((payee?.version ?? 0) !== args.expectedVersion) throw new ConvexError("This pay record changed. Review it again before saving.");
  checkSchoolDay(effectiveDay);
  const previous = payee ? await rates(ctx, payee).order("desc").first() : null;
  if (payee && payee.payeeKind !== payeeKind) throw new ConvexError("The pay type must match the existing record for this group.");
  if (previous && effectiveDay <= previous.effectiveDay) throw new ConvexError("Choose an effective date after the last pay record.");
  if (change.kind === "end") {
    if (previous?.change.kind !== "rate") throw new ConvexError("There is no ongoing pay record to end.");
  } else {
    checkedInteger(change.amountMinor, "Amount in kobo", 1);
    if (!isPayrollStaff(await ctx.db.get(payeeUserId), schoolId, payeeKind)) throw new ConvexError("Choose an active staff record in this school.");
  }
  return { payee, previous, payeeFields: { schoolId, scheduleId, payeeUserId, payeeKind, version: args.expectedVersion + 1 },
    rateFields: { schoolId, effectiveDay, change, reason: requiredText(args.reason, "Pay record reason", 500) } };
}

export const previewRecordRateChange = query({
  args: rateInput,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args, true);
    return rateImpact(ctx, args);
  },
});

export const recordRateChange = mutation({
  args: { ...rateInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requirePayrollDraftAccess(ctx, args, true);
    const action = "payroll.recurring.rate.record";
    const op = await startOperation(ctx, actor, "recurringPayrollRates", action, args);
    if (op.resultId) return { rateId: op.resultId, replayed: true };
    const { payee, payeeFields, rateFields } = await rateImpact(ctx, args);
    const payeeId = payee?._id ?? await ctx.db.insert("recurringPayrollPayees", payeeFields);
    if (payee) await ctx.db.patch(payeeId, { version: payeeFields.version });
    const rateId = await ctx.db.insert("recurringPayrollRates", { ...rateFields, payeeId });
    await finishOperation(ctx, actor, op, "recurringPayrollRates", rateId, "finance", action,
      rateFields.change.kind === "end" ? "Recorded an end date for a pay record." : "Recorded an effective-dated pay amount.");
    return { rateId, replayed: false };
  },
});
