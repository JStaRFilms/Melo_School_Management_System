import { defineTable } from "convex/server";
import { v } from "convex/values";

export const v2SplitBilling = {
  schoolCommercialRouting: defineTable({
    schoolId: v.id("schools"),
    routingMode: v.union(v.literal("mode_b_split"), v.literal("mode_a_direct")),
    billingCadence: v.union(v.literal("termly"), v.literal("annually")),
    saasFeePerStudentKobo: v.number(),
    convenienceFeeBps: v.number(),
    convenienceFeeCapKobo: v.number(),
    allowPartialPayments: v.boolean(),
    testSubaccountCode: v.optional(v.string()),
    liveSubaccountCode: v.optional(v.string()),
    payoutBankAccountId: v.optional(v.id("schoolBankAccounts")),
    meloBankDetails: v.optional(
      v.object({
        bankName: v.string(),
        accountNumber: v.string(),
        accountName: v.string(),
        note: v.optional(v.string()),
      })
    ),
    updatedByEmail: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_school", ["schoolId"]),

  studentPlatformFeeLedger: defineTable({
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    billingPeriodKey: v.string(),
    cadence: v.union(v.literal("termly"), v.literal("annually")),
    sessionId: v.id("academicSessions"),
    termId: v.optional(v.id("academicTerms")),
    targetKobo: v.number(),
    collectedViaSplitKobo: v.number(),
    remainingKobo: v.number(),
    overcollectedKobo: v.number(),
    status: v.union(
      v.literal("unpaid"),
      v.literal("partially_paid"),
      v.literal("settled")
    ),
    lastPaymentRef: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_period", ["schoolId", "billingPeriodKey"])
    .index("by_school_and_student_and_period", [
      "schoolId",
      "studentId",
      "billingPeriodKey",
    ]),

  platformSchoolPayments: defineTable({
    schoolId: v.id("schools"),
    reference: v.string(),
    provider: v.union(v.literal("paystack"), v.literal("bank_transfer")),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    billingPeriodKey: v.optional(v.string()),
    amountKobo: v.number(),
    currency: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("paid"),
      v.literal("failed"),
      v.literal("reversed")
    ),
    authorizationUrl: v.optional(v.string()),
    payerEmail: v.optional(v.string()),
    recordedByEmail: v.optional(v.string()),
    notes: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_reference", ["reference"])
    .index("by_school_and_status", ["schoolId", "status"]),
};
