import { defineTable } from "convex/server";
import { v } from "convex/values";

export const billingNoticeKind = v.union(v.literal("new_bill"), v.literal("fee_reminder"));
const guardianChoice = v.object({ enabled: v.boolean(), address: v.string(), revision: v.number() });
const guardianBillingEmailPreferences = v.object({
  new_bill: v.optional(guardianChoice),
  fee_reminder: v.optional(guardianChoice),
});
export const billingEmailBinding = v.object({
  invoiceId: v.id("studentInvoices"),
  guardianId: v.id("users"),
  personId: v.id("persons"),
  familyId: v.id("families"),
  preferenceRevision: v.number(),
});

export const v2BillingEmail = {
  guardianBillingEmailChoices: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("users"),
    choices: guardianBillingEmailPreferences,
  }).index("by_school", ["schoolId"]).index("by_school_and_guardian", ["schoolId", "guardianId"]),
};
