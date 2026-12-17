import { SPONSOR_PROFILE_STATUSES, SPONSOR_TYPES } from "@school/shared/sponsor-profiles";
import { defineTable } from "convex/server";
import { v } from "convex/values";
import { paymentInstructionsValidator } from "../functions/foundation/bankInstructions";

export const fundingSource = v.union(
  v.literal("family"), v.literal("sponsor"), v.literal("grant"),
  v.literal("loan"), v.literal("waiver"),
);
export const collectionFunding = v.object({
  family: v.number(), sponsor: v.number(), grant: v.number(), loan: v.number(),
});
export const settlementProvider = v.union(
  v.literal("manual"), v.literal("paystack"), v.literal("flutterwave"), v.literal("stripe"),
);
export const financeAdjustment = v.object({
  invoiceId: v.id("studentInvoices"), amountMinor: v.number(),
});
export const financeAdjustmentKind = v.union(v.literal("waiver"), v.literal("discount"));
export const receiptAllocationSplit = v.array(v.object({ ...financeAdjustment.fields, invoiceNumber: v.string(), balanceAfterMinor: v.optional(v.number()) }));
export const manualOutstandingFee = v.object({ sourceReference: v.string(), asOf: v.number() });
export const splitPeriodAllocation = v.object({
  billingPeriodKey: v.string(),
  sessionId: v.id("academicSessions"),
  termId: v.optional(v.id("academicTerms")),
  cadence: v.union(v.literal("termly"), v.literal("annually")),
  targetKobo: v.number(),
  schoolAmountKobo: v.number(),
  meloSaasFeeKobo: v.number(),
  appliedSaasFeeKobo: v.optional(v.number()),
  duplicateSaasCreditKobo: v.optional(v.number()),
});
export const oldestFirstReview = v.object({
  amountMinor: v.number(), reviewedVersion: v.string(), studentId: v.id("students"),
  sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  scopeInvoiceId: v.optional(v.id("studentInvoices")), requestedAmountMinor: v.optional(v.number()), guardianId: v.optional(v.id("users")),
  meloSaasTargetKobo: v.optional(v.number()),
  transactionKind: v.optional(v.union(v.literal("tuition_invoice"), v.literal("non_tuition"))),
  multiBucket: v.optional(v.boolean()),
  periodAllocations: v.optional(v.array(splitPeriodAllocation)),
});
export const reductionFeeCategory = v.union(v.literal("tuition"), v.literal("boarding"), v.literal("transport"),
  v.literal("exam"), v.literal("activity"), v.literal("other"));
export const reductionCategories = v.array(reductionFeeCategory);
export const siblingReductionRule = v.object({
  tiers: v.array(v.object({ minimumChildren: v.union(v.literal(2), v.literal(3), v.literal(4), v.literal(5)), rateBps: v.number() })),
  categories: reductionCategories,
  effectiveAt: v.number(),
  scope: v.optional(v.union(v.literal("student"), v.literal("family"))),
});
export const invoiceReductionInput = v.object({
  invoiceId: v.id("studentInvoices"), kind: financeAdjustmentKind,
  calculation: v.union(
    v.object({ mode: v.literal("fixed"), amountMinor: v.number() }),
    v.object({ mode: v.literal("percentage"), rateBps: v.number(), categories: reductionCategories }),
    v.object({ mode: v.literal("sibling"), selectedInvoiceIds: v.optional(v.array(v.id("studentInvoices"))) }),
  ),
});
export const invoiceReductionSnapshot = v.object({
  input: invoiceReductionInput, reviewedVersion: v.string(), baseMinor: v.optional(v.number()),
  rateBps: v.optional(v.number()), policyRevision: v.optional(v.number()),
  shares: v.optional(v.array(v.object({ invoiceId: v.id("studentInvoices"), baseMinor: v.number(), amountMinor: v.number() }))),
});

export const transferInstructionScope = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"), currency: v.string(),
};
export const transferInstructionTarget = v.object({
  invoiceId: v.id("studentInvoices"), invoiceNumber: v.string(), version: v.string(),
});
export const transferInstructionCounts = v.object({
  eligible: v.number(), alreadyHasInstructions: v.number(), paid: v.number(), cancelledOrDraft: v.number(), other: v.number(),
});
export const transferInstructionDecision = v.union(v.literal("approved"), v.literal("rejected"));

export const sponsorProfileStatus = v.union(...SPONSOR_PROFILE_STATUSES.map(status => v.literal(status)));
export const sponsorProfileFields = {
  name: v.string(),
  sponsorType: v.union(...SPONSOR_TYPES.map(type => v.literal(type))),
  contactName: v.optional(v.string()),
  contactEmail: v.optional(v.string()),
  contactPhone: v.optional(v.string()),
  notes: v.optional(v.string()),
};

export const billingRunInput = v.object({
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  name: v.string(), dueDate: v.number(), bankAccountId: v.optional(v.id("schoolBankAccounts")),
  lineItems: v.array(v.object({ label: v.string(), amountMinor: v.number(), category: v.union(
    v.literal("boarding"), v.literal("transport"), v.literal("exam"), v.literal("activity"), v.literal("other"),
  ) })),
  classes: v.array(v.object({ classId: v.id("classes"), studentIds: v.array(v.id("students")) })),
});
export const billingRunActor = v.object({
  userId: v.id("users"), membershipId: v.optional(v.id("branchMemberships")), personId: v.optional(v.id("persons")),
});
export const billingRunConflict = v.union(v.literal("class_unavailable"), v.literal("enrollment_changed"));
export const billingRunStop = v.union(v.literal("destination_changed"), v.literal("period_changed"));
export const billingRunRow = v.object({
  studentId: v.id("students"), name: v.union(v.string(), v.null()), enrollmentVersion: v.optional(v.string()),
  outcome: v.union(
    v.object({ status: v.literal("pending") }),
    v.object({ status: v.literal("blocked"), reason: v.union(billingRunConflict, billingRunStop) }),
    v.object({ status: v.literal("issued"), invoiceId: v.id("studentInvoices") }),
  ),
});

export const v2Finance = {
  billingRuns: defineTable({
    ...billingRunInput.omit("classes").fields,
    classes: v.array(v.object({ classId: v.id("classes"), name: v.string(), rows: v.array(billingRunRow) })),
    actor: billingRunActor, idempotencyKey: v.string(), requestVersion: v.string(), reviewedVersion: v.string(),
    periodVersion: v.string(), destinationVersion: v.string(),
    destination: v.union(v.null(), paymentInstructionsValidator),
    amountMinor: v.number(), savedAt: v.number(), confirmedAt: v.optional(v.number()),
    nextStep: v.number(), stopReason: v.optional(billingRunStop),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_actor", ["schoolId", "actor.userId", "actor.membershipId", "actor.personId"]),
  sponsorProfiles: defineTable({
    schoolId: v.id("schools"), ...sponsorProfileFields,
    status: sponsorProfileStatus,
    linkedStudentIds: v.array(v.id("students")),
    // Gross deposits posted through the ledger writer; never used to compute available credit.
    totalCreditRecordedMinor: v.number(),
    createdAt: v.number(), updatedAt: v.number(),
    createdBy: v.id("users"), updatedBy: v.id("users"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_status", ["schoolId", "status"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["schoolId", "status"] }),

  sponsorProfileLedgerEntries: defineTable({
    schoolId: v.id("schools"),
    sponsorProfileId: v.id("sponsorProfiles"),
    sponsorCreditId: v.id("sponsorCredits"),
    entryId: v.id("ledgerEntries"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_profile", ["schoolId", "sponsorProfileId"]),

  sponsorProfileOperations: defineTable({
    schoolId: v.id("schools"), idempotencyKey: v.string(), requestHash: v.string(),
    sponsorProfileId: v.id("sponsorProfiles"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_key", ["schoolId", "idempotencyKey"]),

  transferInstructionProposals: defineTable({
    ...transferInstructionScope,
    selection: v.union(v.literal("all"), v.literal("selected")),
    bankAccountId: v.id("schoolBankAccounts"),
    destination: v.object({ bankName: v.string(), accountName: v.string(), maskedAccountNumber: v.string() }),
    destinationVersion: v.string(),
    targets: v.array(transferInstructionTarget), counts: transferInstructionCounts,
    reviewedVersion: v.string(), idempotencyKey: v.string(), requestVersion: v.string(),
    requestedBy: v.id("users"), requestedByPersonId: v.optional(v.id("persons")),
    requestedByMembershipId: v.optional(v.id("branchMemberships")),
    requestedAt: v.number(), expiresAt: v.number(), reason: v.string(),
    decision: v.optional(v.object({
      kind: transferInstructionDecision, reason: v.optional(v.string()),
      decidedBy: v.id("users"), decidedAt: v.number(), idempotencyKey: v.string(), updatedCount: v.number(),
    })),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_decision", ["schoolId", "decision"]),

  ledgerEntries: defineTable({
    schoolId: v.id("schools"),
    // Pooled sponsorship receipts are school-scoped until allocated to a student.
    studentId: v.optional(v.id("students")),
    invoiceId: v.optional(v.id("studentInvoices")),
    kind: v.union(
      v.literal("opening_balance"), v.literal("charge"), v.literal("payment"),
      v.literal("sponsor_credit"), v.literal("sponsor_allocation"), v.literal("waiver"),
      v.literal("discount"), v.literal("reversal"), v.literal("adjustment"), v.literal("payment_refund"),
    ),
    currency: v.string(),
    amountMinor: v.number(),
    fundingSource,
    idempotencyKey: v.string(),
    request: v.string(),
    provider: v.optional(settlementProvider),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    externalSettlementRef: v.optional(v.string()),
    paymentId: v.optional(v.id("billingPayments")),
    receiptNumber: v.optional(v.string()),
    allocationReviewVersion: v.optional(v.string()),
    allocationSplit: v.optional(receiptAllocationSplit),
    // Present only when this Paystack family payment took the bill to zero at posting.
    closingInvoiceVersion: v.optional(v.number()),
    reversesEntryId: v.optional(v.id("ledgerEntries")),
    cumulativeRefundMinor: v.optional(v.number()),
    supersedesEntryId: v.optional(v.id("ledgerEntries")),
    sponsorCreditId: v.optional(v.id("sponsorCredits")),
    approvalRequestId: v.optional(v.id("approvalRequests")),
    reduction: v.optional(invoiceReductionSnapshot),
    actorUserId: v.optional(v.id("users")),
    actorRole: v.string(),
    reason: v.string(),
    externalReference: v.optional(v.string()),
    evidenceAssetId: v.optional(v.id("schoolAssets")),
    sponsorPaymentMethod: v.optional(v.union(v.literal("cash"), v.literal("bank_transfer"))),
    recordedAt: v.number(),
    // Applied effects are separate from receipts, which can include unapplied money.
    effect: v.optional(v.object({
      subtotalMinor: v.number(), paidMinor: v.number(),
      waiverMinor: v.number(), discountMinor: v.number(),
    })),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_provider_and_external_settlement_ref", ["schoolId", "provider", "externalSettlementRef"])
    .index("by_reverses_entry_id", ["reversesEntryId"])
    .index("by_supersedes_entry_id", ["supersedesEntryId"])
    .index("by_payment_id_and_kind", ["paymentId", "kind"]),

  sponsorCredits: defineTable({
    schoolId: v.id("schools"),
    entryId: v.id("ledgerEntries"),
    remainingMinor: v.number(),
    sponsorProfileId: v.optional(v.id("sponsorProfiles")),
  }).index("by_school", ["schoolId"]).index("by_entry_id", ["entryId"])
    .index("by_school_and_remaining_minor", ["schoolId", "remainingMinor"]),

  approvalRequests: defineTable({
    schoolId: v.id("schools"),
    kind: financeAdjustmentKind,
    targets: v.array(v.object({
      ...financeAdjustment.fields, version: v.string(),
    })),
    reduction: v.optional(invoiceReductionSnapshot),
    requestedBy: v.id("users"),
    requestedByPersonId: v.optional(v.id("persons")),
    requestedAt: v.number(),
    reason: v.string(),
    idempotencyKey: v.string(),
    decision: v.optional(v.object({
      kind: v.union(v.literal("approved"), v.literal("rejected")),
      decidedBy: v.id("users"),
      decidedAt: v.number(),
      idempotencyKey: v.string(),
      entryIds: v.array(v.id("ledgerEntries")),
    })),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_decision", ["schoolId", "decision"]),

  invoiceReductionPolicies: defineTable({
    schoolId: v.id("schools"), revision: v.number(), idempotencyKey: v.string(), savedAt: v.number(), savedBy: v.id("users"),
    sibling: v.optional(siblingReductionRule), directEnabled: v.boolean(), directCapMinor: v.optional(v.number()),
  }).index("by_school", ["schoolId"]).index("by_school_and_key", ["schoolId", "idempotencyKey"])
    .index("by_school_and_sibling_effective_at", ["schoolId", "sibling.effectiveAt"]),

  unmatchedBillingTransfers: defineTable({
    schoolId: v.id("schools"), provider: settlementProvider,
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    externalSettlementRef: v.string(), amountMinor: v.number(), currency: v.string(),
    gatewayEventId: v.id("paymentGatewayEvents"),
    receivedAt: v.number(),
    actualPaystackFeeKobo: v.optional(v.number()),
    splitBreakdown: v.optional(v.object({
      routingMode: v.union(v.literal("mode_a_direct"), v.literal("mode_b_split")),
      schoolAmountKobo: v.number(),
      meloSaasFeeKobo: v.number(),
      meloConvenienceFeeKobo: v.number(),
      estimatedPaystackFeeKobo: v.number(),
      actualPaystackFeeKobo: v.optional(v.number()),
      grossAmountKobo: v.number(),
      billingPeriodKey: v.optional(v.string()),
      destinationAccount: v.optional(v.string()),
      invoiceId: v.optional(v.id("studentInvoices")),
      studentId: v.optional(v.id("students")),
      sessionId: v.optional(v.id("academicSessions")),
      termId: v.optional(v.id("academicTerms")),
      periodAllocations: v.optional(v.array(splitPeriodAllocation)),
    })),
    modeBMismatchReason: v.optional(v.string()),
    resolution: v.optional(v.object({
      paymentId: v.id("billingPayments"), idempotencyKey: v.string(), reason: v.string(),
      replaceEntryId: v.optional(v.id("ledgerEntries")),
      reviewedVersion: v.optional(v.string()),
    })),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_resolution", ["schoolId", "resolution"])
    .index("by_school_provider_mode_and_ref", ["schoolId", "provider", "providerMode", "externalSettlementRef"]),

  documentedArrearsReferences: defineTable({
    schoolId: v.id("schools"),
    invoiceId: v.id("studentInvoices"),
    normalizedReference: v.string(),
    sourceReference: v.string(),
    status: v.union(v.literal("active"), v.literal("released")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_and_reference_and_status", ["schoolId", "normalizedReference", "status"])
    .index("by_invoice", ["invoiceId"]),

  financeOperations: defineTable({
    schoolId: v.id("schools"), idempotencyKey: v.string(), request: v.string(),
    entryIds: v.array(v.id("ledgerEntries")),
    legacyPaymentId: v.optional(v.id("billingPayments")),
    batchCancellation: v.optional(v.object({ cancelledCount: v.number(), noticeCount: v.number() })),
  })
    .index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
