import { defineTable } from "convex/server";
import { v } from "convex/values";

export const payrollPayeeKind = v.union(v.literal("staff"), v.literal("bus_driver"));
export const payrollReviewDecision = v.union(v.literal("approve"), v.literal("reject"));

export const v2Payroll = {
  payrollObligations: defineTable({
    schoolId: v.id("schools"),
    payeeUserId: v.id("users"),
    payeeKind: payrollPayeeKind,
    periodStartDay: v.string(),
    periodEndDay: v.string(),
    monthKey: v.string(),
    amountMinor: v.number(),
    currency: v.literal("NGN"),
    reason: v.string(),
    teacherAbsenceDays: v.optional(v.array(v.string())),
    submittedByPersonId: v.id("persons"),
    cancelledAt: v.optional(v.number()),
    decision: v.optional(v.object({
      kind: payrollReviewDecision,
      actorPersonId: v.id("persons"),
      reason: v.string(),
      at: v.number(),
      expenseEntryId: v.optional(v.id("operatingExpenseEntries")),
    })),
    reversal: v.optional(v.object({
      actorPersonId: v.id("persons"),
      reason: v.string(),
      at: v.number(),
      expenseEntryId: v.id("operatingExpenseEntries"),
    })),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_month_key", ["schoolId", "monthKey"])
    .index("by_school_and_payee_user_id_and_month_key", ["schoolId", "payeeUserId", "monthKey"]),
};
