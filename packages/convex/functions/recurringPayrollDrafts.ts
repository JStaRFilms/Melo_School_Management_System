import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { admissionsOpsScope } from "../schema/v2AdmissionsOps";
import { finishOperation, operationDigest, startOperation, type ReadCtx } from "./admissionsOpsSupport";
import { checkScheduleVersion, getSchedule, isPayrollStaff, payPeriod, requestKey,
  requirePayrollDraftAccess, scheduleScope, scheduleVersion } from "./recurringPayrollSetup";

type Draft = Doc<"recurringPayrollDrafts">;
type Line = Draft["lines"][number];
type Period = ReturnType<typeof payPeriod>;
type DraftInput = Pick<Draft, "schoolId" | "scheduleId" | "periodStartDay"> & { expectedVersion: number; payeeIds: Id<"recurringPayrollPayees">[] };
type DraftTarget = { schoolId: Id<"schools">; draftId: Id<"recurringPayrollDrafts"> };
const maxDraftPayees = 100;
const draftInput = { ...scheduleVersion, periodStartDay: v.string(), payeeIds: v.array(v.id("recurringPayrollPayees")) };
const draftScope = { ...admissionsOpsScope, draftId: v.id("recurringPayrollDrafts") };
const discardInput = { ...draftScope, expectedVersion: v.number() };

function checkSelection(payeeIds: DraftInput["payeeIds"]) {
  if (!payeeIds.length || payeeIds.length > maxDraftPayees || new Set(payeeIds).size !== payeeIds.length)
    throw new ConvexError("Choose 1–100 different staff members for this draft.");
}

function paySnapshot(rate: Doc<"recurringPayrollRates">) {
  return { rateId: rate._id, effectiveDay: rate.effectiveDay, change: rate.change };
}

function coversPayPeriod(periods: Line["servicePeriods"], start: string, end: string) {
  let nextUncoveredDay = start;
  for (const { startDay, endDay } of [...periods].sort((a, b) => (a.startDay ?? "").localeCompare(b.startDay ?? ""))) {
    if (startDay && startDay > nextUncoveredDay) return false;
    if (!endDay || endDay > end) return true;
    if (endDay > nextUncoveredDay) nextUncoveredDay = endDay;
  }
  return false;
}

async function draftLine(ctx: ReadCtx, args: DraftInput, payeeId: Line["payeeId"], { periodStartDay, periodEndDay }: Period): Promise<Line | null> {
  const { schoolId, scheduleId } = args;
  const payee = await ctx.db.get(payeeId);
  if (!payee || payee.schoolId !== schoolId || payee.scheduleId !== scheduleId)
    throw new ConvexError("Choose staff members from this pay group.");
  const { payeeUserId, payeeKind } = payee;
  const [before, changes] = await Promise.all([
    ctx.db.query("recurringPayrollRates").withIndex("by_school_and_payee_id_and_effective_day", (q) =>
      q.eq("schoolId", schoolId).eq("payeeId", payeeId).lte("effectiveDay", periodStartDay)).order("desc").first(),
    ctx.db.query("recurringPayrollRates").withIndex("by_school_and_payee_id_and_effective_day", (q) =>
      q.eq("schoolId", schoolId).eq("payeeId", payeeId).gt("effectiveDay", periodStartDay).lte("effectiveDay", periodEndDay)).take(32),
  ]);
  // The range has at most 31 days and only one rate event per day is allowed.
  if (changes.length > 30) throw new ConvexError("There are too many pay changes to review for this period.");
  const rateAtStart = before?.change.kind === "rate" ? before : null;
  if (!rateAtStart && !changes.some((row) => row.change.kind === "rate")) return null;

  const reviewReasons = new Set<Line["reviewReasons"][number]>();
  let hasRate = rateAtStart !== null;
  for (const { change } of changes) {
    if (change.kind === "end") reviewReasons.add("pay_ends_mid_period");
    else reviewReasons.add(hasRate ? "rate_changes_mid_period" : "pay_starts_mid_period");
    hasRate = change.kind === "rate";
  }
  const [user, service] = await Promise.all([
    ctx.db.get(payeeUserId),
    ctx.db.query("staffServicePeriods").withIndex("by_schoolId_and_userId_and_recordedAt", (q) =>
      q.eq("schoolId", schoolId).eq("userId", payeeUserId)).take(21),
  ]);
  if (service.length > 20) throw new ConvexError("There are too many staff service periods to check safely.");
  if (!isPayrollStaff(user, schoolId, payeeKind)) reviewReasons.add("staff_record_inactive");
  // The end of a service period is the first inactive day. Do not invent a legacy start date.
  const overlapping = service.filter(({ startDay, endDay }) => (!startDay || startDay <= periodEndDay) && (!endDay || endDay > periodStartDay));
  if (service.length && !overlapping.length) reviewReasons.add("staff_outside_period");
  else if (overlapping.length && !coversPayPeriod(overlapping, periodStartDay, periodEndDay)) reviewReasons.add("staff_service_partial");
  return { payeeId, payeeUserId, payeeKind,
    amountMinor: !reviewReasons.size && rateAtStart?.change.kind === "rate" ? rateAtStart.change.amountMinor : null,
    rateAtStart: rateAtStart ? paySnapshot(rateAtStart) : null, changes: changes.map(paySnapshot),
    servicePeriods: overlapping.map(({ startDay, endDay }) => ({ startDay, endDay })), reviewReasons: [...reviewReasons] };
}

async function draftImpact(ctx: ReadCtx, args: DraftInput) {
  checkSelection(args.payeeIds);
  const schedule = await getSchedule(ctx, args);
  checkScheduleVersion(schedule, args.expectedVersion);
  if (schedule.paused) throw new ConvexError("Resume this pay group before preparing another draft.");
  const { schoolId, scheduleId } = args;
  const period = payPeriod(schedule, args.periodStartDay);
  const prior = await ctx.db.query("recurringPayrollDrafts").withIndex("by_school_and_schedule_id_and_period_start_day", (q) =>
    q.eq("schoolId", schoolId).eq("scheduleId", scheduleId).eq("periodStartDay", period.periodStartDay)).order("desc").first();
  if (prior && !prior.discarded) throw new ConvexError("This pay group already has a draft for this period.");
  const payeeIds = [...args.payeeIds].sort();
  const results = await Promise.all(payeeIds.map((id) => draftLine(ctx, args, id, period)));
  const fields = { schoolId, scheduleId, scheduleVersion: schedule.version, cadence: schedule.cadence, ...period,
    currency: "NGN" as const, lines: results.filter((line) => line !== null), excludedPayeeIds: payeeIds.filter((_, i) => results[i] === null) };
  const reviewToken = await operationDigest(JSON.stringify([prior?._id, prior?.version, fields]));
  return { fields, reviewToken };
}

export const previewCreateDraft = query({
  args: draftInput,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args, true);
    return draftImpact(ctx, args);
  },
});

export const createDraft = mutation({
  args: { ...draftInput, ...requestKey, reviewToken: v.string(), confirmed: v.literal(true) },
  handler: async (ctx, args) => {
    const actor = await requirePayrollDraftAccess(ctx, args, true);
    checkSelection(args.payeeIds);
    if (!/^[0-9a-f]{64}$/.test(args.reviewToken)) throw new ConvexError("Review this payroll draft before saving it.");
    const action = "payroll.recurring.draft.create";
    const op = await startOperation(ctx, actor, "recurringPayrollDrafts", action, args);
    if (op.resultId) return { draftId: op.resultId, replayed: true };
    const { fields, reviewToken } = await draftImpact(ctx, args);
    if (args.reviewToken !== reviewToken) throw new ConvexError("Pay records for this period changed. Review the draft again.");
    if (!fields.lines.length) throw new ConvexError("None of the selected staff has a pay record active during this period.");
    const draftId = await ctx.db.insert("recurringPayrollDrafts", { ...fields, discarded: false, version: 1 });
    await finishOperation(ctx, actor, op, "recurringPayrollDrafts", draftId, "finance", action, "Saved a recurring payroll draft for review.");
    return { draftId, replayed: false };
  },
});

export const listDrafts = query({
  args: { ...scheduleScope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args);
    await getSchedule(ctx, args);
    const result = await ctx.db.query("recurringPayrollDrafts").withIndex("by_school_and_schedule_id_and_period_start_day", (q) =>
      q.eq("schoolId", args.schoolId).eq("scheduleId", args.scheduleId)).order("desc")
      .paginate({ ...args.paginationOpts, maximumRowsRead: 50, maximumBytesRead: 2 * 1024 * 1024 });
    return { ...result, page: result.page.map(({ lines, excludedPayeeIds, ...draft }) => ({ ...draft, payeeCount: lines.length,
      reviewCount: lines.filter((line) => line.reviewReasons.length > 0).length, excludedCount: excludedPayeeIds.length })) };
  },
});

async function getDraftById(ctx: ReadCtx, { schoolId, draftId }: DraftTarget) {
  const draft = await ctx.db.get(draftId);
  if (!draft || draft.schoolId !== schoolId) throw new ConvexError("Choose a payroll draft in this school.");
  return draft;
}

export const getDraft = query({
  args: draftScope,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args);
    const draft = await getDraftById(ctx, args);
    const lines = await Promise.all(draft.lines.map(async (line) => {
      const staff = await ctx.db.get(line.payeeUserId);
      return { ...line, name: staff?.schoolId === args.schoolId ? staff.name : null };
    }));
    return { ...draft, lines };
  },
});

async function discardImpact(ctx: ReadCtx, args: DraftTarget & { expectedVersion: number }) {
  const draft = await getDraftById(ctx, args);
  if (draft.version !== args.expectedVersion || draft.discarded) throw new ConvexError("This payroll draft has changed. Review it again.");
  return draft;
}

export const previewDiscardDraft = query({
  args: discardInput,
  handler: async (ctx, args) => {
    await requirePayrollDraftAccess(ctx, args, true);
    return discardImpact(ctx, args);
  },
});

export const discardDraft = mutation({
  args: { ...discardInput, ...requestKey },
  handler: async (ctx, args) => {
    const actor = await requirePayrollDraftAccess(ctx, args, true);
    const action = "payroll.recurring.draft.discard";
    const op = await startOperation(ctx, actor, "recurringPayrollDrafts", action, args);
    if (op.resultId) return { draftId: op.resultId, replayed: true };
    const draft = await discardImpact(ctx, args);
    await ctx.db.patch(draft._id, { discarded: true, version: draft.version + 1 });
    await finishOperation(ctx, actor, op, "recurringPayrollDrafts", draft._id, "finance", action, "Discarded an unsubmitted payroll draft.");
    return { draftId: draft._id, replayed: false };
  },
});
