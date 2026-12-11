import { defineTable } from "convex/server";
import { v } from "convex/values";
import { payrollPayeeKind } from "./v2Payroll";

export const recurringPayrollCadence = v.union(v.literal("monthly"), v.literal("every_28_days"));
export const recurringPayrollRateChange = v.union(
  v.object({ kind: v.literal("rate"), amountMinor: v.number() }),
  v.object({ kind: v.literal("end") }),
);
const rateSnapshot = v.object({ rateId: v.id("recurringPayrollRates"), effectiveDay: v.string(), change: recurringPayrollRateChange });
const reviewReason = v.union(v.literal("pay_starts_mid_period"), v.literal("rate_changes_mid_period"), v.literal("pay_ends_mid_period"),
  v.literal("staff_record_inactive"), v.literal("staff_service_partial"), v.literal("staff_outside_period"));

export const v2RecurringPayroll = {
  recurringPayrollSchedules: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    cadence: recurringPayrollCadence,
    anchorDay: v.string(),
    paused: v.boolean(),
    version: v.number(),
  }).index("by_school", ["schoolId"]),

  recurringPayrollPayees: defineTable({
    schoolId: v.id("schools"),
    scheduleId: v.id("recurringPayrollSchedules"),
    payeeUserId: v.id("users"),
    payeeKind: payrollPayeeKind,
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_schedule_id_and_payee_user_id", ["schoolId", "scheduleId", "payeeUserId"]),

  recurringPayrollRates: defineTable({
    schoolId: v.id("schools"),
    payeeId: v.id("recurringPayrollPayees"),
    effectiveDay: v.string(),
    change: recurringPayrollRateChange,
    reason: v.string(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_payee_id_and_effective_day", ["schoolId", "payeeId", "effectiveDay"]),

  recurringPayrollDrafts: defineTable({
    schoolId: v.id("schools"),
    scheduleId: v.id("recurringPayrollSchedules"),
    scheduleVersion: v.number(),
    cadence: recurringPayrollCadence,
    periodStartDay: v.string(),
    periodEndDay: v.string(),
    crossMonth: v.boolean(),
    currency: v.literal("NGN"),
    lines: v.array(v.object({
      payeeId: v.id("recurringPayrollPayees"),
      payeeUserId: v.id("users"),
      payeeKind: payrollPayeeKind,
      amountMinor: v.union(v.number(), v.null()),
      rateAtStart: v.union(rateSnapshot, v.null()),
      changes: v.array(rateSnapshot),
      servicePeriods: v.array(v.object({ startDay: v.optional(v.string()), endDay: v.optional(v.string()) })),
      reviewReasons: v.array(reviewReason),
    })),
    excludedPayeeIds: v.array(v.id("recurringPayrollPayees")),
    discarded: v.boolean(),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_schedule_id_and_period_start_day", ["schoolId", "scheduleId", "periodStartDay"]),
};
