import { defineTable } from "convex/server";
import { v } from "convex/values";

export const contributionKinds = ["required_contribution", "optional_contribution"] as const;
export const billingNoticeKinds = ["new_bill", "fee_reminder", "bill_cancelled", ...contributionKinds] as const;
export const billingNoticeKind = v.union(...billingNoticeKinds.map(kind => v.literal(kind)));
export const guardianBillingCategory = v.union(v.literal("new_bill"), v.literal("fee_reminder"), v.literal("school_contributions"));
export const contributionSelection = v.union(
  v.object({ kind: v.literal("required_contribution"), invoiceId: v.id("studentInvoices") }),
  v.object({ kind: v.literal("optional_contribution"), studentIds: v.array(v.id("students")),
    bankAccountId: v.id("schoolBankAccounts"), expiresAt: v.number() }),
  v.object({ kind: v.union(...contributionKinds.map(kind => v.literal(kind))), revoke: v.literal(true) }),
);
const guardianChoice = v.object({ enabled: v.boolean(), address: v.string(), revision: v.number() });
const guardianBillingEmailPreferences = v.object({
  new_bill: v.optional(guardianChoice),
  fee_reminder: v.optional(guardianChoice),
  school_contributions: v.optional(guardianChoice),
});
export const billingEmailBinding = v.object({
  invoiceId: v.optional(v.id("studentInvoices")),
  studentId: v.optional(v.id("students")),
  guardianId: v.id("users"),
  personId: v.id("persons"),
  familyId: v.id("families"),
  preferenceRevision: v.number(),
});

export const billingNoticeSnapshot = v.object({
  settingsRevision: v.optional(v.number()),
  classId: v.optional(v.id("classes")), termId: v.optional(v.id("academicTerms")), sessionId: v.optional(v.id("academicSessions")),
  contributionId: v.optional(v.id("eventContributions")),
  invoices: v.array(v.object({ invoiceId: v.id("studentInvoices"), version: v.string() })),
  message: v.object({ subject: v.string(), text: v.string(), html: v.string(), fromAddress: v.string(),
    fromDisplayName: v.string(), replyToEmail: v.optional(v.string()), portalOrigin: v.string() }),
});

export const v2BillingEmail = {
  eventContributions: defineTable({
    schoolId: v.id("schools"), eventId: v.id("schoolEvents"),
    kind: v.union(...contributionKinds.map(kind => v.literal(kind))), selection: contributionSelection,
    eventVersion: v.string(), accountVersion: v.optional(v.string()), expiresAt: v.optional(v.number()),
    inviteFamilies: v.optional(v.array(v.object({ studentId: v.id("students"), familyId: v.id("families") }))),
    idempotencyKey: v.string(), reviewedVersion: v.string(), actorId: v.id("users"),
  }).index("by_school", ["schoolId"]).index("by_school_and_key", ["schoolId", "idempotencyKey"])
    .index("by_school_event_kind", ["schoolId", "eventId", "kind"]),
  eventContributionInvitees: defineTable({
    schoolId: v.id("schools"), studentId: v.id("students"),
    contributionId: v.id("eventContributions"), expiresAt: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_student_expiry", ["schoolId", "studentId", "expiresAt"])
    .index("by_contribution", ["contributionId"]),
  billingNoticeRetryReceipts: defineTable({
    schoolId: v.id("schools"), campaignId: v.id("commsCampaigns"), actorId: v.id("users"),
    idempotencyKey: v.string(), reviewedVersion: v.string(), requeuedCount: v.number(), unconfirmedCount: v.number(),
  }).index("by_school", ["schoolId"]).index("by_school_and_key", ["schoolId", "idempotencyKey"]),
  guardianBillingEmailChoiceReceipts: defineTable({
    schoolId: v.id("schools"), guardianId: v.id("users"), personId: v.id("persons"),
    idempotencyKey: v.string(), category: guardianBillingCategory, enabled: v.boolean(), reviewedVersion: v.string(), revision: v.number(),
  }).index("by_school", ["schoolId"]).index("by_guardian_and_key", ["guardianId", "idempotencyKey"]),
  guardianBillingEmailChoices: defineTable({
    schoolId: v.id("schools"),
    guardianId: v.id("users"),
    choices: guardianBillingEmailPreferences,
    updatedAt: v.optional(v.number()),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_school", ["schoolId"]).index("by_school_and_guardian", ["schoolId", "guardianId"]),
};
