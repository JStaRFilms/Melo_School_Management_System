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

export const billingNoticeSnapshot = v.object({
  classId: v.id("classes"), termId: v.id("academicTerms"), sessionId: v.id("academicSessions"),
  invoices: v.array(v.object({ invoiceId: v.id("studentInvoices"), version: v.string() })),
  message: v.object({ subject: v.string(), text: v.string(), html: v.string(), fromAddress: v.string(),
    fromDisplayName: v.string(), replyToEmail: v.optional(v.string()), portalOrigin: v.string() }),
});

export const v2BillingEmail = {
  billingNoticeRetryReceipts: defineTable({
    schoolId: v.id("schools"), campaignId: v.id("commsCampaigns"), actorId: v.id("users"),
    idempotencyKey: v.string(), reviewedVersion: v.string(), requeuedCount: v.number(), unconfirmedCount: v.number(),
  }).index("by_school", ["schoolId"]).index("by_school_and_key", ["schoolId", "idempotencyKey"]),
  guardianBillingEmailChoiceReceipts: defineTable({
    schoolId: v.id("schools"), guardianId: v.id("users"), personId: v.id("persons"),
    idempotencyKey: v.string(), category: billingNoticeKind, enabled: v.boolean(), reviewedVersion: v.string(), revision: v.number(),
  }).index("by_school", ["schoolId"]).index("by_guardian_and_key", ["guardianId", "idempotencyKey"]),
  guardianBillingEmailChoices: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("users"),
    choices: guardianBillingEmailPreferences,
  }).index("by_school", ["schoolId"]).index("by_school_and_guardian", ["schoolId", "guardianId"]),
};
