import { defineTable } from "convex/server";
import { v } from "convex/values";

export const splitProviderModeValidator = v.union(v.literal("test"), v.literal("live"));
export const splitRoutingModeValidator = v.union(v.literal("mode_b_split"), v.literal("mode_a_direct"));

export const portalCheckoutPeriod = v.optional(v.object({
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  cadence: v.union(v.literal("termly"), v.literal("annually")),
}));

export const v2SplitBilling = {
  schoolCommercialRouting: defineTable({
    schoolId: v.id("schools"),
    routingMode: splitRoutingModeValidator,
    billingCadence: v.union(v.literal("termly"), v.literal("annually")),
    saasFeePerStudentKobo: v.number(),
    convenienceFeeBps: v.number(),
    convenienceFeeCapKobo: v.number(),
    allowPartialPayments: v.boolean(),
    testSubaccountCode: v.optional(v.string()),
    liveSubaccountCode: v.optional(v.string()),
    payoutBankAccountId: v.optional(v.id("schoolBankAccounts")),
    lockedPeriodKey: v.optional(v.string()),
    pendingPeriodTerms: v.optional(
      v.object({
        billingCadence: v.union(v.literal("termly"), v.literal("annually")),
        saasFeePerStudentKobo: v.number(),
        scheduledAt: v.number(),
        scheduledByEmail: v.string(),
      })
    ),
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
    providerMode: v.optional(splitProviderModeValidator),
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
    .index("by_school_and_period_and_mode", ["schoolId", "billingPeriodKey", "providerMode"])
    .index("by_school_and_student_and_period", [
      "schoolId",
      "studentId",
      "billingPeriodKey",
    ])
    .index("by_school_and_student_and_period_and_mode", [
      "schoolId",
      "studentId",
      "billingPeriodKey",
      "providerMode",
    ]),

  platformSchoolPayments: defineTable({
    schoolId: v.id("schools"),
    reference: v.string(),
    provider: v.union(v.literal("paystack"), v.literal("bank_transfer")),
    providerMode: v.optional(splitProviderModeValidator),
    billingPeriodKey: v.optional(v.string()),
    amountKobo: v.number(),
    refundedAmountKobo: v.optional(v.number()),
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
    reversedAt: v.optional(v.number()),
    reversalReason: v.optional(v.string()),
    reversedByEmail: v.optional(v.string()),
    reversalIdempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_reference", ["reference"])
    .index("by_school_and_status", ["schoolId", "status"])
    .index("by_school_and_status_and_period", ["schoolId", "status", "billingPeriodKey"]),

  schoolReceivablesPeriodAggregates: defineTable({
    schoolId: v.id("schools"),
    billingPeriodKey: v.string(),
    providerMode: splitProviderModeValidator,
    cadence: v.union(v.literal("termly"), v.literal("annually")),
    saasFeePerStudentKobo: v.number(),
    billableStudentCount: v.optional(v.number()),
    excludedStudentCount: v.optional(v.number()),
    billableRosterVersion: v.optional(v.number()),
    autoCollectedSplitsKobo: v.number(),
    overcollectedCreditKobo: v.number(),
    settledStudentCount: v.number(),
    partiallySettledStudentCount: v.number(),
    convenienceMarginKobo: v.number(),
    paystackFeeVarianceKobo: v.number(),
    directPaymentsPaidKobo: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_period_and_mode", [
      "schoolId",
      "billingPeriodKey",
      "providerMode",
    ]),

  paystackSettlementSyncRuns: defineTable({
    schoolId: v.id("schools"),
    idempotencyKey: v.string(),
    request: v.string(),
    matched: v.number(),
    updated: v.number(),
    createdAt: v.number(),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),

  pendingSettlementReversals: defineTable({
    schoolId: v.id("schools"),
    transactionRef: v.string(),
    providerMode: splitProviderModeValidator,
    kind: v.union(v.literal("refund"), v.literal("dispute")),
    refundedAmountKobo: v.number(),
    currency: v.optional(v.string()),
    routingMode: v.optional(splitRoutingModeValidator),
    evidenceReference: v.string(),
    status: v.union(v.literal("pending"), v.literal("applied")),
    createdAt: v.number(),
    appliedAt: v.optional(v.number()),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_ref", ["schoolId", "transactionRef"])
    .index("by_school_and_evidence", ["schoolId", "evidenceReference"]),
};
