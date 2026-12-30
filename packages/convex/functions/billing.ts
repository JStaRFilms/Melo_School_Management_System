import { query, mutation, internalMutation, internalQuery, action, type ActionCtx, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { invoicePaymentInstructions } from "./foundation/bankInstructions";
import { api, internal } from "../_generated/api";
import { ConvexError, v, type Infer } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { fundingSource } from "../schema/v2Finance";
import { formatClassDisplayName } from "@school/shared/name-format";
import { getReadableUserName } from "./academic/studentNameCompat";
import { getAuthenticatedSchoolMembership, type ActiveMembershipContext } from "./academic/auth";
import { recordAuditEventHelper } from "./academic/audit";
import { snapshotInvoicePaymentInstructionsHelper } from "./academic/bankAccounts";
import { requireCapability } from "./academic/rbac";
import { finishFormDraft } from "./academic/drafts";
import { getActiveSession } from "./academic/sessionScope";
import {
  isStudentEnrolledInClassForSession,
  listActiveStudentsInClassForSession,
  studentMembershipReadBudget,
} from "./academic/studentClassMembership";
import {
  activeBillingProviderMode,
  billingFeePlanApplicationValidator,
  billingFeePlanBillingModeValidator,
  billingFeePlanValidator,
  billingGatewayEventValidator,
  billingInvoiceStatusValidator,
  billingInvoiceValidator,
  billingPaymentAttemptReconciliationSourceValidator,
  billingPaymentAttemptStatusValidator,
  billingPaymentAttemptValidator,
  billingPaymentMethodValidator,
  billingPaymentProviderValidator,
  billingPaymentProviderModeValidator,
  billingPaymentStatusValidator,
  billingPaymentValidator,
  billingPaystackProviderOverviewValidator,
  billingSettingsValidator,
  buildBillingInstallmentPolicy,
  buildBillingInstallmentSchedule,
  computeBillingInvoiceTotal,
  deriveBillingInvoiceStatus,
  generateBillingInvoiceNumber,
  minorToNaira,
  nairaToMinor,
  normalizeBillingAmount,
  normalizeBillingLineItems,
  normalizeBillingReference,
  normalizeBillingText,
  normalizeCurrencyCode,
  matchesReviewedPeriodAllocations,
  oldestFirstAttemptScope,
  periodAllocationsEqual,
  summarizeBillingCollections,
} from "./billingShared";
import { enqueueCampaign } from "./academic/comms";
import { billingNoticeMessage } from "./academic/commsTemplates";
import { resolveConfiguredEmailSender } from "./academic/emailSender";
import { billingEmailsPaused, billingNoticeDeliveryState, maxNoticeInvoices, noticeAudience, noticeInvoiceVersion } from "./billingNoticeEligibility";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import { createBillingGatewayAdapter, getMeloMasterPaystackSecretKey, isDefinitiveBillingGatewayRejection, type PaymentLinkResult } from "./billingGateway";
import {
  financeAudit, financeKey, financeOperationByKey, financeReason, invoiceVersion, findCompatibleReceipt, getInvoiceReceipt, ledgerByKey, ledgerBySettlement,
  hasPaystackReceiptInOtherMode, paymentLedgerEntry, paymentReversal, paystackTransfersForReference, postLedgerEntry, receiptStatus, requirePositiveMinor, unmatchedBySettlement,
  optionalInvoiceSelectionArgs, updateOptionalInvoiceSelection, type SplitPaymentMetadata,
} from "./billingLedger";
import { financeActor, financeInvoice, runFinanceBatch } from "./billingFinanceAccess";
import { familyOldestFirstQuote, quoteOldestFirstCheckout, resumableOldestFirstCheckout, reviewOldestFirstPayment } from "./billingOutstandingFees";
import { oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import { oldestFirstReview, settlementProvider } from "../schema/v2Finance";
import { portalCheckoutPeriod, splitRoutingModeValidator } from "../schema/v2SplitBilling";
import {
  applyPendingSettlementReversalsForRef,
  applyVerifiedRefundOrDisputeToSplitLedger,
  applyVerifiedSplitLedgerEffects,
  computeInvoiceSplitPricingContext,
  invoiceCheckoutQuote,
  resolveEffectiveSchoolRouting,
} from "./academic/splitBilling";
import { classifyInvoiceTransactionKind, nairaToKobo } from "./foundation/splitPricing";

const billingSummaryValidator = v.object({
  totalInvoiceAmount: v.number(),
  amountCollected: v.number(),
  outstandingBalance: v.number(),
  overdueInvoices: v.number(),
  paidInvoices: v.number(),
  unreconciledPayments: v.number(),
  manualPayments: v.number(),
  gatewayPayments: v.number(),
  invoiceCount: v.number(),
  paymentCount: v.number(),
  paymentAttemptCount: v.number(),
  pendingPaymentAttempts: v.number(),
  manualAttentionPaymentAttempts: v.number(),
  feePlanCount: v.number(),
  feePlanApplicationCount: v.number(),
  gatewayEventCount: v.number(),
});

const billingInvoiceRowValidator = v.object({
  invoice: billingInvoiceValidator,
  studentName: v.string(),
  className: v.string(),
  sessionName: v.string(),
  termName: v.string(),
});

const billingPaymentRowValidator = v.object({
  payment: billingPaymentValidator,
  invoiceNumber: v.string(),
  studentName: v.string(),
  className: v.string(),
  sessionName: v.string(),
  termName: v.string(),
});

const billingPaymentAttemptRowValidator = v.object({
  attempt: billingPaymentAttemptValidator,
  invoiceNumber: v.string(),
  studentName: v.string(),
  className: v.string(),
  sessionName: v.string(),
  termName: v.string(),
});

const billingPaymentAttemptUpsertValidator = v.object({
  checkoutOrigin: v.optional(v.literal("family_portal")),
  checkoutPeriod: portalCheckoutPeriod,
  schoolId: v.id("schools"),
  oldestFirstReview: v.optional(oldestFirstReview),
  invoiceId: v.id("studentInvoices"),
  provider: billingPaymentProviderValidator,
  reference: v.string(),
  gatewayReference: v.optional(v.union(v.string(), v.null())),
  authorizationUrl: v.optional(v.union(v.string(), v.null())),
  accessCode: v.optional(v.union(v.string(), v.null())),
  amount: v.optional(v.number()),
  currency: v.optional(v.string()),
  status: v.optional(billingPaymentAttemptStatusValidator),
  reconciliationSource: v.optional(billingPaymentAttemptReconciliationSourceValidator),
  checkoutPayload: v.optional(v.any()),
  callbackUrl: v.optional(v.union(v.string(), v.null())),
  paymentId: v.optional(v.union(v.id("billingPayments"), v.null())),
  gatewayEventId: v.optional(v.union(v.id("paymentGatewayEvents"), v.null())),
  providerMode: v.optional(v.union(v.literal("test"), v.literal("live"), v.null())),
  routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"), v.null())),
  subaccountCode: v.optional(v.union(v.string(), v.null())),
  schoolAmountKobo: v.optional(v.union(v.number(), v.null())),
  meloSaasFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloConvenienceFeeKobo: v.optional(v.union(v.number(), v.null())),
  estimatedPaystackFeeKobo: v.optional(v.union(v.number(), v.null())),
  grossAmountKobo: v.optional(v.union(v.number(), v.null())),
  isPartialPayment: v.optional(v.union(v.boolean(), v.null())),
  billingPeriodKey: v.optional(v.union(v.string(), v.null())),
  lastCheckedAt: v.optional(v.union(v.number(), v.null())),
  resolvedAt: v.optional(v.union(v.number(), v.null())),
  resolutionMessage: v.optional(v.union(v.string(), v.null())),
});

const feePlanClassOptionValidator = v.object({
  _id: v.id("classes"),
  name: v.string(),
});

const billingFeePlanApplicationRowValidator = v.object({
  application: billingFeePlanApplicationValidator,
  feePlanName: v.string(),
  className: v.string(),
  sessionName: v.string(),
  termName: v.string(),
});

const billingDashboardValidator = v.object({
  school: v.object({
    id: v.id("schools"),
    name: v.string(),
    slug: v.string(),
    address: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
  }),
  settings: billingSettingsValidator,
  paymentGateway: v.union(billingPaystackProviderOverviewValidator, v.null()),
  summary: billingSummaryValidator,
  feePlans: v.array(billingFeePlanValidator),
  applications: v.array(billingFeePlanApplicationRowValidator),
  invoices: v.array(billingInvoiceRowValidator),
  payments: v.array(billingPaymentRowValidator),
  paymentAttempts: v.array(billingPaymentAttemptRowValidator),
  gatewayEvents: v.array(billingGatewayEventValidator),
});

const billingSettingsUpdateValidator = v.object({
  schoolId: v.optional(v.id("schools")),
  invoicePrefix: v.string(),
  defaultCurrency: v.string(),
  defaultDueDays: v.number(),
  paymentProviderMode: billingPaymentProviderModeValidator,
  allowManualPayments: v.boolean(),
  allowOnlinePayments: v.boolean(),
});

const createFeePlanValidator = v.object({
  schoolId: v.optional(v.id("schools")),
  allowPartialPayments: v.optional(v.boolean()),
  firstPaymentMinMinor: v.optional(v.number()),
  draftId: v.optional(v.id("formDrafts")),
  expectedDraftRevision: v.optional(v.number()),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
  name: v.string(),
  description: v.optional(v.string()),
  currency: v.optional(v.string()),
  billingMode: v.optional(billingFeePlanBillingModeValidator),
  targetClassIds: v.optional(v.array(v.id("classes"))),
  lineItems: v.array(
    v.object({
      label: v.string(),
      amount: v.number(),
      category: v.optional(
        v.union(
          v.literal("tuition"),
          v.literal("boarding"),
          v.literal("transport"),
          v.literal("exam"),
          v.literal("activity"),
          v.literal("other")
        )
      ),
      isOptional: v.optional(v.boolean()),
    })
  ),
  installmentPolicy: v.optional(
    v.object({
      enabled: v.optional(v.boolean()),
      installmentCount: v.optional(v.number()),
      intervalDays: v.optional(v.number()),
      firstDueDays: v.optional(v.number()),
    })
  ),
});

const applyFeePlanValidator = v.object({
  schoolId: v.optional(v.id("schools")),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
  feePlanId: v.id("feePlans"),
  classId: v.id("classes"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  notes: v.optional(v.string()),
});

const applyFeePlanResultValidator = v.object({
  application: billingFeePlanApplicationValidator,
  createdCount: v.number(),
  skippedCount: v.number(),
});

const feePlanLifecycleResultValidator = v.object({
  feePlanId: v.id("feePlans"),
  status: v.union(v.literal("active"), v.literal("archived"), v.literal("deleted")),
});

const deleteUnusedFeePlanResultValidator = v.object({
  feePlanId: v.id("feePlans"),
  status: v.union(v.literal("archived"), v.literal("deleted")),
  hasMore: v.boolean(),
  continueRunId: v.union(v.id("feePlanLifecycleRuns"), v.null()),
});

const revokeFeePlanInvoicesResultValidator = v.object({
  feePlanId: v.id("feePlans"),
  revokedCount: v.number(),
  hasMore: v.boolean(),
  continueRunId: v.union(v.id("feePlanLifecycleRuns"), v.null()),
});

const feePlanPeriodFields = {
  feePlanId: v.id("feePlans"),
  classId: v.id("classes"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
};

const createInvoiceValidator = v.object({
  ...feePlanPeriodFields,
  schoolId: v.optional(v.id("schools")),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
  studentId: v.id("students"),
  waiverAmount: v.optional(v.number()),
  discountAmount: v.optional(v.number()),
  dueDate: v.optional(v.number()),
  notes: v.optional(v.string()),
});

const manualPaymentValidator = v.object({
  schoolId: v.optional(v.id("schools")),
  invoiceId: v.id("studentInvoices"),
  reference: v.string(),
  amountReceived: v.number(),
  idempotencyKey: v.optional(v.string()),
  settlementProvider: v.optional(settlementProvider),
  externalSettlementRef: v.optional(v.string()),
  fundingSource: v.optional(v.union(v.literal("family"), v.literal("grant"), v.literal("loan"))),
  paymentMethod: billingPaymentMethodValidator,
  receivedAt: v.optional(v.number()),
  payerName: v.optional(v.string()),
  payerEmail: v.optional(v.string()),
  notes: v.optional(v.string()),
});

const gatewayEventInputValidator = v.object({
  schoolId: v.id("schools"),
  provider: billingPaymentProviderValidator,
  eventId: v.string(),
  eventType: v.string(),
  reference: v.string(),
  invoiceNumber: v.optional(v.string()),
  invoiceId: v.optional(v.id("studentInvoices")),
  gatewayReference: v.optional(v.string()),
  providerMode: v.optional(v.union(v.literal("test"), v.literal("live"), v.null())),
  amountReceived: v.optional(v.number()),
  amountMinor: v.optional(v.number()),
  currency: v.optional(v.string()),
  actualPaystackFeeKobo: v.optional(v.number()),
  verifiedRoutingMode: v.optional(splitRoutingModeValidator),
  financialOutcome: v.optional(v.union(v.literal("refunded"), v.literal("reversed"))),
  payerName: v.optional(v.string()),
  payerEmail: v.optional(v.string()),
  rawBody: v.string(),
  payload: v.any(),
  signatureValid: v.boolean(),
  verificationMessage: v.optional(v.string()),
  attemptReconciliationSource: v.optional(
    v.union(v.literal("return_page"), v.literal("webhook"), v.literal("admin_poll"))
  ),
  receivedAt: v.optional(v.number()),
});

const portalPaymentVerificationResultValidator = v.object({
  reference: v.string(),
  verificationStatus: v.union(
    v.literal("verified"),
    v.literal("rejected"),
    v.literal("ignored")
  ),
  invoiceNumber: v.union(v.string(), v.null()),
  paymentRecorded: v.boolean(),
  message: v.string(),
});

function assertAdmin(user: { isSchoolAdmin: boolean }) {
  if (!user.isSchoolAdmin) {
    throw new ConvexError("Admin access required");
  }
}

async function getAuthorizedBillingViewer(
  ctx: QueryCtx | MutationCtx,
  capability: string,
  schoolId?: Id<"schools">,
) {
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId });
  const authorization = await requireCapability(ctx, viewer.schoolId, capability);
  return { ...viewer, effectiveCapabilities: authorization.effectiveCapabilities };
}

function getInvoiceDisplayName(invoiceNumber: string) {
  return invoiceNumber.trim() || "Unnumbered invoice";
}

function getSchoolPrefix(school: { name: string; slug: string }, settings: { invoicePrefix: string } | null) {
  return normalizeBillingText(settings?.invoicePrefix) ?? school.slug.trim().toUpperCase();
}

function buildSchoolDisplayName(student: { name?: string | null; firstName?: string | null; lastName?: string | null }) {
  const displayName = getReadableUserName(student as any).displayName;
  return displayName || student.name || "Unnamed student";
}

export function invoiceDocToReturn(invoice: Doc<"studentInvoices">) {
  return {
    paymentInstructions: invoicePaymentInstructions(invoice),
    _id: invoice._id,
    schoolId: invoice.schoolId,
    allowPartialPayments: invoice.allowPartialPayments,
    firstPaymentMinMinor: invoice.firstPaymentMinMinor,
    feePlanId: invoice.feePlanId,
    origin: invoice.origin,
    feePlanApplicationId: invoice.feePlanApplicationId ?? null,
    requiresOldestFirstPayment: Boolean(invoice.manualOutstandingFee),
    studentId: invoice.studentId,
    classId: invoice.classId,
    sessionId: invoice.sessionId,
    termId: invoice.termId,
    invoiceNumber: invoice.invoiceNumber,
    feePlanNameSnapshot: invoice.feePlanNameSnapshot,
    currency: invoice.currency,
    lineItems: invoice.lineItems,
    installmentSchedule: invoice.installmentSchedule,
    subtotal: invoice.subtotal,
    waiverAmount: invoice.waiverAmount,
    discountAmount: invoice.discountAmount,
    totalAmount: invoice.totalAmount,
    amountPaid: invoice.amountPaid,
    balanceDue: invoice.balanceDue,
    status: invoice.status,
    dueDate: invoice.dueDate,
    issuedAt: invoice.issuedAt,
    issuedBy: invoice.issuedBy,
    notes: invoice.notes ?? null,
    lastPaymentId: invoice.lastPaymentId ?? null,
    lastPaymentAt: invoice.lastPaymentAt ?? null,
    revokedAt: invoice.revokedAt ?? null,
    revokedBy: invoice.revokedBy ?? null,
    revocationReason: invoice.revocationReason ?? null,
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
  };
}

function paymentDocToReturn(payment: Doc<"billingPayments">, status = payment.status) {
  return {
    _id: payment._id,
    schoolId: payment.schoolId,
    invoiceId: payment.invoiceId,
    reference: payment.reference,
    gatewayReference: payment.gatewayReference ?? null,
    provider: payment.provider ?? null,
    paymentMethod: payment.paymentMethod,
    fundingSource: payment.fundingSource,
    amountReceived: payment.amountReceived,
    amountApplied: payment.amountApplied,
    allocationSplit: payment.allocationSplit,
    unappliedAmount: payment.unappliedAmount,
    routingMode: payment.routingMode ?? null,
    grossAmountKobo: payment.grossAmountKobo ?? null,
    portalServiceFeeKobo: payment.portalServiceFeeKobo ?? null,
    meloSaasFeeKobo: payment.meloSaasFeeKobo ?? null,
    meloConvenienceFeeKobo: payment.meloConvenienceFeeKobo ?? null,
    paystackFeeKobo: payment.paystackFeeKobo ?? null,
    applicationStatus: payment.applicationStatus,
    status,
    payerName: payment.payerName ?? null,
    payerEmail: payment.payerEmail ?? null,
    receivedAt: payment.receivedAt,
    recordedBy: payment.recordedBy ?? null,
    reconciliationStatus: payment.reconciliationStatus,
    reconciledBy: payment.reconciledBy ?? null,
    providerMode: null,
    reconciledAt: payment.reconciledAt ?? null,
    notes: payment.notes ?? null,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

function billingPaymentAttemptDocToReturn(attempt: any) {
  return {
    _id: attempt._id,
    schoolId: attempt.schoolId,
    invoiceId: attempt.invoiceId,
    provider: attempt.provider,
    reference: attempt.reference,
    gatewayReference: attempt.gatewayReference ?? null,
    authorizationUrl: attempt.authorizationUrl ?? null,
    accessCode: attempt.accessCode ?? null,
    amount: attempt.amount,
    currency: attempt.currency,
    status: attempt.status,
    reconciliationSource: attempt.reconciliationSource ?? null,
    checkoutPayload: attempt.checkoutPayload,
    callbackUrl: attempt.callbackUrl ?? null,
    paymentId: attempt.paymentId ?? null,
    gatewayEventId: attempt.gatewayEventId ?? null,
    providerMode: attempt.providerMode ?? null,
    routingMode: attempt.routingMode ?? null,
    subaccountCode: attempt.subaccountCode ?? null,
    schoolAmountKobo: attempt.schoolAmountKobo ?? null,
    meloSaasFeeKobo: attempt.meloSaasFeeKobo ?? null,
    meloConvenienceFeeKobo: attempt.meloConvenienceFeeKobo ?? null,
    estimatedPaystackFeeKobo: attempt.estimatedPaystackFeeKobo ?? null,
    grossAmountKobo: attempt.grossAmountKobo ?? null,
    isPartialPayment: attempt.isPartialPayment ?? null,
    billingPeriodKey: attempt.billingPeriodKey ?? null,
    lastCheckedAt: attempt.lastCheckedAt ?? null,
    resolvedAt: attempt.resolvedAt ?? null,
    resolutionMessage: attempt.resolutionMessage ?? null,
    createdAt: attempt.createdAt,
    updatedAt: attempt.updatedAt,
  };
}

type FeePlanUsageSummary = {
  applicationCount: number;
  invoiceCount: number;
  revocableInvoiceCount: number;
  blockedPaidInvoiceCount: number;
  cancelledInvoiceCount: number;
  canDelete: boolean;
};

function buildFeePlanUsageById(
  invoices: Doc<"studentInvoices">[],
  applications: Doc<"feePlanApplications">[],
) {
  const summaries = new Map<string, FeePlanUsageSummary>();
  const getSummary = (feePlanId: Id<"feePlans">) => {
    const key = String(feePlanId);
    const existing = summaries.get(key);
    if (existing) return existing;
    const created: FeePlanUsageSummary = {
      applicationCount: 0,
      invoiceCount: 0,
      revocableInvoiceCount: 0,
      blockedPaidInvoiceCount: 0,
      cancelledInvoiceCount: 0,
      canDelete: true,
    };
    summaries.set(key, created);
    return created;
  };

  for (const invoice of invoices) {
    if (!invoice.feePlanId) continue;
    const summary = getSummary(invoice.feePlanId);
    summary.invoiceCount += 1;
    summary.canDelete = false;
    if (
      invoice.amountPaid > 0 ||
      invoice.status === "paid" ||
      invoice.status === "partially_paid"
    ) {
      summary.blockedPaidInvoiceCount += 1;
    } else if (invoice.status === "cancelled") {
      summary.cancelledInvoiceCount += 1;
    } else if (invoice.status !== "waived") {
      summary.revocableInvoiceCount += 1;
    }
  }
  for (const application of applications) {
    const summary = getSummary(application.feePlanId);
    summary.applicationCount += 1;
    summary.canDelete = false;
  }

  return summaries;
}

function feePlanDocToReturn(feePlan: any, usage?: FeePlanUsageSummary) {
  return {
    bankAccountId: feePlan.bankAccountId,
    _id: feePlan._id,
    schoolId: feePlan.schoolId,
    name: feePlan.name,
    description: feePlan.description ?? null,
    currency: feePlan.currency,
    billingMode: feePlan.billingMode ?? "class_default",
    targetClassIds: feePlan.targetClassIds ?? [],
    lineItems: feePlan.lineItems,
    allowPartialPayments: feePlan.allowPartialPayments,
    firstPaymentMinMinor: feePlan.firstPaymentMinMinor,
    installmentPolicy: feePlan.installmentPolicy,
    isActive: feePlan.isActive,
    ...(usage ? { usage } : {}),
    createdAt: feePlan.createdAt,
    updatedAt: feePlan.updatedAt,
    createdBy: feePlan.createdBy,
    updatedBy: feePlan.updatedBy,
  };
}

function feePlanApplicationDocToReturn(application: any) {
  return {
    _id: application._id,
    schoolId: application.schoolId,
    feePlanId: application.feePlanId,
    classId: application.classId,
    sessionId: application.sessionId,
    termId: application.termId,
    studentCount: application.studentCount,
    createdInvoiceCount: application.createdInvoiceCount,
    skippedInvoiceCount: application.skippedInvoiceCount,
    notes: application.notes ?? null,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
    createdBy: application.createdBy,
  };
}

function normalizeClassIdList(classIds?: Array<Id<"classes">>) {
  return [...new Set((classIds ?? []).map((classId) => String(classId)))] as Array<Id<"classes">>;
}

function feePlanBillingMode(feePlan: any) {
  return (feePlan.billingMode ?? "class_default") as "class_default" | "manual_extra";
}

function feePlanTargetClassIds(feePlan: any) {
  return normalizeClassIdList(feePlan.targetClassIds ?? []);
}

async function authorizeFeePlanLifecycle(
  ctx: QueryCtx,
  requireInvoiceIssue = false,
  schoolId?: Id<"schools">,
) {
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId });
  const actor = await requireCapability(ctx, viewer.schoolId, "finance.fee_plans.manage");
  if (requireInvoiceIssue) {
    await requireCapability(ctx, viewer.schoolId, "finance.invoices.issue");
  }
  return { viewer, actor };
}

async function startOrResumeFeePlanLifecycleRun(
  ctx: MutationCtx,
  args: {
    runId?: Id<"feePlanLifecycleRuns"> | null;
    schoolId: Id<"schools">;
    feePlanId: Id<"feePlans">;
    actorUserId: Id<"users">;
    operation: "delete_unused" | "revoke_invoices";
    lifecycleVersion: number;
    expectedName?: string;
    reason?: string;
  },
) {
  if (args.runId) {
    const run = await ctx.db.get(args.runId);
    if (
      !run ||
      run.schoolId !== args.schoolId ||
      run.feePlanId !== args.feePlanId ||
      run.actorUserId !== args.actorUserId ||
      run.operation !== args.operation ||
      run.lifecycleVersion !== args.lifecycleVersion ||
      run.expectedName !== args.expectedName ||
      run.reason !== args.reason
    ) {
      throw new ConvexError("Invalid fee-plan lifecycle continuation");
    }
    return { runId: run._id, cursor: run.cursor, lifecycleVersion: run.lifecycleVersion };
  }

  const now = Date.now();
  const runId = await ctx.db.insert("feePlanLifecycleRuns", {
    schoolId: args.schoolId,
    feePlanId: args.feePlanId,
    actorUserId: args.actorUserId,
    operation: args.operation,
    cursor: null,
    lifecycleVersion: args.lifecycleVersion,
    ...(args.expectedName !== undefined ? { expectedName: args.expectedName } : {}),
    ...(args.reason !== undefined ? { reason: args.reason } : {}),
    createdAt: now,
    updatedAt: now,
  });
  return { runId, cursor: null, lifecycleVersion: args.lifecycleVersion };
}

async function recordFeePlanLifecycleAudit(
  ctx: MutationCtx,
  actor: ActiveMembershipContext,
  args: {
    schoolId: Id<"schools">;
    feePlanId: Id<"feePlans">;
    action: string;
    summary: string;
  },
) {
  const actorPerson = actor.personId ? await ctx.db.get(actor.personId) : null;
  const actorUser = actor.userId ? await ctx.db.get(actor.userId) : null;
  await recordAuditEventHelper(ctx, {
    schoolId: args.schoolId,
    actorKind: "user",
    actorPersonId: actor.personId,
    actorMembershipId: actor.membershipId,
    actorEmailSnapshot: actorPerson?.email ?? actorUser?.email ?? actor.role,
    module: "finance",
    action: `fee_plan.${args.action}`,
    targetType: "feePlans",
    targetId: String(args.feePlanId),
    outcome: "success",
    safeSummary: args.summary,
    retentionClass: "permanent_statutory",
  });
}

async function createInvoiceFromFeePlanRecord(args: {
  ctx: MutationCtx;
  school: { _id: Id<"schools">; name: string; slug: string };
  settingsRecord: any;
  feePlan: Doc<"feePlans">;
  student: any;
  classDoc: any;
  session: any;
  term: any;
  issuedAt?: number;
  waiverAmount?: number;
  discountAmount?: number;
  dueDate?: number;
  defaultDueDays?: number;
  notes?: string | null;
  applicationId?: Id<"feePlanApplications">;
  issuedBy: Id<"users">;
  bankAccountId?: Id<"schoolBankAccounts">;
}) {
  if (!args.feePlan.isActive) {
    throw new ConvexError("Archived fee plans cannot generate invoices");
  }

  const issuedAt = args.issuedAt ?? Date.now();
  if ((args.waiverAmount ?? 0) !== 0 || (args.discountAmount ?? 0) !== 0) {
    throw new ConvexError("Issue the invoice before requesting a waiver or discount approval");
  }
  if (args.feePlan.lineItems.some((item: Doc<"feePlans">["lineItems"][number]) => item.amount < 0)) {
    throw new ConvexError("Use a fee plan without negative items and request approval for discounts");
  }
  const lineItems = args.feePlan.lineItems.map(item =>
    item.isOptional ? { ...item, isSelected: item.isSelected ?? false } : item);
  const total = computeBillingInvoiceTotal({ lineItems });
  const dueDate =
    args.dueDate ??
    issuedAt +
      Math.max(
        1,
        args.defaultDueDays ?? args.settingsRecord?.defaultDueDays ?? args.feePlan.installmentPolicy.firstDueDays ?? 14
      ) *
        24 *
        60 *
        60 *
        1000;
  const installmentSchedule = buildBillingInstallmentSchedule({
    totalAmount: total.totalAmount,
    policy: args.feePlan.installmentPolicy,
    issuedAt,
  });

  const normalizedNotes = normalizeBillingText(args.notes);
  const invoiceId = await args.ctx.db.insert("studentInvoices", {
    schoolId: args.school._id,
    feePlanId: args.feePlan._id,
    origin: "fee_plan",
    allowPartialPayments: args.feePlan.allowPartialPayments ?? (await resolveEffectiveSchoolRouting(args.ctx, args.school._id)).allowPartialPayments,
    firstPaymentMinMinor: args.feePlan.firstPaymentMinMinor,
    ledgerVersion: 0,
    ...(args.applicationId ? { feePlanApplicationId: args.applicationId } : {}),
    studentId: args.student._id,
    classId: args.classDoc._id,
    sessionId: args.session._id,
    termId: args.term._id,
    invoiceNumber: "",
    feePlanNameSnapshot: args.feePlan.name,
    currency: args.feePlan.currency,
    lineItems,
    installmentSchedule,
    subtotal: 0,
    waiverAmount: 0,
    discountAmount: 0,
    totalAmount: 0,
    amountPaid: 0,
    balanceDue: 0,
    status: "issued",
    dueDate,
    issuedAt,
    issuedBy: args.issuedBy,
    ...(normalizedNotes ? { notes: normalizedNotes } : {}),
    createdAt: issuedAt,
    updatedAt: issuedAt,
  });

  const invoice = await args.ctx.db.get("studentInvoices", invoiceId);
  if (!invoice) throw new ConvexError("Invoice not found");
  await postLedgerEntry(args.ctx, {
    kind: "charge", invoice, schoolId: invoice.schoolId,
    idempotencyKey: `charge:${invoiceId}`, request: String(invoiceId),
    amountMinor: nairaToMinor(total.totalAmount), actor: { userId: args.issuedBy, role: "school_finance" },
    reason: "Issued from a fee plan",
  });
  await snapshotInvoicePaymentInstructionsHelper(args.ctx, invoiceId, args.bankAccountId ?? args.feePlan.bankAccountId);

  const invoiceNumber = generateBillingInvoiceNumber({
    prefix: getSchoolPrefix(args.school, args.settingsRecord),
    invoiceId: String(invoiceId),
  });

  await args.ctx.db.patch(invoiceId, {
    invoiceNumber,
    updatedAt: Date.now(),
  });

  return await args.ctx.db.get(invoiceId);
}

function billingSettingsDocToReturn(settings: any) {
  return {
    _id: settings._id,
    schoolId: settings.schoolId,
    invoicePrefix: settings.invoicePrefix,
    defaultCurrency: settings.defaultCurrency,
    defaultDueDays: settings.defaultDueDays ?? 14,
    preferredProvider: settings.preferredProvider,
    paymentProviderMode: settings.paymentProviderMode ?? "test",
    allowManualPayments: settings.allowManualPayments,
    allowOnlinePayments: settings.allowOnlinePayments,
    createdAt: settings.createdAt,
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy ?? null,
  };
}

function gatewayEventDocToReturn(event: any) {
  return {
    _id: event._id,
    schoolId: event.schoolId,
    provider: event.provider,
    eventId: event.eventId,
    eventType: event.eventType,
    reference: event.reference,
    invoiceNumber: event.invoiceNumber ?? null,
    invoiceId: event.invoiceId ?? null,
    paymentId: event.paymentId ?? null,
    providerMode: event.providerMode ?? null,
    signatureValid: event.signatureValid,
    verificationStatus: event.verificationStatus,
    processedAt: event.processedAt ?? null,
    verificationMessage: event.verificationMessage ?? null,
    receivedAt: event.receivedAt,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}

function parsePaystackMetadata(rawMetadata: unknown) {
  if (!rawMetadata) {
    return {} as Record<string, unknown>;
  }

  if (typeof rawMetadata === "string") {
    try {
      const parsed = JSON.parse(rawMetadata) as unknown;
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {} as Record<string, unknown>;
    }

    return {} as Record<string, unknown>;
  }

  if (typeof rawMetadata === "object") {
    return rawMetadata as Record<string, unknown>;
  }

  return {} as Record<string, unknown>;
}

function extractPaystackVerificationMetadata(payload: any) {
  const data = payload?.data ?? {};
  const metadata = parsePaystackMetadata(data?.metadata ?? payload?.metadata ?? {});

  return {
    schoolId: normalizeBillingText(metadata.schoolId ?? payload?.schoolId),
    invoiceId: normalizeBillingText(metadata.invoiceId),
    invoiceNumber: normalizeBillingText(metadata.invoiceNumber),
    payerEmail: normalizeBillingText(
      data?.customer?.email ?? data?.authorization?.customer_email ?? metadata.email
    ),
    payerName: normalizeBillingText(
      data?.customer?.name ?? metadata.payerName ?? data?.customer?.first_name
    ),
  };
}

function buildPaystackEventId(payload: any, fallbackReference: string) {
  const data = payload?.data ?? {};
  const eventMarker = normalizeBillingText(data.id ?? payload?.event_id) ?? fallbackReference;
  return `paystack:${eventMarker}`;
}

type PaystackReferenceContext = {
  schoolId: Id<"schools">;
  invoiceId: Id<"studentInvoices">;
  invoiceNumber: string;
  mode: "test" | "live";
  routingMode?: "mode_a_direct" | "mode_b_split";
};

async function verifyPaystackReferenceHttp(
  ctx: any,
  reference: string,
  options?: {
    expectedSchoolId?: Id<"schools"> | null;
    expectedInvoiceId?: Id<"studentInvoices">;
    attemptReconciliationSource?: "return_page" | "webhook" | "admin_poll";
    prefetchedReferenceContext?: PaystackReferenceContext | null;
    prefetchedSecretKeys?: Partial<Record<"test" | "live", string | null>>;
  }
) {
  const referenceContext: PaystackReferenceContext | null =
    options?.prefetchedReferenceContext !== undefined
      ? options.prefetchedReferenceContext
      : await ctx.runQuery(
          (internal as any).functions.billingProviders.resolveSchoolPaystackReferenceContextInternal,
          {
            reference,
          }
        );

  if (!referenceContext) {
    throw new ConvexError("Verified Paystack payment could not be resolved to a school invoice");
  }

  if (options?.expectedSchoolId && String(options.expectedSchoolId) !== String(referenceContext.schoolId)) {
    throw new ConvexError("Cross-school access denied");
  }

  if (options?.expectedInvoiceId && options.expectedInvoiceId !== referenceContext.invoiceId) {
    throw new ConvexError("Payment reference no longer matches the invoice");
  }

  const usesMeloMasterKey = referenceContext.routingMode === "mode_b_split";
  let activeSecretKey: string | null = null;
  if (usesMeloMasterKey) {
    activeSecretKey = getMeloMasterPaystackSecretKey(referenceContext.mode);
  } else if (
    options?.prefetchedSecretKeys &&
    referenceContext.mode in options.prefetchedSecretKeys
  ) {
    activeSecretKey = options.prefetchedSecretKeys[referenceContext.mode] ?? null;
  } else {
    const gatewayContext: any = await ctx.runQuery(
      (internal as any).functions.billingProviders.resolveSchoolPaystackGatewaySecretContextInternal,
      {
        schoolId: referenceContext.schoolId,
        mode: referenceContext.mode,
        purpose:
          options?.attemptReconciliationSource === "webhook"
            ? "webhook_verification"
            : "payment_verification",
      }
    );
    activeSecretKey = gatewayContext?.activeSecretKey ?? null;
  }

  if (!activeSecretKey) {
    throw new ConvexError(
      usesMeloMasterKey
        ? `Melo master Paystack (${referenceContext.mode}) credentials are not configured`
        : "Paystack merchant credentials are not configured for this school"
    );
  }

  const gateway = createBillingGatewayAdapter({
    provider: "paystack",
    secretKey: activeSecretKey,
    mode: referenceContext.mode,
  });
  const verification = await gateway.verifyPayment(reference, { requireCurrency: true });
  if (verification.reference !== normalizeBillingReference(reference)) {
    throw new ConvexError("Paystack verification did not match the payment reference");
  }
  const payload = verification.raw as any;
  const metadata = extractPaystackVerificationMetadata(payload);

  if (metadata.schoolId && String(metadata.schoolId) !== String(referenceContext.schoolId)) {
    throw new ConvexError("Verified invoice reference does not belong to the resolved school");
  }

  if (metadata.invoiceId && String(metadata.invoiceId) !== String(referenceContext.invoiceId)) {
    throw new ConvexError("Verified invoice reference does not belong to the resolved invoice");
  }

  if (metadata.invoiceNumber && String(metadata.invoiceNumber) !== String(referenceContext.invoiceNumber)) {
    throw new ConvexError("Verified invoice reference does not belong to the resolved invoice number");
  }

  const data = payload?.data ?? {};
  const eventType =
    verification.status === "success"
      ? "charge.success"
      : `payment.${normalizeBillingText(data.status) ?? "unknown"}`;

  return {
    schoolId: referenceContext.schoolId,
    provider: "paystack" as const,
    providerMode: referenceContext.mode,
    eventId: buildPaystackEventId(payload, verification.reference),
    eventType,
    reference: verification.reference,
    invoiceId: referenceContext.invoiceId,
    invoiceNumber: referenceContext.invoiceNumber,
    gatewayReference: verification.reference,
    amountMinor: verification.amountMinor,
    currency: verification.currency,
    ...(verification.feesMinor !== null ? { actualPaystackFeeKobo: verification.feesMinor } : {}),
    payerName: metadata.payerName,
    payerEmail: metadata.payerEmail,
    rawBody: JSON.stringify(payload),
    payload,
    signatureValid: true,
    verificationMessage: "Paystack verify endpoint confirmed payment",
    attemptReconciliationSource: options?.attemptReconciliationSource ?? ("return_page" as const),
    receivedAt: Date.now(),
  };
}

async function verifyPaystackReferenceAndReconcile(
  ctx: any,
  reference: string,
  options?: {
    expectedSchoolId?: Id<"schools"> | null;
    expectedInvoiceId?: Id<"studentInvoices">;
    attemptReconciliationSource?: "return_page" | "webhook" | "admin_poll";
    prefetchedReferenceContext?: PaystackReferenceContext | null;
    prefetchedSecretKeys?: Partial<Record<"test" | "live", string | null>>;
  }
): Promise<{
  event: any;
  invoice: any;
  payment: any;
}> {
  const eventArgs = await verifyPaystackReferenceHttp(ctx, reference, options);
  return await ctx.runMutation(
    (internal as any).functions.billing.recordVerifiedGatewayEventInternal,
    eventArgs
  );
}

export const resolveUnmatchedWebhookSchoolInternal = internalQuery({
  args: { schoolId: v.string() },
  returns: v.union(v.id("schools"), v.null()),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("schools", args.schoolId);
    return id && await ctx.db.get("schools", id) ? id : null;
  },
});

export const resolveBillingInvoiceForWebhookInternal = internalQuery({
  args: {
    schoolId: v.optional(v.id("schools")),
    invoiceId: v.optional(v.id("studentInvoices")),
    invoiceNumber: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.object({
      schoolId: v.id("schools"),
      invoiceId: v.id("studentInvoices"),
      invoiceNumber: v.string(),
    })
  ),
  handler: async (ctx, args) => {
    if (args.invoiceId) {
      const invoice = await ctx.db.get(args.invoiceId);
      if (!invoice || (args.schoolId && invoice.schoolId !== args.schoolId)) {
        return null;
      }

      return {
        schoolId: invoice.schoolId,
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
      };
    }

    if (args.invoiceNumber && args.schoolId) {
      const invoice = await ctx.db
        .query("studentInvoices")
        .withIndex("by_school_and_number", (q) =>
          q.eq("schoolId", args.schoolId!).eq("invoiceNumber", args.invoiceNumber!)
        )
        .first();
      if (!invoice) {
        return null;
      }

      return {
        schoolId: invoice.schoolId,
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
      };
    }

    return null;
  },
});

type InvoicePaymentLinkContext = {
  schoolId: Id<"schools">;
  schoolSlug: string;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  invoiceNumber: string;
  currency: string;
  mode: "test" | "live";
  pricing: Awaited<ReturnType<typeof computeInvoiceSplitPricingContext>>;
  quote: string;
};

const paymentLinkContextArgs = {
  schoolId: v.id("schools"), invoiceId: v.id("studentInvoices"), requestedAmount: v.optional(v.number()),
};
async function resolveInvoicePaymentLink(ctx: QueryCtx, args: {
  schoolId: Id<"schools">; invoiceId: Id<"studentInvoices">; requestedAmount?: number;
}): Promise<InvoicePaymentLinkContext | null> {
  const invoice = await ctx.db.get(args.invoiceId);
  if (!invoice || invoice.schoolId !== args.schoolId) return null;

  const school = await ctx.db.get(args.schoolId);
  if (!school) return null;

  const settings = await ctx.db.query("schoolBillingSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", invoice.schoolId)).unique();
  if (!settings?.allowOnlinePayments) {
    throw new ConvexError("Online payments are not enabled for this school");
  }
  if (settings.preferredProvider !== "paystack") {
    throw new ConvexError("This school is not configured for Paystack online payments");
  }
  if (invoice.manualOutstandingFee) throw new ConvexError("Review the oldest unpaid bills before starting checkout");
  if (invoice.status === "draft" || invoice.status === "cancelled" || invoice.status === "waived" || invoice.status === "paid") {
    throw new ConvexError("Only unpaid school invoices can receive an online payment link");
  }

  const amount = normalizeBillingAmount(args.requestedAmount ?? invoice.balanceDue);
  if (amount <= 0) throw new ConvexError("Payment amount must be greater than zero");
  if (amount > invoice.balanceDue) {
    throw new ConvexError(`Payment link amount cannot exceed the outstanding balance of ${invoice.balanceDue.toFixed(2)}`);
  }

  const mode = settings.paymentProviderMode ?? "test";
  let pricing: InvoicePaymentLinkContext["pricing"];
  try {
    pricing = await computeInvoiceSplitPricingContext(ctx, {
      schoolId: school._id,
      studentId: invoice.studentId,
      sessionId: invoice.sessionId,
      termId: invoice.termId,
      balanceDueKobo: nairaToKobo(invoice.balanceDue),
      requestedAmountKobo: nairaToKobo(amount),
      currency: invoice.currency,
      mode,
      transactionKind: classifyInvoiceTransactionKind(invoice.lineItems),
      invoice,
    });
  } catch (error) {
    if (error instanceof Error && !(error instanceof ConvexError)) throw new ConvexError(error.message);
    throw error;
  }
  return {
    schoolId: school._id,
    schoolSlug: school.slug,
    sessionId: invoice.sessionId,
    termId: invoice.termId,
    invoiceNumber: invoice.invoiceNumber,
    currency: invoice.currency,
    mode,
    pricing,
    quote: invoiceCheckoutQuote(invoice, mode, pricing),
  };
}

export const resolveBillingInvoiceForPaymentLinkInternal = internalQuery({
  args: paymentLinkContextArgs,
  handler: resolveInvoicePaymentLink,
});

// Targeted deduplicated label loading for a bounded set of invoices and optional extra references,
// with the same school boundary checks, without scanning every student/user/class/session/term in the school.
async function loadInvoiceLabels(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  invoices: Doc<"studentInvoices">[],
  extraClassIds: Id<"classes">[] = [],
  extraSessionIds: Id<"academicSessions">[] = [],
  extraTermIds: Id<"academicTerms">[] = [],
) {
  const unique = <T,>(ids: T[]) => [...new Set(ids)];
  const [students, classes, sessions, terms] = await Promise.all([
    Promise.all(unique(invoices.map(invoice => invoice.studentId)).map(id => ctx.db.get("students", id))),
    Promise.all(unique([...invoices.map(invoice => invoice.classId), ...extraClassIds]).map(id => ctx.db.get("classes", id))),
    Promise.all(unique([...invoices.map(invoice => invoice.sessionId), ...extraSessionIds]).map(id => ctx.db.get("academicSessions", id))),
    Promise.all(unique([...invoices.map(invoice => invoice.termId), ...extraTermIds]).map(id => ctx.db.get("academicTerms", id))),
  ]);
  const schoolStudents = students.filter((student): student is Doc<"students"> => student?.schoolId === schoolId);
  const uniqueUserIds = unique(schoolStudents.map(student => student.userId));
  const users = await Promise.all(uniqueUserIds.map(id => ctx.db.get("users", id)));
  const usersById = new Map(
    users
      .filter((user): user is Doc<"users"> => user?.schoolId === schoolId)
      .map(user => [user._id, user])
  );
  const studentUserByStudentId = new Map<string, string>();
  for (const student of schoolStudents) {
    const user = usersById.get(student.userId);
    if (user) studentUserByStudentId.set(String(student._id), buildSchoolDisplayName(user));
  }
  const classNameById = new Map<string, string>();
  for (const classDoc of classes) {
    if (classDoc?.schoolId === schoolId) {
      classNameById.set(String(classDoc._id), formatClassDisplayName({ gradeName: classDoc.gradeName, classLabel: classDoc.classLabel, name: classDoc.name }));
    }
  }
  const sessionNameById = new Map<string, string>();
  for (const session of sessions) if (session?.schoolId === schoolId) sessionNameById.set(String(session._id), session.name);
  const termNameById = new Map<string, string>();
  for (const term of terms) if (term?.schoolId === schoolId) termNameById.set(String(term._id), term.name);
  return { studentUserByStudentId, classNameById, sessionNameById, termNameById };
}

async function loadInvoiceById(ctx: any, invoiceId: Id<"studentInvoices">) {
  return await ctx.db.get(invoiceId);
}

export async function loadBillingPaymentAttemptByReference(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  reference: string
) {
  return await ctx.db
    .query("billingPaymentAttempts")
    .withIndex("by_school_and_reference", (q) =>
      q.eq("schoolId", schoolId).eq("reference", reference)
    )
    .unique();
}

async function replayPayment(ctx: QueryCtx, invoice: Doc<"studentInvoices">, idempotencyKey: string, request: string) {
  const [entry, alias] = await Promise.all([
    ledgerByKey(ctx, invoice.schoolId, idempotencyKey), financeOperationByKey(ctx, invoice.schoolId, idempotencyKey),
  ]);
  if (!entry && !alias) return null;
  if ((entry ?? alias)?.request !== request) {
    throw new ConvexError("This request reference has already been used for different payment details");
  }
  const aliasEntryId = alias?.entryIds[0];
  const paymentId = entry?.paymentId ?? alias?.legacyPaymentId ??
    (aliasEntryId ? (await ctx.db.get("ledgerEntries", aliasEntryId))?.paymentId : undefined);
  if (!paymentId) throw new ConvexError("Payment receipt not found");
  return getInvoiceReceipt(ctx, invoice, paymentId);
}

export async function createPaymentAndAllocation(ctx: MutationCtx, args: {
  invoice: Doc<"studentInvoices">;
  provider: NonNullable<Doc<"ledgerEntries">["provider"]>;
  providerMode?: Doc<"ledgerEntries">["providerMode"];
  manualRequest?: string;
  reference: string;
  amountMinor: number;
  idempotencyKey: string;
  actor: { role: string; userId?: Id<"users"> };
  paymentMethod: Doc<"billingPayments">["paymentMethod"];
  receivedAt: number;
  payerEmail?: string;
  payerName?: string;
  notes?: string;
  gateway?: boolean;
  reconciled?: boolean;
  fundingSource?: "family" | "grant" | "loan";
  supersedesEntryId?: Id<"ledgerEntries">;
  oldestFirstAttemptId?: Id<"billingPaymentAttempts">;
  reviewRecovery?: { transferId: Id<"unmatchedBillingTransfers">; reviewedVersion: string };
  splitPaymentMetadata?: SplitPaymentMetadata;
}) {
  const { invoice, provider, reference, amountMinor, idempotencyKey, actor } = args;
  const schoolId = invoice.schoolId;
  requirePositiveMinor(amountMinor);
  const fundingSource = args.fundingSource ?? "family";
  const request = args.manualRequest ?? JSON.stringify([invoice._id, provider, args.providerMode, reference, amountMinor, fundingSource,
    args.supersedesEntryId, args.gateway ? null : [args.paymentMethod, args.notes, args.payerName, args.payerEmail],
    ...(args.oldestFirstAttemptId ? [args.oldestFirstAttemptId, args.reviewRecovery] : [])]);
  const replay = await replayPayment(ctx, invoice, idempotencyKey, request);
  if (replay) return replay;
  if (!args.supersedesEntryId && !await ledgerBySettlement(ctx, schoolId, provider, reference)) {
    const legacy = await findCompatibleReceipt(ctx, schoolId, provider, reference);
    if (legacy) {
      if (args.oldestFirstAttemptId || legacy.invoiceId !== invoice._id || nairaToMinor(legacy.amountReceived) !== amountMinor ||
          (legacy.fundingSource ?? "family") !== fundingSource ||
          (legacy.status !== "successful" && legacy.status !== "reconciled")) {
        throw new ConvexError("This settlement reference is already linked to different payment details");
      }
      await ctx.db.insert("financeOperations", { schoolId, idempotencyKey, request, entryIds: [], legacyPaymentId: legacy._id });
      return getInvoiceReceipt(ctx, invoice, legacy._id);
    }
  }
  const id = await postLedgerEntry(ctx, {
    schoolId, kind: "payment", invoice, amountMinor, fundingSource,
    provider, providerMode: args.providerMode, externalSettlementRef: reference, externalReference: reference, idempotencyKey,
    actor, request, reason: args.notes ?? (args.gateway ? "Verified online payment" : "Recorded offline payment"),
    receipt: {
      reference, paymentMethod: args.paymentMethod, receivedAt: args.receivedAt,
      payerName: args.payerName, payerEmail: args.payerEmail,
      splitPaymentMetadata: args.splitPaymentMetadata,
      reconciliationStatus: args.gateway && invoice.status === "cancelled" ? "flagged"
        : args.gateway || args.reconciled ? "reconciled" : "unreconciled",
    },
    allowUnapplied: args.gateway === true || args.reconciled === true,
    supersedesEntryId: args.supersedesEntryId,
    oldestFirstAttemptId: args.oldestFirstAttemptId, reviewRecovery: args.reviewRecovery,
  });
  const entry = await ctx.db.get("ledgerEntries", id);
  if (!entry?.paymentId) throw new ConvexError("Payment receipt not found");
  return getInvoiceReceipt(ctx, invoice, entry.paymentId);
}

async function upsertBillingPaymentAttemptRecord(args: {
  ctx: MutationCtx;
  checkoutOrigin?: "family_portal";
  checkoutPeriod?: Doc<"billingPaymentAttempts">["checkoutPeriod"];
  schoolId: Id<"schools">;
  oldestFirstReview?: Doc<"billingPaymentAttempts">["oldestFirstReview"];
  invoiceId: Id<"studentInvoices">;
  provider: "paystack" | "flutterwave" | "stripe" | "manual";
  providerMode?: "test" | "live" | null;
  routingMode?: "mode_a_direct" | "mode_b_split" | null;
  subaccountCode?: string | null;
  schoolAmountKobo?: number | null;
  meloSaasFeeKobo?: number | null;
  meloConvenienceFeeKobo?: number | null;
  estimatedPaystackFeeKobo?: number | null;
  grossAmountKobo?: number | null;
  isPartialPayment?: boolean | null;
  billingPeriodKey?: string | null;
  reference: string;
  gatewayReference?: string | null;
  authorizationUrl?: string | null;
  accessCode?: string | null;
  amount?: number;
  currency?: string;
  status?:
    | "link_generated"
    | "awaiting_payer_return"
    | "verified"
    | "webhook_reconciled"
    | "manual_attention_needed";
  reconciliationSource?: "return_page" | "webhook" | "admin_poll" | null;
  checkoutPayload?: any;
  callbackUrl?: string | null;
  paymentId?: Id<"billingPayments"> | null;
  gatewayEventId?: Id<"paymentGatewayEvents"> | null;
  lastCheckedAt?: number | null;
  resolvedAt?: number | null;
  resolutionMessage?: string | null;
}) {
  const now = Date.now();
  const reference = normalizeBillingReference(args.reference);
  const existingAttempt = await loadBillingPaymentAttemptByReference(
    args.ctx,
    args.schoolId,
    reference
  );
  const terminalStatus =
    existingAttempt &&
    (existingAttempt.status === "verified" || existingAttempt.status === "webhook_reconciled");

  const nextStatus = terminalStatus
    ? existingAttempt.status
    : args.status ?? existingAttempt?.status ?? "link_generated";
  const nextReconciliationSource = terminalStatus
    ? existingAttempt.reconciliationSource ?? null
    : args.reconciliationSource !== undefined
      ? args.reconciliationSource
      : existingAttempt?.reconciliationSource ?? null;
  const nextInvoiceId = existingAttempt?.invoiceId ?? args.invoiceId;
  const nextProvider = existingAttempt?.provider ?? args.provider;
  const nextAuthorizationUrl =
    args.authorizationUrl !== undefined ? args.authorizationUrl : existingAttempt?.authorizationUrl ?? null;
  const nextAccessCode =
    args.accessCode !== undefined ? args.accessCode : existingAttempt?.accessCode ?? null;
  const nextAmount = existingAttempt?.amount ?? args.amount;
  const nextCurrency = existingAttempt?.currency ?? args.currency;
  const nextCheckoutPayload =
    args.checkoutPayload !== undefined ? args.checkoutPayload : existingAttempt?.checkoutPayload;
  const nextCallbackUrl =
    args.callbackUrl !== undefined ? args.callbackUrl : existingAttempt?.callbackUrl ?? null;
  const nextPaymentId =
    args.paymentId !== undefined ? args.paymentId : existingAttempt?.paymentId ?? null;
  const nextGatewayEventId =
    args.gatewayEventId !== undefined ? args.gatewayEventId : existingAttempt?.gatewayEventId ?? null;
  const nextLastCheckedAt =
    args.lastCheckedAt !== undefined ? args.lastCheckedAt : existingAttempt?.lastCheckedAt ?? null;
  const nextResolvedAt =
    args.resolvedAt !== undefined ? args.resolvedAt : existingAttempt?.resolvedAt ?? null;
  const nextResolutionMessage =
    args.resolutionMessage !== undefined
      ? normalizeBillingText(args.resolutionMessage) ?? null
      : existingAttempt?.resolutionMessage ?? null;

  if (existingAttempt) {
    if (args.oldestFirstReview && (existingAttempt.oldestFirstReview?.reviewedVersion !== args.oldestFirstReview.reviewedVersion ||
        existingAttempt.oldestFirstReview.amountMinor !== args.oldestFirstReview.amountMinor ||
        existingAttempt.oldestFirstReview.scopeInvoiceId !== args.oldestFirstReview.scopeInvoiceId ||
        existingAttempt.oldestFirstReview.requestedAmountMinor !== args.oldestFirstReview.requestedAmountMinor ||
        existingAttempt.oldestFirstReview.transactionKind !== args.oldestFirstReview.transactionKind ||
        existingAttempt.oldestFirstReview.meloSaasTargetKobo !== args.oldestFirstReview.meloSaasTargetKobo ||
        Boolean(existingAttempt.oldestFirstReview.multiBucket) !== Boolean(args.oldestFirstReview.multiBucket) ||
        !periodAllocationsEqual(existingAttempt.oldestFirstReview.periodAllocations, args.oldestFirstReview.periodAllocations) ||
        existingAttempt.invoiceId !== args.invoiceId ||
        existingAttempt.currency !== args.currency || existingAttempt.providerMode !== args.providerMode ||
        existingAttempt.grossAmountKobo !== args.grossAmountKobo)) {
      throw new ConvexError("This payment reference is already tied to a different fee review");
    }
    if (existingAttempt.oldestFirstReview?.scopeInvoiceId && (
      (args.providerMode !== undefined && args.providerMode !== existingAttempt.providerMode) ||
      (args.routingMode != null && args.routingMode !== existingAttempt.routingMode) ||
      (args.billingPeriodKey != null && args.billingPeriodKey !== existingAttempt.billingPeriodKey) ||
      (args.schoolAmountKobo != null && args.schoolAmountKobo !== existingAttempt.schoolAmountKobo) ||
      (args.grossAmountKobo != null && args.grossAmountKobo !== existingAttempt.grossAmountKobo) ||
      (args.meloSaasFeeKobo != null && args.meloSaasFeeKobo !== existingAttempt.meloSaasFeeKobo) ||
      (args.meloConvenienceFeeKobo != null && args.meloConvenienceFeeKobo !== existingAttempt.meloConvenienceFeeKobo) ||
      (args.estimatedPaystackFeeKobo != null && args.estimatedPaystackFeeKobo !== existingAttempt.estimatedPaystackFeeKobo) ||
      (args.isPartialPayment != null && args.isPartialPayment !== existingAttempt.isPartialPayment) ||
      (args.subaccountCode != null && args.subaccountCode !== existingAttempt.subaccountCode)
    )) throw new ConvexError("This payment reference is already tied to a different checkout quote");
    await args.ctx.db.patch(existingAttempt._id, {
      invoiceId: nextInvoiceId,
      provider: nextProvider,
      providerMode: args.providerMode !== undefined ? args.providerMode ?? undefined : existingAttempt.providerMode,
      ...(args.routingMode !== undefined && args.routingMode !== null ? { routingMode: args.routingMode } : {}),
      ...(args.subaccountCode !== undefined && args.subaccountCode !== null ? { subaccountCode: args.subaccountCode } : {}),
      ...(args.schoolAmountKobo !== undefined && args.schoolAmountKobo !== null ? { schoolAmountKobo: args.schoolAmountKobo } : {}),
      ...(args.meloSaasFeeKobo !== undefined && args.meloSaasFeeKobo !== null ? { meloSaasFeeKobo: args.meloSaasFeeKobo } : {}),
      ...(args.meloConvenienceFeeKobo !== undefined && args.meloConvenienceFeeKobo !== null ? { meloConvenienceFeeKobo: args.meloConvenienceFeeKobo } : {}),
      ...(args.estimatedPaystackFeeKobo !== undefined && args.estimatedPaystackFeeKobo !== null ? { estimatedPaystackFeeKobo: args.estimatedPaystackFeeKobo } : {}),
      ...(args.grossAmountKobo !== undefined && args.grossAmountKobo !== null ? { grossAmountKobo: args.grossAmountKobo } : {}),
      ...(args.isPartialPayment !== undefined && args.isPartialPayment !== null ? { isPartialPayment: args.isPartialPayment } : {}),
      ...(args.billingPeriodKey !== undefined && args.billingPeriodKey !== null ? { billingPeriodKey: args.billingPeriodKey } : {}),
      gatewayReference: args.gatewayReference !== undefined ? args.gatewayReference : existingAttempt.gatewayReference ?? null,
      authorizationUrl: nextAuthorizationUrl,
      accessCode: nextAccessCode,
      amount: nextAmount ?? existingAttempt.amount,
      currency: nextCurrency ?? existingAttempt.currency,
      status: nextStatus,
      reconciliationSource: nextReconciliationSource,
      checkoutPayload: nextCheckoutPayload ?? existingAttempt.checkoutPayload,
      callbackUrl: nextCallbackUrl,
      paymentId: nextPaymentId,
      gatewayEventId: nextGatewayEventId,
      lastCheckedAt: nextLastCheckedAt,
      resolvedAt: nextResolvedAt,
      resolutionMessage: nextResolutionMessage,
      updatedAt: now,
    });

    const updatedAttempt = await args.ctx.db.get(existingAttempt._id);
    if (!updatedAttempt) {
      throw new ConvexError("Billing payment attempt not found after update");
    }

    return updatedAttempt;
  }

  if (
    nextInvoiceId === undefined ||
    !nextProvider ||
    nextAmount === undefined ||
    nextCurrency === undefined ||
    nextCheckoutPayload === undefined
  ) {
    throw new ConvexError("Billing payment attempt requires invoice, amount, currency, and checkout payload");
  }

  const attemptId = await args.ctx.db.insert("billingPaymentAttempts", {
    checkoutOrigin: args.checkoutOrigin,
    checkoutPeriod: args.checkoutOrigin === "family_portal" ? args.checkoutPeriod : undefined,
    schoolId: args.schoolId,
    invoiceId: nextInvoiceId,
    provider: nextProvider,
    providerMode: args.providerMode ?? undefined,
    oldestFirstReview: args.oldestFirstReview,
    ...(args.routingMode ? { routingMode: args.routingMode } : {}),
    ...(args.subaccountCode ? { subaccountCode: args.subaccountCode } : {}),
    ...(args.schoolAmountKobo !== undefined && args.schoolAmountKobo !== null ? { schoolAmountKobo: args.schoolAmountKobo } : {}),
    ...(args.meloSaasFeeKobo !== undefined && args.meloSaasFeeKobo !== null ? { meloSaasFeeKobo: args.meloSaasFeeKobo } : {}),
    ...(args.meloConvenienceFeeKobo !== undefined && args.meloConvenienceFeeKobo !== null ? { meloConvenienceFeeKobo: args.meloConvenienceFeeKobo } : {}),
    ...(args.estimatedPaystackFeeKobo !== undefined && args.estimatedPaystackFeeKobo !== null ? { estimatedPaystackFeeKobo: args.estimatedPaystackFeeKobo } : {}),
    ...(args.grossAmountKobo !== undefined && args.grossAmountKobo !== null ? { grossAmountKobo: args.grossAmountKobo } : {}),
    ...(args.isPartialPayment !== undefined && args.isPartialPayment !== null ? { isPartialPayment: args.isPartialPayment } : {}),
    ...(args.billingPeriodKey ? { billingPeriodKey: args.billingPeriodKey } : {}),
    reference,
    gatewayReference: args.gatewayReference ?? null,
    authorizationUrl: nextAuthorizationUrl,
    accessCode: nextAccessCode,
    amount: nextAmount,
    currency: nextCurrency,
    status: nextStatus,
    reconciliationSource: nextReconciliationSource,
    checkoutPayload: nextCheckoutPayload,
    callbackUrl: nextCallbackUrl,
    paymentId: nextPaymentId,
    gatewayEventId: nextGatewayEventId,
    lastCheckedAt: nextLastCheckedAt,
    resolvedAt: nextResolvedAt,
    resolutionMessage: nextResolutionMessage,
    createdAt: now,
    updatedAt: now,
  });

  const createdAttempt = await args.ctx.db.get(attemptId);
  if (!createdAttempt) {
    throw new ConvexError("Billing payment attempt not found after creation");
  }

  return createdAttempt;
}

export const getBillingGuideContext = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.object({ routingMode: splitRoutingModeValidator, mode: billingPaymentProviderModeValidator,
    onlinePaymentsEnabled: v.boolean(), partialPaymentsAllowed: v.boolean(), billingEmailEnabled: v.boolean(), oldestFirstEnabled: v.boolean() }),
  handler: async (ctx, args) => {
    const { schoolId } = await getAuthorizedBillingViewer(ctx, "finance.reports.view", args.schoolId);
    const [routing, settings, school] = await Promise.all([
      resolveEffectiveSchoolRouting(ctx, schoolId),
      ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
      ctx.db.get("schools", schoolId),
    ]);
    const modules = resolveSchoolModuleFeatures(school?.features);
    const onlinePaymentsEnabled = settings?.allowOnlinePayments === true && settings.preferredProvider === "paystack";
    return { routingMode: routing.routingMode, mode: settings?.paymentProviderMode ?? "test",
      onlinePaymentsEnabled, partialPaymentsAllowed: routing.allowPartialPayments,
      billingEmailEnabled: settings?.billingEmailsEnabled === true && !billingEmailsPaused() && modules.billing && modules.familyPortal && modules.collectionsV2,
      oldestFirstEnabled: onlinePaymentsEnabled && modules.familyPortal && modules.collectionsV2 &&
        oldestFirstPaymentsEnabled() && routing.routingMode === "mode_b_split" };
  },
});

const billingClassScope = { schoolId: v.id("schools"), classId: v.string(), sessionId: v.string(), termId: v.string() };

async function resolveBillingClassScope(ctx: QueryCtx, args: { schoolId: Id<"schools">; classId: string; sessionId: string; termId: string }) {
  const viewer = await getAuthorizedBillingViewer(ctx, "finance.reports.view", args.schoolId);
  const classId = ctx.db.normalizeId("classes", args.classId);
  const sessionId = ctx.db.normalizeId("academicSessions", args.sessionId);
  const termId = ctx.db.normalizeId("academicTerms", args.termId);
  if (!classId || !sessionId || !termId) return null;
  const [klass, session, term] = await Promise.all([ctx.db.get(classId), ctx.db.get(sessionId), ctx.db.get(termId)]);
  if (!klass || klass.schoolId !== viewer.schoolId || klass.isArchived || !session || session.schoolId !== viewer.schoolId || session.isArchived ||
    !term || term.schoolId !== viewer.schoolId || term.sessionId !== sessionId || term.isArchived) return null;
  return { classId, sessionId, termId, className: formatClassDisplayName(klass), sessionName: session.name, termName: term.name };
}

export const getBillingClassContext = query({
  args: billingClassScope,
  returns: v.union(v.null(), v.object({ className: v.string(), sessionName: v.string(), termName: v.string() })),
  handler: async (ctx, args) => {
    const scope = await resolveBillingClassScope(ctx, args);
    return scope && { className: scope.className, sessionName: scope.sessionName, termName: scope.termName };
  },
});

export const listClassBillingPayments = query({
  args: { ...billingClassScope, paginationOpts: paginationOptsValidator, search: v.optional(v.string()) },
  returns: paginationResultValidator(v.object({
    id: v.id("billingPayments"), reference: v.string(), receivedAt: v.number(), reversed: v.boolean(),
    status: v.string(), provider: v.union(v.string(), v.null()), paymentMethod: v.string(),
    fundingSource: v.optional(fundingSource), gatewayReference: v.union(v.string(), v.null()),
    allocations: v.array(v.object({ invoiceId: v.id("studentInvoices"), invoiceNumber: v.string(), studentName: v.string(), currency: v.string(), amountMinor: v.number(), balanceAfterMinor: v.optional(v.number()) })),
  })),
  handler: async (ctx, args) => {
    const scope = await resolveBillingClassScope(ctx, args);
    if (!scope) throw new ConvexError("This class or term isn’t available in your branch.");
    const receipts = await ctx.db.query("billingPayments")
      .withIndex("by_school_and_received_at", q => q.eq("schoolId", args.schoolId))
      .order("desc").paginate(args.paginationOpts);
    const search = args.search?.trim().toLowerCase();
    // A page repeats invoices across split receipts and students across invoices: read each once.
    const invoices = new Map<Id<"studentInvoices">, Promise<Doc<"studentInvoices"> | null>>();
    const studentNames = new Map<Id<"students">, Promise<string>>();
    const page = await Promise.all(receipts.page.map(async payment => {
      if (payment.status !== "successful" && payment.status !== "reconciled" && payment.status !== "reversed") return null;
      // Split entries are authoritative even when the receipt anchor is outside this period.
      const split = payment.allocationSplit ?? [{ invoiceId: payment.invoiceId, amountMinor: nairaToMinor(payment.amountApplied) }];
      const matches = await Promise.all(split.map(async ({ invoiceId, amountMinor, ...line }) => {
        if (amountMinor <= 0) return null;
        let pendingInvoice = invoices.get(invoiceId);
        if (!pendingInvoice) invoices.set(invoiceId, pendingInvoice = ctx.db.get("studentInvoices", invoiceId));
        const invoice = await pendingInvoice;
        if (!invoice || invoice.schoolId !== args.schoolId || invoice.classId !== scope.classId || invoice.sessionId !== scope.sessionId || invoice.termId !== scope.termId) return null;
        let studentName = studentNames.get(invoice.studentId);
        if (!studentName) {
          studentName = ctx.db.get("students", invoice.studentId).then(async student => {
            const user = student?.schoolId === args.schoolId && student.userId ? await ctx.db.get("users", student.userId) : null;
            return user ? buildSchoolDisplayName(user) : "Unknown student";
          });
          studentNames.set(invoice.studentId, studentName);
        }
        return { invoiceId, amountMinor, balanceAfterMinor: "balanceAfterMinor" in line ? line.balanceAfterMinor : undefined,
          currency: invoice.currency, invoiceNumber: getInvoiceDisplayName(invoice.invoiceNumber), studentName: await studentName };
      }));
      const allocations = matches.filter(item => item !== null);
      const reference = payment.reference;
      if (!allocations.length || (search && !reference.toLowerCase().includes(search) &&
        !payment.gatewayReference?.toLowerCase().includes(search) && !allocations.some(item => `${item.studentName} ${item.invoiceNumber}`.toLowerCase().includes(search)))) return null;
      const status = await receiptStatus(ctx, payment);
      return { id: payment._id, reference, receivedAt: payment.receivedAt, reversed: status === "reversed", allocations,
        status, provider: payment.provider ?? null, paymentMethod: payment.paymentMethod, fundingSource: payment.fundingSource,
        gatewayReference: payment.gatewayReference ?? null };
    }));
    return { ...receipts, page: page.filter(item => item !== null) };
  },
});

export const getBillingDashboard = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.optional(v.union(v.id("classes"), v.null())),
    sessionId: v.optional(v.union(v.id("academicSessions"), v.null())),
    termId: v.optional(v.union(v.id("academicTerms"), v.null())),
    status: v.optional(v.union(billingInvoiceStatusValidator, v.null())),
    search: v.optional(v.string()),
    classPaymentsSeparate: v.optional(v.literal(true)),
    // The workspace reads attempts per invoice on demand and never renders gateway events.
    omitDiagnosticRows: v.optional(v.literal(true)),
  },
  returns: billingDashboardValidator,
  handler: async (ctx, args): Promise<Infer<typeof billingDashboardValidator>> => {
    const viewer = await getAuthorizedBillingViewer(ctx, "finance.reports.view", args.schoolId);

    const school = await ctx.db.get(viewer.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    const canManageBankDetails = viewer.effectiveCapabilities.includes("finance.bank_details.manage");
    const hasEffectiveInvoiceFilter = Boolean(
      args.classId || args.sessionId || args.termId || args.status || args.search?.trim()
    );
    const fetchAllPaymentsUpfront = !args.classPaymentsSeparate && !hasEffectiveInvoiceFilter;
    const [settingsRecord, paymentGateway, feePlans, allInvoices, upfrontPayments, allAttempts, allEvents, allApplications] =
      await Promise.all([
        ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).unique(),
        canManageBankDetails ? ctx.runQuery(
          (internal as any).functions.billingProviders.getSchoolPaystackGatewayOverviewInternal,
          { schoolId: viewer.schoolId },
        ) : null,
        ctx.db.query("feePlans").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect(),
        // Full-school invoices are needed for exact per-fee-plan usage counts (buildFeePlanUsageById).
        ctx.db.query("studentInvoices").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect(),
        fetchAllPaymentsUpfront
          ? ctx.db.query("billingPayments").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect()
          : Promise.resolve<Doc<"billingPayments">[]>([]),
        args.omitDiagnosticRows
          ? Promise.resolve<Doc<"billingPaymentAttempts">[]>([])
          : ctx.db.query("billingPaymentAttempts").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect(),
        args.omitDiagnosticRows
          ? Promise.resolve<Doc<"paymentGatewayEvents">[]>([])
          : ctx.db.query("paymentGatewayEvents").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect(),
        ctx.db.query("feePlanApplications").withIndex("by_school", q => q.eq("schoolId", viewer.schoolId)).collect(),
      ]);

    const feePlanById = new Map(feePlans.map(feePlan => [String(feePlan._id), feePlan]));
    const preSearchInvoices = allInvoices.filter((invoice) => {
      if (args.classId && String(invoice.classId) !== String(args.classId)) {
        return false;
      }
      if (args.sessionId && String(invoice.sessionId) !== String(args.sessionId)) {
        return false;
      }
      if (args.termId && String(invoice.termId) !== String(args.termId)) {
        return false;
      }
      if (args.status && invoice.status !== args.status) {
        return false;
      }
      return true;
    });

    const recentApplications = [...allApplications]
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 12);

    const lookups = await loadInvoiceLabels(
      ctx,
      viewer.schoolId,
      preSearchInvoices,
      recentApplications.map(application => application.classId),
      recentApplications.map(application => application.sessionId),
      recentApplications.map(application => application.termId),
    );

    const normalizedSearch = args.search?.trim().toLowerCase();
    const filteredInvoices = normalizedSearch
      ? preSearchInvoices.filter((invoice) => {
          const haystack = [
            invoice.invoiceNumber,
            invoice.feePlanNameSnapshot,
            lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "",
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(normalizedSearch);
        })
      : preSearchInvoices;

    const visibleInvoiceIds = new Set(filteredInvoices.map((invoice) => String(invoice._id)));
    let visiblePayments: Doc<"billingPayments">[];
    if (args.classPaymentsSeparate) {
      visiblePayments = [];
    } else if (fetchAllPaymentsUpfront) {
      visiblePayments = upfrontPayments.filter((payment) =>
        visibleInvoiceIds.has(String(payment.invoiceId))
      );
    } else if (filteredInvoices.length <= 100) {
      const perInvoicePayments = await Promise.all(
        filteredInvoices.map((invoice) =>
          ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).collect()
        )
      );
      visiblePayments = perInvoicePayments
        .flat()
        .filter((payment) => payment.schoolId === viewer.schoolId)
        .sort((left, right) => left._creationTime - right._creationTime);
    } else {
      const schoolPayments = await ctx.db
        .query("billingPayments")
        .withIndex("by_school", q => q.eq("schoolId", viewer.schoolId))
        .collect();
      visiblePayments = schoolPayments.filter((payment) =>
        visibleInvoiceIds.has(String(payment.invoiceId))
      );
    }
    const visibleEvents = args.omitDiagnosticRows
      ? []
      : allEvents.filter((event) =>
          event.invoiceId
            ? visibleInvoiceIds.has(String(event.invoiceId))
            : !hasEffectiveInvoiceFilter
        );

    const invoiceById = new Map(filteredInvoices.map(invoice => [invoice._id, invoice]));
    const visibleAttempts = args.omitDiagnosticRows
      ? []
      : allAttempts.filter((attempt) =>
          visibleInvoiceIds.has(String(attempt.invoiceId))
        );
    const paymentAttemptRows = args.omitDiagnosticRows ? [] : visibleAttempts
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 12)
      .map(attempt => {
        const invoice = invoiceById.get(attempt.invoiceId);
        return {
          attempt: billingPaymentAttemptDocToReturn(attempt),
          invoiceNumber: invoice ? getInvoiceDisplayName(invoice.invoiceNumber) : "Unknown invoice",
          studentName: invoice
            ? lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "Unknown student"
            : "Unknown student",
          className: invoice
            ? lookups.classNameById.get(String(invoice.classId)) ?? "Unknown class"
            : "Unknown class",
          sessionName: invoice
            ? lookups.sessionNameById.get(String(invoice.sessionId)) ?? "Unknown session"
            : "Unknown session",
          termName: invoice
            ? lookups.termNameById.get(String(invoice.termId)) ?? "Unknown term"
            : "Unknown term",
        };
      });

    const invoiceRows = filteredInvoices.map((invoice) => ({
      invoice: invoiceDocToReturn(invoice),
      studentName: lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "Unknown student",
      className: lookups.classNameById.get(String(invoice.classId)) ?? "Unknown class",
      sessionName: lookups.sessionNameById.get(String(invoice.sessionId)) ?? "Unknown session",
      termName: lookups.termNameById.get(String(invoice.termId)) ?? "Unknown term",
    }));

    const paymentRows = await Promise.all(visiblePayments.map(async payment => {
      const invoice = invoiceById.get(payment.invoiceId);
      return {
        payment: paymentDocToReturn(payment, await receiptStatus(ctx, payment)),
        invoiceNumber: invoice ? getInvoiceDisplayName(invoice.invoiceNumber) : "Unknown invoice",
        studentName: invoice
          ? lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "Unknown student"
          : "Unknown student",
        className: invoice
          ? lookups.classNameById.get(String(invoice.classId)) ?? "Unknown class"
          : "Unknown class",
        sessionName: invoice
          ? lookups.sessionNameById.get(String(invoice.sessionId)) ?? "Unknown session"
          : "Unknown session",
        termName: invoice
          ? lookups.termNameById.get(String(invoice.termId)) ?? "Unknown term"
          : "Unknown term",
      };
    }));

    const applicationRows = recentApplications.map((application) => ({
      application: feePlanApplicationDocToReturn(application),
      feePlanName: feePlanById.get(String(application.feePlanId))?.name ?? "Unknown fee plan",
      className: lookups.classNameById.get(String(application.classId)) ?? "Unknown class",
      sessionName: lookups.sessionNameById.get(String(application.sessionId)) ?? "Unknown session",
      termName: lookups.termNameById.get(String(application.termId)) ?? "Unknown term",
    }));

    const summary = summarizeBillingCollections({
      invoices: filteredInvoices,
      payments: paymentRows.map(row => row.payment),
    });
    const pendingPaymentAttempts = visibleAttempts.filter(
      (attempt) =>
        attempt.status === "link_generated" ||
        attempt.status === "awaiting_payer_return"
    ).length;
    const manualAttentionPaymentAttempts = visibleAttempts.filter(
      (attempt) => attempt.status === "manual_attention_needed"
    ).length;
    const feePlanUsageById = buildFeePlanUsageById(allInvoices, allApplications);

    return {
      school: {
        id: school._id,
        name: school.name,
        slug: school.slug,
        address: school.address,
        contactEmail: school.contactEmail,
      },
      settings: settingsRecord ? billingSettingsDocToReturn(settingsRecord) : null,
      paymentGateway,
      summary: {
        ...summary,
        feePlanCount: feePlans.length,
        feePlanApplicationCount: allApplications.length,
        paymentAttemptCount: visibleAttempts.length,
        pendingPaymentAttempts,
        manualAttentionPaymentAttempts,
        gatewayEventCount: visibleEvents.length,
      },
      feePlans: feePlans.map((feePlan: Doc<"feePlans">) =>
        feePlanDocToReturn(
          feePlan,
          feePlanUsageById.get(String(feePlan._id)) ?? {
            applicationCount: 0,
            invoiceCount: 0,
            revocableInvoiceCount: 0,
            blockedPaidInvoiceCount: 0,
            cancelledInvoiceCount: 0,
            canDelete: true,
          },
        )
      ),
      applications: applicationRows,
      invoices: invoiceRows,
      payments: paymentRows,
      paymentAttempts: paymentAttemptRows,
      gatewayEvents: args.omitDiagnosticRows ? [] : visibleEvents.slice(0, 12).map(gatewayEventDocToReturn),
    };
  },
});

export const listBillingPaymentAttempts = query({
  args: {
    status: v.optional(v.union(billingPaymentAttemptStatusValidator, v.null())),
    limit: v.optional(v.number()),
  },
  returns: v.array(billingPaymentAttemptRowValidator),
  handler: async (ctx, args) => {
    const viewer = await getAuthorizedBillingViewer(ctx, "finance.reports.view");

    const attempts = args.status
      ? await ctx.db
          .query("billingPaymentAttempts")
          .withIndex("by_school_and_status", (q: any) =>
            q.eq("schoolId", viewer.schoolId).eq("status", args.status ?? "link_generated")
          )
          .order("desc")
          .take(args.limit ?? 20)
      : await ctx.db
          .query("billingPaymentAttempts")
          .withIndex("by_school", (q: any) => q.eq("schoolId", viewer.schoolId))
          .order("desc")
          .take(args.limit ?? 20);
    const invoices = await Promise.all([...new Set(attempts.map(attempt => attempt.invoiceId))]
      .map(id => ctx.db.get("studentInvoices", id)));
    const schoolInvoices = invoices.filter((invoice): invoice is Doc<"studentInvoices"> => invoice?.schoolId === viewer.schoolId);
    const invoiceById = new Map(schoolInvoices.map(invoice => [String(invoice._id), invoice]));
    const lookups = await loadInvoiceLabels(ctx, viewer.schoolId, schoolInvoices);

    return attempts.map((attempt: any) => {
      const invoice = invoiceById.get(String(attempt.invoiceId));
      return {
        attempt: billingPaymentAttemptDocToReturn(attempt),
        invoiceNumber: invoice ? getInvoiceDisplayName(invoice.invoiceNumber) : "Unknown invoice",
        studentName: invoice
          ? lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "Unknown student"
          : "Unknown student",
        className: invoice
          ? lookups.classNameById.get(String(invoice.classId)) ?? "Unknown class"
          : "Unknown class",
        sessionName: invoice
          ? lookups.sessionNameById.get(String(invoice.sessionId)) ?? "Unknown session"
          : "Unknown session",
        termName: invoice
          ? lookups.termNameById.get(String(invoice.termId)) ?? "Unknown term"
          : "Unknown term",
      };
    });
  },
});

export const listBillingPaymentAttemptsForReconciliationInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    limit: v.number(),
  },
  returns: v.array(
    v.object({
      attempt: billingPaymentAttemptValidator,
      invoiceNumber: v.optional(v.union(v.string(), v.null())),
    })
  ),
  handler: async (ctx, args) => {
    const attempts = await ctx.db
      .query("billingPaymentAttempts")
      .withIndex("by_school", (q: any) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(args.limit);
    const uniqueInvoiceIds = [...new Set(attempts.map((attempt) => attempt.invoiceId))];
    const invoices = await Promise.all(
      uniqueInvoiceIds.map((invoiceId) => ctx.db.get("studentInvoices", invoiceId))
    );
    const invoiceNumberById = new Map<Id<"studentInvoices">, string>();
    for (const invoice of invoices) {
      if (invoice && invoice.schoolId === args.schoolId) {
        invoiceNumberById.set(invoice._id, invoice.invoiceNumber);
      }
    }
    return attempts.map((attempt) => ({
      attempt: billingPaymentAttemptDocToReturn(attempt),
      invoiceNumber: invoiceNumberById.get(attempt.invoiceId) ?? null,
    }));
  },
});

export const listStudentInvoicesAndPayments = query({
  args: { schoolId: v.optional(v.id("schools")), studentId: v.id("students") },
  returns: v.object({
    invoices: v.array(billingInvoiceRowValidator),
    payments: v.array(billingPaymentRowValidator),
  }),
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.reports.view" });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "finance.reports.view");
    else assertAdmin(viewer);

    const student = await ctx.db.get(args.studentId);
    if (!student || student.schoolId !== viewer.schoolId) {
      throw new ConvexError("Student not found");
    }

    const invoices = await ctx.db
      .query("studentInvoices")
      .withIndex("by_student", (q: any) => q.eq("studentId", args.studentId))
      .filter(q => q.eq(q.field("schoolId"), viewer.schoolId))
      .collect();
    const invoiceIds = new Set(invoices.map((invoice: any) => String(invoice._id)));
    const [lookups, invoicePayments] = await Promise.all([
      loadInvoiceLabels(ctx, viewer.schoolId, invoices, [student.classId]),
      // Each invoice's receipts, not every receipt in the school; keep the school index's creation order.
      Promise.all(invoices.map(invoice => ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).collect())),
    ]);
    const payments = invoicePayments.flat()
      .filter(payment => payment.schoolId === viewer.schoolId)
      .sort((left, right) => left._creationTime - right._creationTime);

    const invoiceRows = invoices.map((invoice: any) => ({
      invoice: invoiceDocToReturn(invoice),
      studentName: lookups.studentUserByStudentId.get(String(invoice.studentId)) ?? "Unknown student",
      className: lookups.classNameById.get(String(invoice.classId)) ?? "Unknown class",
      sessionName: lookups.sessionNameById.get(String(invoice.sessionId)) ?? "Unknown session",
      termName: lookups.termNameById.get(String(invoice.termId)) ?? "Unknown term",
    }));
    const invoiceNumberById = new Map(invoices.map((invoice: any) => [String(invoice._id), getInvoiceDisplayName(invoice.invoiceNumber)]));
    const paymentRows = await Promise.all(payments
      .filter(payment => invoiceIds.has(String(payment.invoiceId)))
      .map(async payment => ({
        payment: paymentDocToReturn(payment, await receiptStatus(ctx, payment)),
        invoiceNumber: invoiceNumberById.get(String(payment.invoiceId)) ?? "Unknown invoice",
        studentName: lookups.studentUserByStudentId.get(String(student._id)) ?? "Unknown student",
        className: lookups.classNameById.get(String(student.classId)) ?? "Unknown class",
        sessionName: "Student account",
        termName: "All terms",
      })));

    return { invoices: invoiceRows, payments: paymentRows };
  },
});

// This statement covers one student's issued invoices in the source invoice's currency,
// regardless of the billing workspace's current term or class filter.
export const getPrintableStudentStatement = query({
  args: { schoolId: v.id("schools"), invoiceId: v.id("studentInvoices") },
  returns: v.object({
    invoices: v.array(v.object({
      invoice: billingInvoiceValidator.pick("_id", "invoiceNumber", "currency", "status", "issuedAt", "totalAmount", "balanceDue", "amountPaid", "paymentInstructions"),
      className: v.string(), sessionName: v.string(), termName: v.string(),
    })),
    activity: v.array(v.object({
      key: v.string(), at: v.number(), reference: v.string(), invoiceNumbers: v.array(v.string()),
      kind: v.union(v.literal("Payment"), v.literal("Reversal"), v.literal("Refund")), amountMinor: v.number(),
    })),
    reconciled: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { schoolId } = await getAuthorizedBillingViewer(ctx, "finance.reports.view", args.schoolId);
    const anchor = await ctx.db.get(args.invoiceId);
    if (!anchor || anchor.schoolId !== schoolId) throw new ConvexError("Invoice not found");
    const student = await ctx.db.get(anchor.studentId);
    if (student?.schoolId !== schoolId) throw new ConvexError("Student not found");

    const invoiceLimit = 120;
    const invoices = await ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", anchor.studentId))
      .filter(q => q.and(q.eq(q.field("schoolId"), schoolId), q.eq(q.field("currency"), anchor.currency),
        q.neq(q.field("status"), "draft"), q.neq(q.field("status"), "cancelled"))).take(invoiceLimit + 1);
    if (invoices.length > invoiceLimit) throw new ConvexError("Too many invoices to prepare this statement.");

    const invoicesById = new Map(invoices.map(invoice => [invoice._id, invoice]));
    const payments = new Map<Id<"billingPayments">, Doc<"billingPayments">>();
    const allocations = new Map<Id<"billingPayments">, { invoiceId: Id<"studentInvoices">; amountMinor: number }[]>();
    const STATEMENT_CHUNK_SIZE = 16;
    let remaining = 480;
    for (let i = 0; i < invoices.length; i += STATEMENT_CHUNK_SIZE) {
      const chunk = invoices.slice(i, i + STATEMENT_CHUNK_SIZE);
      const limit = remaining + 1;
      const chunkResults = await Promise.all(
        chunk.map((invoice) =>
          Promise.all([
            ctx.db.query("paymentAllocations").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).take(limit),
            ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).take(limit),
          ]),
        ),
      );
      for (let idx = 0; idx < chunk.length; idx += 1) {
        const invoice = chunk[idx];
        const [applied, anchored] = chunkResults[idx];
        remaining -= applied.length + anchored.length;
        if (remaining < 0) throw new ConvexError("Too many payments to prepare this statement.");
        for (const row of anchored) if (row.schoolId === schoolId) payments.set(row._id, row);
        for (const row of applied) if (row.schoolId === schoolId) {
          const lines = allocations.get(row.paymentId) ?? [];
          lines.push({ invoiceId: invoice._id, amountMinor: nairaToMinor(row.amountApplied) });
          allocations.set(row.paymentId, lines);
        }
      }
    }

    type Activity = { key: string; at: number; reference: string; invoiceNumbers: string[];
      kind: "Payment" | "Reversal" | "Refund"; amountMinor: number };
    const activity: Activity[] = [];
    const appliedByInvoice = new Map<Id<"studentInvoices">, number>();
    let reconciled = true;
    function record(entry: Omit<Activity, "amountMinor" | "invoiceNumbers">, lines: { invoiceId: Id<"studentInvoices">; amountMinor: number }[]) {
      const invoiceNumbers = new Set<string>();
      let amountMinor = 0;
      for (const line of lines) {
        const invoice = invoicesById.get(line.invoiceId);
        if (!invoice || !line.amountMinor) continue;
        invoiceNumbers.add(getInvoiceDisplayName(invoice.invoiceNumber));
        amountMinor += line.amountMinor;
        appliedByInvoice.set(line.invoiceId, (appliedByInvoice.get(line.invoiceId) ?? 0) + line.amountMinor);
      }
      if (amountMinor) activity.push({ ...entry, invoiceNumbers: [...invoiceNumbers], amountMinor });
    }

    const paymentIds = [...new Set([...payments.keys(), ...allocations.keys()])];
    for (let i = 0; i < paymentIds.length; i += STATEMENT_CHUNK_SIZE) {
      const chunk = paymentIds.slice(i, i + STATEMENT_CHUNK_SIZE);
      const limit = remaining + 1;
      const chunkData = await Promise.all(
        chunk.map(async (id) => {
          const payment = payments.get(id) ?? await ctx.db.get(id);
          if (!payment || payment.schoolId !== schoolId) {
            return { id, status: "missing" as const };
          }
          if (payment.status !== "successful" && payment.status !== "reconciled") {
            return { id, status: "inactive" as const, reversed: payment.status === "reversed" };
          }
          const knownLines = payment.allocationSplit ?? allocations.get(id);
          const [allocatedElsewhere, reversal, refunds] = await Promise.all([
            knownLines
              ? Promise.resolve(null)
              : ctx.db.query("paymentAllocations").withIndex("by_payment", q => q.eq("paymentId", id)).first(),
            payment.fundingSource ? paymentReversal(ctx, id) : Promise.resolve(null),
            payment.fundingSource
              ? ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q => q.eq("paymentId", id).eq("kind", "payment_refund")).take(limit)
              : Promise.resolve<Doc<"ledgerEntries">[]>([]),
          ]);
          const lines = knownLines ?? (allocatedElsewhere ? [] : [{ invoiceId: payment.invoiceId, amountMinor: nairaToMinor(payment.amountApplied) }]);
          return { id, status: "active" as const, payment, lines, reversal, refunds };
        }),
      );
      for (const item of chunkData) {
        if (item.status === "missing") { reconciled = false; continue; }
        if (item.status === "inactive") { if (item.reversed) reconciled = false; continue; }
        const { id, payment, lines, reversal, refunds } = item;
        record({ key: id, at: payment.receivedAt, reference: payment.reference, kind: "Payment" }, lines);
        if (!payment.fundingSource) continue;
        remaining -= refunds.length + Number(!!reversal);
        if (remaining < 0) throw new ConvexError("Too many adjustments to prepare this statement.");
        for (const entry of reversal ? [...refunds, reversal] : refunds) {
          if (entry.schoolId !== schoolId || entry.currency !== anchor.currency) { reconciled = false; continue; }
          if (entry.invoiceId && !entry.allocationSplit && lines.length > 1) { reconciled = false; continue; }
          record({ key: entry._id, at: entry.recordedAt, reference: payment.reference,
            kind: entry.kind === "reversal" ? "Reversal" : "Refund" }, entry.allocationSplit ??
              (entry.invoiceId ? [{ invoiceId: entry.invoiceId, amountMinor: entry.effect?.paidMinor ?? 0 }] : []));
        }
      }
    }

    // Reconcile each bill, not just the account total: two misallocated payments can cancel out.
    reconciled &&= invoices.every(invoice => {
      const applied = appliedByInvoice.get(invoice._id) ?? 0;
      return applied === nairaToMinor(invoice.amountPaid) &&
        nairaToMinor(invoice.totalAmount) - applied === nairaToMinor(invoice.balanceDue);
    });
    const classCache = new Map<Id<"classes">, Promise<Doc<"classes"> | null>>();
    const sessionCache = new Map<Id<"academicSessions">, Promise<Doc<"academicSessions"> | null>>();
    const termCache = new Map<Id<"academicTerms">, Promise<Doc<"academicTerms"> | null>>();
    const getClass = (id: Id<"classes">) => {
      let p = classCache.get(id);
      if (!p) classCache.set(id, p = ctx.db.get(id));
      return p;
    };
    const getSession = (id: Id<"academicSessions">) => {
      let p = sessionCache.get(id);
      if (!p) sessionCache.set(id, p = ctx.db.get(id));
      return p;
    };
    const getTerm = (id: Id<"academicTerms">) => {
      let p = termCache.get(id);
      if (!p) termCache.set(id, p = ctx.db.get(id));
      return p;
    };
    return { reconciled, activity, invoices: await Promise.all(invoices.map(async invoice => {
      const [klass, session, term] = await Promise.all([getClass(invoice.classId), getSession(invoice.sessionId), getTerm(invoice.termId)]);
      const { _id, invoiceNumber, currency, status, issuedAt, totalAmount, balanceDue, amountPaid } = invoice;
      return { invoice: { _id, invoiceNumber, currency, status, issuedAt, totalAmount, balanceDue, amountPaid,
        paymentInstructions: invoicePaymentInstructions(invoice) }, className: klass?.schoolId === schoolId ? formatClassDisplayName(klass) : "Unknown class",
        sessionName: session?.schoolId === schoolId ? session.name : "Unknown session", termName: term?.schoolId === schoolId ? term.name : "Unknown term" };
    })) };
  },
});

export const listBillingPaymentAttemptsForInvoice = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    invoiceId: v.id("studentInvoices"),
    statuses: v.optional(v.array(billingPaymentAttemptStatusValidator)),
    singleInvoiceOnly: v.optional(v.boolean()),
  },
  returns: v.array(billingPaymentAttemptRowValidator),
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.reports.view" });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "finance.reports.view");
    else assertAdmin(viewer);

    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || invoice.schoolId !== viewer.schoolId) {
      throw new ConvexError("Invoice not found");
    }

    const statusSet = args.statuses ? new Set(args.statuses) : null;
    const [student, classDoc, session, term] = await Promise.all([
      ctx.db.get(invoice.studentId),
      ctx.db.get(invoice.classId),
      ctx.db.get(invoice.sessionId),
      ctx.db.get(invoice.termId),
    ]);
    const studentUser = student?.schoolId === viewer.schoolId ? await ctx.db.get(student.userId) : null;
    const studentName = studentUser?.schoolId === viewer.schoolId ? buildSchoolDisplayName(studentUser) : "Unknown student";
    const className = classDoc?.schoolId === viewer.schoolId
      ? formatClassDisplayName({
          gradeName: classDoc.gradeName,
          classLabel: classDoc.classLabel,
          name: classDoc.name,
        })
      : "Unknown class";
    const sessionName = session?.schoolId === viewer.schoolId ? session.name : "Unknown session";
    const termName = term?.schoolId === viewer.schoolId ? term.name : "Unknown term";
    const attempts = await ctx.db
      .query("billingPaymentAttempts")
      .withIndex("by_school_and_invoice", (q: any) =>
        q.eq("schoolId", viewer.schoolId).eq("invoiceId", args.invoiceId)
      )
      .order("desc")
      .collect();

    return attempts
      .filter(attempt => (!statusSet || statusSet.has(attempt.status)) &&
        (!args.singleInvoiceOnly || (!attempt.oldestFirstReview && !attempt.checkoutOrigin)))
      .map(attempt => ({
        attempt: billingPaymentAttemptDocToReturn(attempt),
        invoiceNumber: getInvoiceDisplayName(invoice.invoiceNumber),
        studentName,
        className,
        sessionName,
        termName,
      }));
  },
});

export const upsertBillingSettings = mutation({
  args: billingSettingsUpdateValidator,
  returns: billingSettingsValidator,
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.fee_plans.manage" });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "finance.fee_plans.manage");
    else assertAdmin(viewer);

    const school = await ctx.db.get(viewer.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    const normalizedPrefix = normalizeBillingText(args.invoicePrefix) ?? school.slug.trim().toUpperCase();
    const normalizedCurrency = normalizeCurrencyCode(args.defaultCurrency, "NGN");
    const normalizedDueDays = Math.max(1, Math.floor(args.defaultDueDays));
    const now = Date.now();
    const existingSettings = await ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q: any) => q.eq("schoolId", viewer.schoolId))
      .unique();

    const nextSettings = {
      schoolId: viewer.schoolId,
      invoicePrefix: normalizedPrefix,
      defaultCurrency: normalizedCurrency,
      defaultDueDays: normalizedDueDays,
      preferredProvider: args.allowOnlinePayments ? "paystack" : "manual",
      paymentProviderMode: args.paymentProviderMode,
      allowManualPayments: args.allowManualPayments,
      allowOnlinePayments: args.allowOnlinePayments,
      updatedAt: now,
      updatedBy: viewer.userId,
    } as const;

    if (existingSettings) {
      await ctx.db.patch(existingSettings._id, nextSettings);
      const updatedSettings = await ctx.db.get(existingSettings._id);
      if (!updatedSettings) {
        throw new ConvexError("Billing settings not found after update");
      }

      return billingSettingsDocToReturn(updatedSettings);
    }

    const settingsId = await ctx.db.insert("schoolBillingSettings", {
      ...nextSettings,
      createdAt: now,
    });
    const createdSettings = await ctx.db.get(settingsId);
    if (!createdSettings) {
      throw new ConvexError("Billing settings not found after creation");
    }

    return billingSettingsDocToReturn(createdSettings);
  },
});

export const listFeePlanClassOptions = query({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.array(feePlanClassOptionValidator),
  handler: async (ctx, args) => {
    const viewer = await getAuthorizedBillingViewer(ctx, "finance.fee_plans.manage", args.schoolId);
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", viewer.schoolId))
      .collect();
    return classes
      .filter((classDoc) => !classDoc.isArchived)
      .map((classDoc) => ({ _id: classDoc._id, name: classDoc.name }));
  },
});

export const listFeePlans = query({
  args: {},
  returns: v.array(billingFeePlanValidator),
  handler: async (ctx) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { capability: "finance.fee_plans.manage" });
    assertAdmin(viewer);

    const feePlans = await ctx.db
      .query("feePlans")
      .withIndex("by_school", (q: any) => q.eq("schoolId", viewer.schoolId))
      .collect();

    return feePlans.map((feePlan) => feePlanDocToReturn(feePlan));
  },
});

export const createFeePlan = mutation({
  args: createFeePlanValidator,
  returns: billingFeePlanValidator,
  handler: async (ctx, args) => {
    const { viewer } = await authorizeFeePlanLifecycle(ctx, false, args.schoolId);

    const name = normalizeBillingText(args.name);
    if (!name) {
      throw new ConvexError("Fee plan name is required");
    }

    if (args.lineItems.length === 0) {
      throw new ConvexError("At least one fee-plan line item is required");
    }

    if (args.lineItems.some(item => item.amount < 0)) {
      throw new ConvexError("Fee items cannot be negative. Request approval for discounts separately.");
    }
    if (args.firstPaymentMinMinor !== undefined) {
      requirePositiveMinor(args.firstPaymentMinMinor);
      if (args.allowPartialPayments !== true) throw new ConvexError("Allow part payments before setting a first payment minimum.");
    }
    const normalizedLineItems = normalizeBillingLineItems(args.lineItems, name);
    const policy = buildBillingInstallmentPolicy(args.installmentPolicy);
    if (policy.enabled && policy.installmentCount > 1 && policy.intervalDays <= 0) {
      throw new ConvexError("Installment plans need a positive interval");
    }

    const billingMode = args.billingMode ?? "class_default";
    const targetClassIds = normalizeClassIdList(args.targetClassIds ?? []);
    if (billingMode === "manual_extra" && targetClassIds.length > 0) {
      throw new ConvexError("Manual extra fee plans cannot target classes");
    }

    if (targetClassIds.length > 0) {
      const targetClasses = await Promise.all(
        targetClassIds.map((classId) => ctx.db.get(classId))
      );
      for (const classDoc of targetClasses) {
        if (!classDoc || classDoc.schoolId !== viewer.schoolId || classDoc.isArchived) {
          throw new ConvexError("One or more target classes are not available");
        }
      }
    }

    const now = Date.now();
    if (args.bankAccountId) {
      const account = await ctx.db.get(args.bankAccountId);
      const currency = normalizeBillingText(args.currency)?.toUpperCase() ?? "NGN";
      if (!account || account.schoolId !== viewer.schoolId || account.status !== "active" || account.currency !== currency) throw new ConvexError("Select an active school bank account matching fee plan currency");
    }
    const feePlanId = await ctx.db.insert("feePlans", {
      bankAccountId: args.bankAccountId,
      schoolId: viewer.schoolId,
      name,
      description: normalizeBillingText(args.description),
      currency: normalizeBillingText(args.currency)?.toUpperCase() ?? "NGN",
      billingMode,
      targetClassIds,
      lineItems: normalizedLineItems,
      installmentPolicy: policy,
      allowPartialPayments: args.allowPartialPayments,
      firstPaymentMinMinor: args.firstPaymentMinMinor,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      createdBy: viewer.userId,
      updatedBy: viewer.userId,
    });

    const feePlan = await ctx.db.get(feePlanId);
    if (!feePlan) {
      throw new ConvexError("Fee plan not found after creation");
    }

    if ((args.draftId === undefined) !== (args.expectedDraftRevision === undefined)) {
      throw new ConvexError("Draft identity and revision must be supplied together");
    }
    if (args.draftId !== undefined && args.expectedDraftRevision !== undefined) {
      await finishFormDraft(ctx, {
        schoolId: viewer.schoolId,
        draftId: args.draftId,
        expectedRevision: args.expectedDraftRevision,
        expectedFormKey: "fee_plan_builder",
      }, "committed");
    }

    return feePlanDocToReturn(feePlan);
  },
});

export const archiveFeePlan = mutation({
  args: { schoolId: v.optional(v.id("schools")), feePlanId: v.id("feePlans") },
  returns: feePlanLifecycleResultValidator,
  handler: async (ctx, args) => {
    const { viewer, actor } = await authorizeFeePlanLifecycle(ctx, false, args.schoolId);
    const feePlan = await ctx.db.get(args.feePlanId);
    if (!feePlan || feePlan.schoolId !== viewer.schoolId) {
      throw new ConvexError("Fee plan not found");
    }
    if (!feePlan.isActive) {
      return { feePlanId: feePlan._id, status: "archived" as const };
    }

    await ctx.db.patch(feePlan._id, {
      isActive: false,
      lifecycleVersion: (feePlan.lifecycleVersion ?? 0) + 1,
      updatedAt: Date.now(),
      updatedBy: viewer.userId,
    });
    await recordFeePlanLifecycleAudit(ctx, actor, {
      schoolId: viewer.schoolId,
      feePlanId: feePlan._id,
      action: "archived",
      summary: `Archived fee plan ${feePlan.name}; historical invoices and payments retained.`,
    });
    return { feePlanId: feePlan._id, status: "archived" as const };
  },
});

export const restoreFeePlan = mutation({
  args: { schoolId: v.optional(v.id("schools")), feePlanId: v.id("feePlans") },
  returns: feePlanLifecycleResultValidator,
  handler: async (ctx, args) => {
    const { viewer, actor } = await authorizeFeePlanLifecycle(ctx, false, args.schoolId);
    const feePlan = await ctx.db.get(args.feePlanId);
    if (!feePlan || feePlan.schoolId !== viewer.schoolId) {
      throw new ConvexError("Fee plan not found");
    }
    if (feePlan.isActive) {
      return { feePlanId: feePlan._id, status: "active" as const };
    }

    await ctx.db.patch(feePlan._id, {
      isActive: true,
      lifecycleVersion: (feePlan.lifecycleVersion ?? 0) + 1,
      updatedAt: Date.now(),
      updatedBy: viewer.userId,
    });
    await recordFeePlanLifecycleAudit(ctx, actor, {
      schoolId: viewer.schoolId,
      feePlanId: feePlan._id,
      action: "restored",
      summary: `Restored fee plan ${feePlan.name} for future invoice generation.`,
    });
    return { feePlanId: feePlan._id, status: "active" as const };
  },
});

export const deleteUnusedFeePlan = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    feePlanId: v.id("feePlans"),
    expectedName: v.string(),
    runId: v.optional(v.union(v.id("feePlanLifecycleRuns"), v.null())),
  },
  returns: deleteUnusedFeePlanResultValidator,
  handler: async (ctx, args) => {
    const { viewer, actor } = await authorizeFeePlanLifecycle(ctx, false, args.schoolId);
    const feePlan = await ctx.db.get(args.feePlanId);
    if (!feePlan || feePlan.schoolId !== viewer.schoolId) {
      throw new ConvexError("Fee plan not found");
    }
    if (args.expectedName !== feePlan.name) {
      throw new ConvexError("Fee plan changed; reload before deleting it");
    }

    const run = await startOrResumeFeePlanLifecycleRun(ctx, {
      runId: args.runId,
      schoolId: viewer.schoolId,
      feePlanId: feePlan._id,
      actorUserId: viewer.userId,
      operation: "delete_unused",
      lifecycleVersion: feePlan.lifecycleVersion ?? 0,
      expectedName: args.expectedName,
    });
    const application = await ctx.db
      .query("feePlanApplications")
      .withIndex("by_fee_plan", (q) => q.eq("feePlanId", feePlan._id))
      .first();
    const invoicePage = application
      ? null
      : await ctx.db
          .query("studentInvoices")
          .withIndex("by_school", (q) => q.eq("schoolId", viewer.schoolId))
          .paginate({
            cursor: run.cursor,
            numItems: 25,
            maximumRowsRead: 25,
          });
    const invoice = invoicePage?.page.find((row) => row.feePlanId === feePlan._id);
    const now = Date.now();

    if (application || invoice) {
      await ctx.db.delete(run.runId);
      if (feePlan.isActive) {
        await ctx.db.patch(feePlan._id, {
          isActive: false,
          lifecycleVersion: run.lifecycleVersion + 1,
          updatedAt: now,
          updatedBy: viewer.userId,
        });
        await recordFeePlanLifecycleAudit(ctx, actor, {
          schoolId: viewer.schoolId,
          feePlanId: feePlan._id,
          action: "archived",
          summary: `Archived used fee plan ${feePlan.name} instead of deleting its financial history.`,
        });
      }
      return {
        feePlanId: feePlan._id,
        status: "archived" as const,
        hasMore: false,
        continueRunId: null,
      };
    }

    if (!invoicePage?.isDone) {
      const lifecycleVersion = feePlan.isActive
        ? run.lifecycleVersion + 1
        : run.lifecycleVersion;
      if (feePlan.isActive) {
        await ctx.db.patch(feePlan._id, {
          isActive: false,
          lifecycleVersion,
          updatedAt: now,
          updatedBy: viewer.userId,
        });
      }
      await ctx.db.patch(run.runId, {
        cursor: invoicePage?.continueCursor ?? null,
        lifecycleVersion,
        updatedAt: now,
      });
      return {
        feePlanId: feePlan._id,
        status: "archived" as const,
        hasMore: true,
        continueRunId: run.runId,
      };
    }

    await ctx.db.delete(feePlan._id);
    await ctx.db.delete(run.runId);
    await recordFeePlanLifecycleAudit(ctx, actor, {
      schoolId: viewer.schoolId,
      feePlanId: feePlan._id,
      action: "deleted_unused",
      summary: `Permanently deleted unused fee plan ${feePlan.name}; no application or invoice history existed.`,
    });
    return {
      feePlanId: feePlan._id,
      status: "deleted" as const,
      hasMore: false,
      continueRunId: null,
    };
  },
});

export const revokeFeePlanInvoices = mutation({
  args: {
    feePlanId: v.id("feePlans"),
    reason: v.string(),
    runId: v.optional(v.union(v.id("feePlanLifecycleRuns"), v.null())),
  },
  returns: revokeFeePlanInvoicesResultValidator,
  handler: async (ctx, args) => {
    const { viewer, actor } = await authorizeFeePlanLifecycle(ctx, true);
    const feePlan = await ctx.db.get(args.feePlanId);
    if (!feePlan || feePlan.schoolId !== viewer.schoolId) {
      throw new ConvexError("Fee plan not found");
    }

    const reason = normalizeBillingText(args.reason);
    if (!reason || reason.length < 5) {
      throw new ConvexError("Give a reason of at least 5 characters for invoice revocation");
    }
    if (reason.length > 500) {
      throw new ConvexError("Invoice revocation reason must be 500 characters or fewer");
    }

    const run = await startOrResumeFeePlanLifecycleRun(ctx, {
      runId: args.runId,
      schoolId: viewer.schoolId,
      feePlanId: feePlan._id,
      actorUserId: viewer.userId,
      operation: "revoke_invoices",
      lifecycleVersion: feePlan.lifecycleVersion ?? 0,
      reason,
    });
    const invoicePage = await ctx.db
      .query("studentInvoices")
      .withIndex("by_school", (q) => q.eq("schoolId", viewer.schoolId))
      .paginate({
        cursor: run.cursor,
        numItems: 25,
        maximumRowsRead: 25,
      });
    const batch = invoicePage.page.filter((invoice) => {
      if (invoice.feePlanId !== feePlan._id) return false;
      const paymentBlocked =
        invoice.amountPaid > 0 ||
        invoice.status === "paid" ||
        invoice.status === "partially_paid";
      return !paymentBlocked && invoice.status !== "cancelled" && invoice.status !== "waived";
    });

    const now = Date.now();
    const lifecycleVersion = feePlan.isActive
      ? run.lifecycleVersion + 1
      : run.lifecycleVersion;
    if (feePlan.isActive) {
      await ctx.db.patch(feePlan._id, {
        isActive: false,
        lifecycleVersion,
        updatedAt: now,
        updatedBy: viewer.userId,
      });
      await recordFeePlanLifecycleAudit(ctx, actor, {
        schoolId: viewer.schoolId,
        feePlanId: feePlan._id,
        action: "archived_for_revocation",
        summary: `Archived fee plan ${feePlan.name} before revoking unpaid invoices; reason: ${reason}`,
      });
    }

    for (const invoice of batch) {
      await postLedgerEntry(ctx, {
        schoolId: invoice.schoolId, invoice, kind: "cancel",
        idempotencyKey: `cancel:${invoice._id}`, request: reason,
        actor: { role: "school_finance", userId: viewer.userId }, reason,
      });
    }

    if (batch.length > 0) {
      await recordFeePlanLifecycleAudit(ctx, actor, {
        schoolId: viewer.schoolId,
        feePlanId: feePlan._id,
        action: "invoices_revoked",
        summary: `Revoked ${batch.length} unpaid invoice${batch.length === 1 ? "" : "s"} from fee plan ${feePlan.name}; reason: ${reason}`,
      });
    }
    if (invoicePage.isDone) {
      await ctx.db.delete(run.runId);
    } else {
      await ctx.db.patch(run.runId, {
        cursor: invoicePage.continueCursor,
        lifecycleVersion,
        updatedAt: now,
      });
    }
    return {
      feePlanId: feePlan._id,
      revokedCount: batch.length,
      hasMore: !invoicePage.isDone,
      continueRunId: invoicePage.isDone ? null : run.runId,
    };
  },
});

const batchCancellationArgs = {
  schoolId: v.optional(v.id("schools")),
  feePlanApplicationId: v.id("feePlanApplications"), sendNotices: v.boolean(),
};

async function invoiceCancellationState(ctx: QueryCtx, invoice: Doc<"studentInvoices">, checkoutScope: "session" | "student" = "session") {
  if (invoice.status === "cancelled" || invoice.revokedAt != null) return "already_cancelled" as const;
  if (invoice.amountPaid > 0 || invoice.status === "paid" || invoice.status === "partially_paid" || invoice.lastPaymentId) return "paid" as const;
  const payments = await ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id)).take(51);
  if (payments.some(row => row.status !== "pending" && row.status !== "failed")) return "paid" as const;
  if (payments.length > 50 || payments.some(row => row.status === "pending")) return "in_flight" as const;
  // An oldest-first checkout is stored on the first bill, but may cover another bill for this learner.
  const related = await ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", invoice.studentId)).take(101);
  if (related.length > 100) return "in_flight" as const;
  for (const bill of related) {
    if (bill.schoolId !== invoice.schoolId || bill.currency !== invoice.currency) continue;
    // A multi-period checkout can include an individual past-due bill from an earlier session.
    if (bill._id !== invoice._id && checkoutScope === "session" &&
      (bill.sessionId !== invoice.sessionId || bill.status === "cancelled")) continue;
    const pending = await ctx.db.query("billingPaymentAttempts").withIndex("by_school_and_invoice", q =>
      q.eq("schoolId", invoice.schoolId).eq("invoiceId", bill._id)).filter(q => q.and(
        q.or(q.eq(q.field("paymentId"), null), q.eq(q.field("paymentId"), undefined)),
        ...(bill._id === invoice._id ? [] : [q.neq(q.field("oldestFirstReview"), undefined)]),
      )).first();
    if (pending) return "in_flight" as const;
  }
  return invoice.status === "waived" ? "unchanged" as const : "cancellable" as const;
}

const singleCancellationArgs = { schoolId: v.id("schools"), invoiceId: v.id("studentInvoices") };

async function reviewSingleInvoiceCancellation(ctx: QueryCtx, invoice: Doc<"studentInvoices">) {
  const state = invoice.feePlanApplicationId || !(invoice.manualOutstandingFee || invoice.origin === "adhoc")
    ? "ineligible" : await invoiceCancellationState(ctx, invoice, "student");
  let blockedReason = {
    ineligible: "Only individual past-due fees or ad hoc bills can be cancelled here.",
    already_cancelled: "This bill is already cancelled.",
    paid: "This bill has a payment on record.",
    in_flight: "A payment may still be in progress. Check its status before cancelling.",
    unchanged: "This bill has a fee reduction and cannot be cancelled here.",
    cancellable: null,
  }[state];
  if (!blockedReason && await ctx.db.query("paymentAllocations").withIndex("by_invoice", q =>
    q.eq("invoiceId", invoice._id)).first()) blockedReason = "This bill has a payment on record.";
  if (!blockedReason && (invoice.waiverAmount > 0 || invoice.discountAmount > 0)) {
    blockedReason = "This bill has a fee reduction and cannot be cancelled here.";
  }
  if (!blockedReason && (!(invoice.status === "issued" || invoice.status === "overdue") || invoice.balanceDue <= 0)) {
    blockedReason = "Only an unpaid bill with a balance due can be cancelled here.";
  }
  const sourceReference = invoice.manualOutstandingFee?.sourceReference ?? null;
  const evidence = JSON.stringify([invoice._id, invoice.invoiceNumber, invoiceVersion(invoice), blockedReason, sourceReference]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(evidence));
  return { invoiceNumber: invoice.invoiceNumber, billName: invoice.feePlanNameSnapshot, sourceReference,
    balanceDue: invoice.balanceDue, currency: invoice.currency, blockedReason,
    reviewedVersion: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") };
}

export const previewCancelSingleInvoice = query({
  args: singleCancellationArgs,
  handler: async (ctx, { schoolId, invoiceId }) => {
    await financeActor(ctx, schoolId, "finance.invoices.issue");
    return reviewSingleInvoiceCancellation(ctx, await financeInvoice(ctx, schoolId, invoiceId));
  },
});

export const cancelSingleInvoice = mutation({
  args: { ...singleCancellationArgs, reason: v.string(), reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, { schoolId, invoiceId, reason: inputReason, reviewedVersion, idempotencyKey }) => {
    const actor = await financeActor(ctx, schoolId, "finance.invoices.issue");
    const reason = financeReason(inputReason);
    const key = `cancel-single:${financeKey(idempotencyKey)}`;
    const request = JSON.stringify([invoiceId, reason, reviewedVersion]);
    await runFinanceBatch(ctx, schoolId, key, request, async () => {
      const invoice = await financeInvoice(ctx, schoolId, invoiceId);
      const preview = await reviewSingleInvoiceCancellation(ctx, invoice);
      if (preview.reviewedVersion !== reviewedVersion) throw new ConvexError("The bill or its payments changed. Review it again before cancelling.");
      if (preview.blockedReason) throw new ConvexError(preview.blockedReason);
      const entryId = await postLedgerEntry(ctx, { schoolId, invoice, kind: "cancel", idempotencyKey: `cancel:${invoiceId}`,
        request, actor, reason });
      await financeAudit(ctx, schoolId, actor, "cancel_single_invoice", "studentInvoice", invoiceId, key);
      return [entryId];
    });
    return { cancelled: true };
  },
});

async function reviewFeePlanBatchCancellation(ctx: QueryCtx, schoolId: Id<"schools">, args: {
  feePlanApplicationId: Id<"feePlanApplications">; sendNotices: boolean;
}) {
  const batch = await ctx.db.get("feePlanApplications", args.feePlanApplicationId);
  if (!batch || batch.schoolId !== schoolId) throw new ConvexError("Issuance batch not found.");
  const [school, klass, term, plan, classInvoices] = await Promise.all([
    ctx.db.get("schools", schoolId), ctx.db.get("classes", batch.classId), ctx.db.get("academicTerms", batch.termId),
    ctx.db.get("feePlans", batch.feePlanId),
    ctx.db.query("studentInvoices").withIndex("by_school_and_class", q => q.eq("schoolId", schoolId).eq("classId", batch.classId))
      .take(2001),
  ]);
  const invoices = classInvoices.filter(invoice => invoice.feePlanApplicationId === batch._id);
  if (classInvoices.length > 2000 || school?.status !== "active" || klass?.schoolId !== schoolId || term?.schoolId !== schoolId || term.sessionId !== batch.sessionId ||
      plan?.schoolId !== schoolId || invoices.length !== batch.createdInvoiceCount || invoices.length > 250 ||
      invoices.some(invoice => invoice.sessionId !== batch.sessionId || invoice.termId !== batch.termId || invoice.feePlanId !== batch.feePlanId)) {
    throw new ConvexError("The complete issuance batch is unavailable for review.");
  }
  const rows = await Promise.all(invoices.map(async invoice => ({ invoice, state: await invoiceCancellationState(ctx, invoice) })));
  const cancellable = rows.filter(row => row.state === "cancellable").map(row => row.invoice);
  const modules = resolveSchoolModuleFeatures(school.features);
  const noticeInvoices = cancellable.filter(invoice => invoice.status !== "draft");
  const { deliveryEnabled, revision: settingsRevision } = await billingNoticeDeliveryState(ctx, schoolId);
  const canSend = deliveryEnabled && modules.billing && modules.familyPortal && modules.collectionsV2 &&
    noticeInvoices.length > 0 && noticeInvoices.length <= maxNoticeInvoices &&
    Boolean(await requireCapability(ctx, schoolId, "comms.parents.send").catch(() => null));
  const message = canSend && resolveConfiguredEmailSender().apiKey ? billingNoticeMessage(school, "bill_cancelled") : null;
  const recipients = message && args.sendNotices ? await noticeAudience(ctx, schoolId, "bill_cancelled", noticeInvoices) : [];
  const deliveries = recipients.filter(row => row.bindings.length);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    batch._id, args.sendNotices, rows.map(({ invoice, state }) => [invoice._id, invoiceVersion(invoice), state]),
    deliveries.map(row => [row.email, row.bindings]), args.sendNotices ? [message, settingsRevision] : null,
  ])));
  const counts = { cancellable: cancellable.length, paid: 0, in_flight: 0, already_cancelled: 0, unchanged: 0 };
  for (const row of rows) if (row.state !== "cancellable") counts[row.state]++;
  return { batch, school, cancellable, noticeInvoices, deliveries, message, settingsRevision, preview: {
    schoolName: school.name, planName: plan.name, className: klass.name, termName: term.name, issuedAt: batch.createdAt, counts,
    bills: rows.map(({ invoice, state }) => ({ id: invoice._id, reference: invoice.invoiceNumber, state })),
    noticeCount: deliveries.length, noticesAvailable: Boolean(message),
    reviewedVersion: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""),
  } };
}

export const previewCancelFeePlanBatch = query({
  args: batchCancellationArgs,
  handler: async (ctx, args) => {
    const { viewer } = await authorizeFeePlanLifecycle(ctx, true, args.schoolId);
    return (await reviewFeePlanBatchCancellation(ctx, viewer.schoolId, args)).preview;
  },
});

export const cancelFeePlanBatch = mutation({
  args: { ...batchCancellationArgs, reason: v.string(), reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { viewer } = await authorizeFeePlanLifecycle(ctx, true, args.schoolId);
    const { schoolId, userId } = viewer;
    const reason = financeReason(args.reason);
    const key = `cancel-batch:${financeKey(args.idempotencyKey)}`;
    const request = JSON.stringify([userId, args.feePlanApplicationId, args.reviewedVersion, args.sendNotices, reason]);
    const previous = await financeOperationByKey(ctx, schoolId, key);
    if (previous) {
      if (previous.request !== request || !previous.batchCancellation) throw new ConvexError("This request reference was already used.");
      return previous.batchCancellation;
    }
    const { batch, school, cancellable, noticeInvoices, deliveries, message, settingsRevision, preview } = await reviewFeePlanBatchCancellation(ctx, schoolId, args);
    if (args.reviewedVersion !== preview.reviewedVersion) throw new ConvexError("The batch changed. Review it again before cancelling.");
    if (!cancellable.length) throw new ConvexError("There are no unpaid invoices to cancel in this batch.");
    const actor = { userId, role: "school_finance" } as const;
    const entryIds = [];
    for (const invoice of cancellable) {
      entryIds.push(await postLedgerEntry(ctx, { schoolId, invoice, kind: "cancel", idempotencyKey: `cancel:${invoice._id}`,
        request, actor, reason }));
    }
    if (message && deliveries.length) {
      const invoices = await Promise.all(noticeInvoices.map(async invoice => {
        const cancelled = await ctx.db.get("studentInvoices", invoice._id);
        if (cancelled?.status !== "cancelled") throw new ConvexError("Could not confirm cancellation for a notice.");
        return { invoiceId: cancelled._id, version: noticeInvoiceVersion(cancelled) };
      }));
      await enqueueCampaign(ctx, school, { createdBy: userId, triggerKind: "bill_cancelled", templateKey: "bill_cancelled", audienceKind: "parents",
        sourceType: "billing_notice", sourceId: key, billingNoticeReview: request, scheduledFor: Date.now(), skippedNoEmailCount: 0,
        billingNoticeSnapshot: { settingsRevision, message, invoices, classId: batch.classId, termId: batch.termId, sessionId: batch.sessionId },
        recipients: deliveries.map(({ recipient, bindings }) => ({ ...recipient, billingEmailBindings: bindings })) });
    }
    const result = { cancelledCount: cancellable.length, noticeCount: deliveries.length };
    await ctx.db.insert("financeOperations", { schoolId, idempotencyKey: key, request, entryIds, batchCancellation: result });
    await financeAudit(ctx, schoolId, actor, "cancel_fee_plan_batch", "feePlanApplication", batch._id, key);
    return result;
  },
});

const feePlanStudentCandidatesValidator = v.object({ schoolId: v.id("schools"), ...feePlanPeriodFields });
type FeePlanPeriod = Infer<typeof feePlanStudentCandidatesValidator>;

async function getSingleStudentFeePlanPeriod(ctx: QueryCtx, args: FeePlanPeriod) {
  const [feePlan, classDoc, session, term] = await Promise.all([
    ctx.db.get(args.feePlanId), ctx.db.get(args.classId), ctx.db.get(args.sessionId), ctx.db.get(args.termId),
  ]);
  if (!feePlan || feePlan.schoolId !== args.schoolId) throw new ConvexError("Fee plan not found");
  if (!feePlan.isActive) throw new ConvexError("Archived fee plans cannot generate invoices");
  if (!classDoc || classDoc.schoolId !== args.schoolId || classDoc.isArchived) throw new ConvexError("Class not found");
  if (!session || session.schoolId !== args.schoolId || session.isArchived) throw new ConvexError("Session not found");
  if (!term || term.schoolId !== args.schoolId || term.sessionId !== session._id) {
    throw new ConvexError("Term not found in the selected session");
  }
  const classIds = feePlanTargetClassIds(feePlan);
  if (classIds.length && !classIds.includes(args.classId)) {
    throw new ConvexError("This fee plan is not assigned to the selected class");
  }
  return { feePlan, classDoc, session, term };
}

async function findExistingFeePlanInvoice(
  ctx: QueryCtx,
  args: Omit<FeePlanPeriod, "classId">,
  studentId: Id<"students">,
) {
  // The invoice still belongs to the student if they move to another class this term.
  const invoices = () => ctx.db.query("studentInvoices")
    .withIndex("by_student", q => q.eq("studentId", studentId))
    .filter(q => q.and(q.eq(q.field("schoolId"), args.schoolId), q.eq(q.field("feePlanId"), args.feePlanId),
      q.eq(q.field("sessionId"), args.sessionId), q.eq(q.field("termId"), args.termId)))
    .order("desc");
  const latest = await invoices().first();
  // Show a live invoice first if historical data contains both a cancelled and a live bill.
  return latest?.status === "cancelled"
    ? (await invoices().filter(q => q.neq(q.field("status"), "cancelled")).first()) ?? latest
    : latest;
}

export const listFeePlanSingleStudentCandidates = query({
  args: feePlanStudentCandidatesValidator,
  returns: v.array(v.object({
    studentId: v.id("students"),
    name: v.string(),
    admissionNumber: v.string(),
    alreadyBilled: v.boolean(),
    invoiceNumber: v.optional(v.string()),
    invoiceCancelled: v.optional(v.boolean()),
  })),
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.invoices.issue" });
    await requireCapability(ctx, viewer.schoolId, "finance.invoices.issue");
    const { session } = await getSingleStudentFeePlanPeriod(ctx, args);
    const rows = await listActiveStudentsInClassForSession(ctx, {
      schoolId: viewer.schoolId, classId: args.classId, session, read: studentMembershipReadBudget(),
    });
    return await Promise.all(rows.map(async ({ student, user }) => {
      const invoice = await findExistingFeePlanInvoice(ctx, args, student._id);
      return {
        studentId: student._id,
        name: getReadableUserName(user).displayName || "Unnamed student",
        admissionNumber: student.admissionNumber,
        alreadyBilled: invoice !== null,
        ...(invoice ? { invoiceNumber: getInvoiceDisplayName(invoice.invoiceNumber), invoiceCancelled: invoice.status === "cancelled" } : {}),
      };
    }));
  },
});

export const createInvoiceFromFeePlan = mutation({
  args: createInvoiceValidator,
  returns: billingInvoiceValidator,
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.invoices.issue" });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "finance.invoices.issue");
    else assertAdmin(viewer);

    if (args.dueDate !== undefined && !Number.isFinite(args.dueDate)) throw new ConvexError("Enter a valid due date.");
    const scope = { ...args, schoolId: viewer.schoolId };
    const [{ feePlan, classDoc, session, term }, student, activeSession] = await Promise.all([
      getSingleStudentFeePlanPeriod(ctx, scope), ctx.db.get(args.studentId), getActiveSession(ctx, viewer.schoolId),
    ]);
    if (student && student.schoolId === viewer.schoolId && !student.isArchived &&
        (student.enrollmentStatus === "withdrawn" || student.enrollmentStatus === "suspended")) {
      throw new ConvexError("Student not found in the selected class because enrollment is inactive.");
    }
    if (
      !student ||
      !(await isStudentEnrolledInClassForSession(ctx, {
        student,
        schoolId: viewer.schoolId,
        classId: args.classId,
        sessionId: args.sessionId,
        session,
        activeSession,
      }))
    ) {
      throw new ConvexError("Student not found in the selected class");
    }

    const duplicateInvoice = await findExistingFeePlanInvoice(ctx, scope, student._id);
    if (duplicateInvoice) {
      const number = getInvoiceDisplayName(duplicateInvoice.invoiceNumber);
      throw new ConvexError(duplicateInvoice.status === "cancelled"
        ? `Invoice ${number} for this student, fee plan and term was cancelled. A replacement cannot be issued here.`
        : `Invoice ${number} already exists for this student, fee plan and term.`);
    }

    const school = await ctx.db.get(viewer.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    const settingsRecord = await ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q: any) => q.eq("schoolId", viewer.schoolId))
      .unique();

    const invoice = await createInvoiceFromFeePlanRecord({
      bankAccountId: args.bankAccountId,
      ctx,
      school,
      settingsRecord,
      feePlan,
      student,
      classDoc,
      session,
      term,
      waiverAmount: args.waiverAmount,
      discountAmount: args.discountAmount,
      dueDate: args.dueDate,
      defaultDueDays: args.schoolId ? feePlan.installmentPolicy.firstDueDays : undefined,
      notes: args.notes,
      issuedBy: viewer.userId,
    });
    if (!invoice) {
      throw new ConvexError("Invoice not found after creation");
    }

    return invoiceDocToReturn(invoice);
  },
});

export const applyFeePlanToClassStudents = mutation({
  args: applyFeePlanValidator,
  returns: applyFeePlanResultValidator,
  handler: async (ctx, args) => {
    const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "finance.invoices.issue" });
    if (args.schoolId) await requireCapability(ctx, viewer.schoolId, "finance.invoices.issue");
    else assertAdmin(viewer);

    const [feePlan, classDoc, session, term, school] = await Promise.all([
      ctx.db.get(args.feePlanId),
      ctx.db.get(args.classId),
      ctx.db.get(args.sessionId),
      ctx.db.get(args.termId),
      ctx.db.get(viewer.schoolId),
    ]);

    if (!school) {
      throw new ConvexError("School not found");
    }
    if (!feePlan || feePlan.schoolId !== viewer.schoolId) {
      throw new ConvexError("Fee plan not found");
    }
    if (!classDoc || classDoc.schoolId !== viewer.schoolId || classDoc.isArchived) {
      throw new ConvexError("Class not found");
    }
    if (!session || session.schoolId !== viewer.schoolId) {
      throw new ConvexError("Session not found");
    }
    if (!term || term.schoolId !== viewer.schoolId || String(term.sessionId) !== String(session._id)) {
      throw new ConvexError("Term not found in the selected session");
    }

    const feePlanMode = feePlanBillingMode(feePlan);
    if (feePlanMode !== "class_default") {
      throw new ConvexError("Manual extra fee plans cannot be bulk applied");
    }

    const targetClassIds = feePlanTargetClassIds(feePlan);
    if (
      targetClassIds.length > 0 &&
      !targetClassIds.some((targetClassId) => String(targetClassId) === String(args.classId))
    ) {
      throw new ConvexError("This fee plan is not assigned to the selected class");
    }

    const [activeSession, settingsRecord] = await Promise.all([
      getActiveSession(ctx, viewer.schoolId),
      ctx.db
        .query("schoolBillingSettings")
        .withIndex("by_school", (q: any) => q.eq("schoolId", viewer.schoolId))
        .unique(),
    ]);

    const activeStudentRows = await listActiveStudentsInClassForSession(ctx, {
      schoolId: viewer.schoolId,
      classId: args.classId,
      session,
      activeSession,
    });
    const activeStudents = activeStudentRows.map(({ student }) => student);
    const scope = { ...args, schoolId: viewer.schoolId };

    const applicationId = await ctx.db.insert("feePlanApplications", {
      schoolId: viewer.schoolId,
      feePlanId: args.feePlanId,
      classId: args.classId,
      sessionId: args.sessionId,
      termId: args.termId,
      studentCount: activeStudents.length,
      createdInvoiceCount: 0,
      skippedInvoiceCount: 0,
      notes: normalizeBillingText(args.notes),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: viewer.userId,
    });

    let createdCount = 0;
    let skippedCount = 0;
    const orderedStudents = [...activeStudents].sort((left, right) => left.admissionNumber.localeCompare(right.admissionNumber));

    for (const student of orderedStudents) {
      if (await findExistingFeePlanInvoice(ctx, scope, student._id)) {
        skippedCount += 1;
        continue;
      }

      const createdInvoice = await createInvoiceFromFeePlanRecord({
        bankAccountId: args.bankAccountId,
        ctx,
        school,
        settingsRecord,
        feePlan,
        student,
        classDoc,
        session,
        term,
        applicationId,
        issuedBy: viewer.userId,
        notes: args.notes,
      });

      if (!createdInvoice) {
        throw new ConvexError("Invoice creation failed during bulk application");
      }

      createdCount += 1;
    }

    await ctx.db.patch(applicationId, {
      createdInvoiceCount: createdCount,
      skippedInvoiceCount: skippedCount,
      updatedAt: Date.now(),
    });

    const application = await ctx.db.get(applicationId);
    if (!application) {
      throw new ConvexError("Fee plan application not found after creation");
    }

    return {
      application: feePlanApplicationDocToReturn(application),
      createdCount,
      skippedCount,
    };
  },
});

export const recordManualPayment = mutation({
  args: manualPaymentValidator,
  returns: v.object({
    invoice: billingInvoiceValidator,
    payment: billingPaymentValidator,
  }),
  handler: async (ctx, args) => {
    const viewer = await getAuthorizedBillingViewer(ctx, "finance.payments.record_manual", args.schoolId);
    const invoice = await loadInvoiceById(ctx, args.invoiceId);
    if (!invoice || invoice.schoolId !== viewer.schoolId) {
      throw new ConvexError("Invoice not found");
    }

    const reference = financeKey(normalizeBillingReference(args.externalSettlementRef ?? args.reference));
    const amountMinor = nairaToMinor(args.amountReceived);
    const idempotencyKey = args.idempotencyKey ? `manual:request:${financeKey(args.idempotencyKey)}` : `manual:reference:${reference}`;
    const request = JSON.stringify([invoice._id, reference, amountMinor, args.settlementProvider, args.paymentMethod,
      args.fundingSource ?? "family", args.receivedAt, args.notes, args.payerName, args.payerEmail]);
    const replay = await replayPayment(ctx, invoice, idempotencyKey, request);
    if (replay) return { invoice: invoiceDocToReturn(replay.invoice), payment: paymentDocToReturn(replay.payment, await receiptStatus(ctx, replay.payment)) };
    const knownAttempt = await loadBillingPaymentAttemptByReference(ctx, viewer.schoolId, reference);
    if (knownAttempt?.oldestFirstReview) throw new ConvexError("Check this payment using its original checkout reference");
    const attempt = args.paymentMethod === "bank_transfer" ? knownAttempt : null;
    if (attempt && attempt.invoiceId !== invoice._id) throw new ConvexError("This payment reference belongs to another invoice");
    const activeMode = await activeBillingProviderMode(ctx, viewer.schoolId);
    if (attempt?.provider === "paystack" && (attempt.providerMode ?? "test") !== activeMode) {
      throw new ConvexError("This payment reference is for a different Paystack mode");
    }
    const matchingPaystack = !attempt && args.paymentMethod === "bank_transfer"
      ? await ledgerBySettlement(ctx, viewer.schoolId, "paystack", reference) : null;
    const knownProvider = attempt?.provider ?? matchingPaystack?.provider;
    if (knownProvider && args.settlementProvider && args.settlementProvider !== knownProvider) {
      throw new ConvexError("The selected provider does not match this payment reference");
    }
    const provider = knownProvider ?? args.settlementProvider ?? "manual";
    if (provider === "paystack" && (await ledgerBySettlement(ctx, viewer.schoolId, "manual", reference))?.kind === "sponsor_credit") {
      throw new ConvexError("This payment reference is already recorded as a sponsor deposit");
    }
    if (provider !== "manual" && (args.paymentMethod !== "bank_transfer" || (args.fundingSource && args.fundingSource !== "family"))) {
      throw new ConvexError("A provider settlement must be recorded as a family bank transfer");
    }
    const paystackTransfers = await paystackTransfersForReference(ctx, viewer.schoolId, reference);
    const matchingTransfer = paystackTransfers.find(transfer => transfer.providerMode === activeMode);
    if (paystackTransfers.length && !matchingTransfer) throw new ConvexError("This payment reference is for a different Paystack mode");
    if (matchingTransfer || (provider !== "paystack" && provider !== "manual" &&
        await unmatchedBySettlement(ctx, viewer.schoolId, provider, undefined, reference))) {
      throw new ConvexError("Match this verified transfer in the reconciliation queue");
    }
    const paymentResult = await createPaymentAndAllocation(ctx, {
      invoice, provider, providerMode: provider === "paystack" ? activeMode : undefined, reference, amountMinor,
      manualRequest: request, idempotencyKey,
      paymentMethod: args.paymentMethod, receivedAt: args.receivedAt ?? Date.now(),
      payerName: args.payerName, payerEmail: args.payerEmail, notes: args.notes, fundingSource: args.fundingSource,
      actor: { role: viewer.role, userId: viewer.userId },
    });
    return {
      invoice: invoiceDocToReturn(paymentResult.invoice),
      payment: paymentDocToReturn(paymentResult.payment, await receiptStatus(ctx, paymentResult.payment)),
    };
  },
});

const manualPaymentReversalTarget = v.object({ schoolId: v.id("schools"), paymentId: v.id("billingPayments") });

async function reviewManualReversal(ctx: QueryCtx, { schoolId, paymentId }: Infer<typeof manualPaymentReversalTarget>, asOf?: number) {
  const payment = await ctx.db.get("billingPayments", paymentId);
  if (!payment || payment.schoolId !== schoolId) throw new ConvexError("Payment not found");
  if ((payment.provider && payment.provider !== "manual") || payment.paymentMethod === "online" || payment.fundingSource === "sponsor") {
    return { blockedReason: "Only recorded manual payments can be reversed here." };
  }
  if (payment.status === "reversed" || await paymentReversal(ctx, paymentId)) {
    return { blockedReason: "This payment has already been reversed." };
  }
  if (payment.status !== "successful" && payment.status !== "reconciled") {
    return { blockedReason: "This payment has not cleared." };
  }
  const entry = await paymentLedgerEntry(ctx, paymentId);
  if (!entry || entry.schoolId !== schoolId || entry.invoiceId !== payment.invoiceId ||
      (entry.provider && entry.provider !== "manual") || entry.fundingSource === "sponsor" || entry.allocationSplit || !entry.effect) {
    return { blockedReason: "This payment does not have a manual ledger entry that can be reversed." };
  }
  // Verified provider settlements can be linked to an existing manual transfer receipt.
  const gatewayEvent = await ctx.db.query("paymentGatewayEvents").withIndex("by_reference", q => q.eq("reference", payment.reference))
    .filter(q => q.and(q.eq(q.field("schoolId"), schoolId), q.eq(q.field("paymentId"), paymentId),
      q.neq(q.field("provider"), "manual"), q.eq(q.field("signatureValid"), true), q.eq(q.field("verificationStatus"), "verified")))
    .first();
  if (gatewayEvent) return { blockedReason: "This receipt is linked to a verified provider payment." };
  const invoice = await ctx.db.get("studentInvoices", payment.invoiceId);
  if (!invoice || invoice.schoolId !== schoolId || invoice.revokedAt != null || invoice.status === "cancelled" || invoice.status === "draft") {
    return { blockedReason: "This payment's invoice is not available for reversal." };
  }
  const paidMinor = nairaToMinor(invoice.amountPaid) - entry.effect.paidMinor;
  const totalMinor = nairaToMinor(invoice.subtotal) - nairaToMinor(invoice.waiverAmount) - nairaToMinor(invoice.discountAmount);
  if (paidMinor < 0 || totalMinor < paidMinor) return { blockedReason: "Reversing this payment would leave an invalid invoice balance." };
  const amountPaid = minorToNaira(paidMinor);
  return {
    blockedReason: null, reviewedVersion: invoiceVersion(invoice), entryId: entry._id, amountMinor: entry.amountMinor,
    paymentReference: payment.reference, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency,
    current: { amountPaid: invoice.amountPaid, balanceDue: invoice.balanceDue, status: invoice.status },
    projected: { amountPaid, balanceDue: minorToNaira(totalMinor - paidMinor), status: deriveBillingInvoiceStatus({
      amountPaid, totalAmount: minorToNaira(totalMinor), dueDate: invoice.dueDate, now: asOf ?? invoice.updatedAt,
    }) },
  };
}

export const previewManualPaymentReversal = query({
  // Without a caller's review time, project the due-date status at the invoice's last update.
  args: { ...manualPaymentReversalTarget.fields, asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return reviewManualReversal(ctx, args, args.asOf);
  },
});

export const reverseManualPayment = mutation({
  args: { ...manualPaymentReversalTarget.fields, reason: v.string(), idempotencyKey: v.string(), expectedInvoiceVersion: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { schoolId, paymentId } = args;
    const actor = await financeActor(ctx, schoolId, "finance.payments.record_manual");
    const reason = args.reason.trim();
    if (reason.length < 8 || reason.length > 240) throw new ConvexError("Enter a reason of 8 to 240 characters.");
    const idempotencyKey = `reverse-manual:${financeKey(args.idempotencyKey)}`;
    const request = JSON.stringify([paymentId, reason, args.expectedInvoiceVersion]);
    const existing = await ledgerByKey(ctx, schoolId, idempotencyKey);
    if (existing) {
      if (existing.request !== request) throw new ConvexError("This request reference has already been used for different details");
      return existing._id;
    }
    const review = await reviewManualReversal(ctx, args);
    if (review.blockedReason !== null) throw new ConvexError(review.blockedReason);
    if (args.expectedInvoiceVersion !== undefined && args.expectedInvoiceVersion !== review.reviewedVersion) {
      throw new ConvexError("The invoice changed. Review the updated balance before reversing the payment.");
    }
    const entryId = await postLedgerEntry(ctx, {
      kind: "reversal", schoolId, actor, reason, idempotencyKey, request, reversesEntryId: review.entryId,
      externalReference: review.paymentReference,
    });
    await recordAuditEventHelper(ctx, {
      schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
      actorEmailSnapshot: (await ctx.db.get("users", actor.userId))?.email ?? "finance",
      module: "finance", action: "billing.manual_payment_reversed", targetType: "billingPayment", targetId: paymentId,
      outcome: "success", correlationId: entryId,
      safeSummary: JSON.stringify({ paymentReference: review.paymentReference, invoiceNumber: review.invoiceNumber,
        amountMinor: review.amountMinor, reason }),
    });
    return entryId;
  },
});

export const reserveOldestFirstPaymentInternal = internalMutation({
  args: { invoiceId: v.id("studentInvoices"), amountMinor: v.number(), confirmation: v.string(), reference: v.string(), callbackUrl: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ existing: PaymentLinkResult } | { prepared: InvoicePaymentLinkContext & { invoiceId: Id<"studentInvoices"> } }> => {
    if (!oldestFirstPaymentsEnabled()) throw new ConvexError("Oldest-first checkout is not available yet");
    const { review, checkout, history, confirmation, school, guardianId, canStart } = await familyOldestFirstQuote(ctx, args);
    if (args.confirmation !== confirmation) throw new ConvexError("QUOTE_CHANGED: Review the updated fee allocation before paying.");
    const { pricing } = checkout;
    if (!canStart || !pricing.subaccountCode || !getMeloMasterPaystackSecretKey(checkout.mode)) {
      throw new ConvexError("Oldest-first checkout is not available for this school");
    }
    // Read existing attempts before inserting the reservation so simultaneous confirmations cannot both start checkout.
    for (const invoice of history) {
      const attempts = await ctx.db.query("billingPaymentAttempts").withIndex("by_school_and_invoice", q =>
        q.eq("schoolId", school._id).eq("invoiceId", invoice._id)).take(51);
      if (attempts.length > 50) throw new ConvexError("Ask your school to review the previous payments before paying again");
      const pending = attempts.find(attempt => !attempt.paymentId && attempt.oldestFirstReview);
      if (pending) {
        const frozen = pending.oldestFirstReview;
        if (frozen?.guardianId === guardianId && pending.invoiceId === checkout.invoiceId &&
            pending.providerMode === checkout.mode && pending.billingPeriodKey === checkout.billingPeriodKey &&
            pending.subaccountCode === pricing.subaccountCode && pending.grossAmountKobo === pricing.breakdown.grossAmountKobo &&
            pending.meloSaasFeeKobo === pricing.breakdown.meloSaasFeeKobo && pending.meloConvenienceFeeKobo === pricing.breakdown.meloConvenienceFeeKobo &&
            pending.estimatedPaystackFeeKobo === pricing.breakdown.estimatedPaystackFeeKobo && frozen.reviewedVersion === review.reviewedVersion &&
            Boolean(frozen.multiBucket) === true &&
            periodAllocationsEqual(frozen.periodAllocations, checkout.periodAllocations)) {
          const resume = await resumableOldestFirstCheckout(ctx, pending, guardianId);
          if (resume) return { existing: { provider: "paystack", reference: pending.reference, authorizationUrl: resume.authorizationUrl,
            accessCode: pending.accessCode, checkoutPayload: {} } };
        }
        throw new ConvexError({ code: "CHECK_ORIGINAL_PAYMENT", reference: pending.reference,
          message: "Check the original payment before starting another one." });
      }
    }
    const { breakdown } = pricing;
    const invoice = history.find(row => row._id === checkout.invoiceId);
    if (!invoice) throw new ConvexError("Bill not found");
    await upsertBillingPaymentAttemptRecord({ ctx, schoolId: school._id, invoiceId: invoice._id, provider: "paystack", providerMode: checkout.mode,
      reference: args.reference, gatewayReference: args.reference, amount: minorToNaira(breakdown.grossAmountKobo), currency: invoice.currency,
      routingMode: "mode_b_split", billingPeriodKey: checkout.billingPeriodKey, subaccountCode: pricing.subaccountCode,
      schoolAmountKobo: breakdown.schoolAmountKobo, grossAmountKobo: breakdown.grossAmountKobo, meloSaasFeeKobo: breakdown.meloSaasFeeKobo,
      meloConvenienceFeeKobo: breakdown.meloConvenienceFeeKobo, estimatedPaystackFeeKobo: breakdown.estimatedPaystackFeeKobo,
      isPartialPayment: breakdown.isPartialPayment, status: "link_generated", callbackUrl: args.callbackUrl, checkoutPayload: {},
      checkoutOrigin: "family_portal", checkoutPeriod: { sessionId: invoice.sessionId, termId: invoice.termId, cadence: pricing.billingCadence },
      oldestFirstReview: { amountMinor: review.amountMinor, reviewedVersion: review.reviewedVersion, scopeInvoiceId: args.invoiceId,
        requestedAmountMinor: args.amountMinor, guardianId, studentId: review.studentId, sessionId: invoice.sessionId, termId: invoice.termId,
        transactionKind: checkout.transactionKind, meloSaasTargetKobo: pricing.meloSaasTargetKobo,
        multiBucket: true, periodAllocations: checkout.periodAllocations } });
    return { prepared: { schoolId: school._id, schoolSlug: school.slug, invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency,
      sessionId: invoice.sessionId, termId: invoice.termId, mode: checkout.mode, pricing, quote: confirmation } };
  },
});

export const recordBillingPaymentAttemptGeneratedInternal = internalMutation({
  args: billingPaymentAttemptUpsertValidator,
  returns: billingPaymentAttemptValidator,
  handler: async (ctx, args) => {
    if (args.oldestFirstReview) {
      const { amountMinor, reviewedVersion } = args.oldestFirstReview;
      if (args.provider !== "paystack" || !args.providerMode || args.schoolAmountKobo !== amountMinor || args.amount === undefined ||
          !args.grossAmountKobo || args.grossAmountKobo !== nairaToMinor(args.amount) || args.grossAmountKobo < amountMinor ||
          args.status !== "link_generated" || args.paymentId) throw new ConvexError("The checkout does not match the reviewed fee split");
      const frozen = args.oldestFirstReview;
      if (args.routingMode === "mode_b_split") {
        if (!frozen.scopeInvoiceId || frozen.requestedAmountMinor === undefined) throw new ConvexError("Review the oldest billing period before starting checkout");
        const { review, checkout } = await quoteOldestFirstCheckout(ctx, { schoolId: args.schoolId, invoiceId: frozen.scopeInvoiceId,
          amountMinor: frozen.requestedAmountMinor });
        const breakdown = checkout?.pricing.breakdown;
        if (!checkout || !breakdown || !checkout.pricing.subaccountCode || args.subaccountCode !== checkout.pricing.subaccountCode ||
            args.invoiceId !== checkout.invoiceId || args.billingPeriodKey !== checkout.billingPeriodKey || args.providerMode !== checkout.mode ||
            frozen.sessionId !== checkout.bookingSessionId || frozen.termId !== checkout.bookingTermId || frozen.studentId !== review.studentId ||
            review.reviewedVersion !== reviewedVersion || review.currency !== args.currency || amountMinor !== breakdown.schoolAmountKobo ||
            frozen.transactionKind !== checkout.transactionKind || frozen.meloSaasTargetKobo !== checkout.pricing.meloSaasTargetKobo ||
            frozen.multiBucket !== true ||
            !periodAllocationsEqual(frozen.periodAllocations, checkout.periodAllocations) ||
            args.grossAmountKobo !== breakdown.grossAmountKobo ||
            args.meloSaasFeeKobo !== breakdown.meloSaasFeeKobo || args.meloConvenienceFeeKobo !== breakdown.meloConvenienceFeeKobo ||
            args.estimatedPaystackFeeKobo !== breakdown.estimatedPaystackFeeKobo || args.isPartialPayment !== breakdown.isPartialPayment) {
          throw new ConvexError("The checkout no longer matches the oldest billing period review");
        }
      } else {
        if (frozen.scopeInvoiceId || frozen.transactionKind || frozen.requestedAmountMinor !== undefined || frozen.meloSaasTargetKobo !== undefined ||
            frozen.multiBucket !== undefined || frozen.periodAllocations !== undefined ||
            (await resolveEffectiveSchoolRouting(ctx, args.schoolId)).routingMode === "mode_b_split") {
          throw new ConvexError("The checkout is missing the reviewed billing period");
        }
        const review = await reviewOldestFirstPayment(ctx, { schoolId: args.schoolId, invoiceId: args.invoiceId, amountMinor });
        if (review.reviewedVersion !== reviewedVersion || review.currency !== args.currency || review.studentId !== frozen.studentId ||
            review.sessionId !== frozen.sessionId || review.termId !== frozen.termId ||
            (args.billingPeriodKey !== `term:${review.termId}` && args.billingPeriodKey !== `session:${review.sessionId}`)) {
          throw new ConvexError("The reviewed fee split changed");
        }
      }
    }
    const attempt = await upsertBillingPaymentAttemptRecord({
      ctx,
      checkoutOrigin: args.checkoutOrigin,
      checkoutPeriod: args.checkoutPeriod,
      schoolId: args.schoolId,
      oldestFirstReview: args.oldestFirstReview,
      invoiceId: args.invoiceId,
      provider: args.provider,
      providerMode: args.providerMode ?? null,
      routingMode: args.routingMode ?? null,
      subaccountCode: args.subaccountCode ?? null,
      schoolAmountKobo: args.schoolAmountKobo ?? null,
      meloSaasFeeKobo: args.meloSaasFeeKobo ?? null,
      meloConvenienceFeeKobo: args.meloConvenienceFeeKobo ?? null,
      estimatedPaystackFeeKobo: args.estimatedPaystackFeeKobo ?? null,
      grossAmountKobo: args.grossAmountKobo ?? null,
      isPartialPayment: args.isPartialPayment ?? null,
      billingPeriodKey: args.billingPeriodKey ?? null,
      reference: args.reference,
      gatewayReference: args.gatewayReference ?? null,
      authorizationUrl: args.authorizationUrl ?? null,
      accessCode: args.accessCode ?? null,
      amount: args.amount,
      currency: args.currency,
      status: args.status,
      reconciliationSource: args.reconciliationSource ?? null,
      checkoutPayload: args.checkoutPayload,
      callbackUrl: args.callbackUrl ?? null,
      paymentId: args.paymentId ?? null,
      gatewayEventId: args.gatewayEventId ?? null,
      lastCheckedAt: args.lastCheckedAt ?? null,
      resolvedAt: args.resolvedAt ?? null,
      resolutionMessage: args.resolutionMessage ?? null,
    });

    return billingPaymentAttemptDocToReturn(attempt);
  },
});

export const recordVerifiedGatewayEventInternal = internalMutation({
  args: gatewayEventInputValidator,
  returns: v.object({
    event: billingGatewayEventValidator,
    invoice: v.union(billingInvoiceValidator, v.null()),
    payment: v.union(billingPaymentValidator, v.null()),
  }),
  handler: async (ctx, args) => {
    const now = args.receivedAt ?? Date.now();
    const providerMode = args.providerMode ?? undefined;
    const existingEvent = await ctx.db
      .query("paymentGatewayEvents")
      .withIndex("by_school_and_event", q => q.eq("schoolId", args.schoolId).eq("eventId", args.eventId))
      .filter(q => q.and(q.eq(q.field("provider"), args.provider), q.eq(q.field("providerMode"), providerMode)))
      .unique();

    const schoolId = args.schoolId;
    const paymentReference = normalizeBillingReference(args.gatewayReference ?? args.reference);
    if (existingEvent?.signatureValid && existingEvent.reference !== paymentReference) {
      throw new ConvexError("Payment event reference does not match the verified event");
    }
    if (existingEvent && existingEvent.verificationStatus === "verified" && existingEvent.paymentId) {
      const existingInvoice = existingEvent.invoiceId ? await ctx.db.get(existingEvent.invoiceId) : null;
      const existingPayment = existingEvent.paymentId ? await ctx.db.get(existingEvent.paymentId) : null;
      return gatewayVerificationResult(ctx, existingEvent, existingInvoice, existingPayment);
    }

    const queued = await unmatchedBySettlement(ctx, schoolId, args.provider, args.providerMode ?? undefined, paymentReference);
    if (args.signatureValid && existingEvent?.signatureValid && queued?.gatewayEventId === existingEvent._id) {
      return { event: gatewayEventDocToReturn(existingEvent), invoice: null, payment: null };
    }
    const invoiceCandidate = args.invoiceId
      ? await ctx.db.get(args.invoiceId)
      : args.invoiceNumber
        ? await ctx.db
            .query("studentInvoices")
            .withIndex("by_school_and_number", (q: any) =>
              q.eq("schoolId", schoolId).eq("invoiceNumber", args.invoiceNumber ?? "")
            )
            .unique()
        : null;

    if (invoiceCandidate && invoiceCandidate.schoolId !== schoolId) {
      throw new ConvexError("Invoice does not belong to the payment event school");
    }

    let payment: Doc<"billingPayments"> | null = null;
    let invoice = invoiceCandidate;
    let queueTransfer = false;
    const currency = (args.currency ?? invoiceCandidate?.currency ?? "NGN").trim().toUpperCase();
    const amountMinor = args.amountMinor ?? (args.amountReceived === undefined ? 0 : nairaToMinor(args.amountReceived));
    let verificationStatus: "verified" | "rejected" | "ignored" = "verified";
    let paymentId: Id<"billingPayments"> | null = null;
    let processingMessage = args.verificationMessage ?? null;

    const successfulEventTypes = new Set(["charge.success", "transaction.success", "payment.success"]);

    const normalizedEventType = args.eventType.trim().toLowerCase();
    const isRefundOrDispute =
      args.financialOutcome === "refunded" ||
      args.financialOutcome === "reversed" ||
      normalizedEventType === "refund.processed" ||
      (normalizedEventType === "charge.dispute.resolve" && args.financialOutcome === "reversed");

    const attempt = await loadBillingPaymentAttemptByReference(ctx, schoolId, paymentReference);
    // The reference is shared across modes, but its checkout quote and routing are not.
    const attemptForEvent = attempt && attempt.provider === args.provider &&
      (attempt.providerMode ?? "test") === (providerMode ?? "test") ? attempt : null;

    const modeBAttemptMatches = Boolean(
      attemptForEvent?.routingMode === "mode_b_split" &&
        attemptForEvent.schoolAmountKobo !== undefined &&
        attemptForEvent.grossAmountKobo !== undefined &&
        attemptForEvent.reference === paymentReference &&
        (!invoiceCandidate || attemptForEvent.invoiceId === invoiceCandidate._id) &&
        Boolean(providerMode) &&
        Boolean(args.currency) &&
        args.currency!.trim().toUpperCase() === attemptForEvent.currency.trim().toUpperCase() &&
        amountMinor === attemptForEvent.grossAmountKobo
    );

    if (!args.signatureValid) {
      verificationStatus = "rejected";
      processingMessage = processingMessage ?? "Webhook signature verification failed";
    } else if (isRefundOrDispute) {
      const refundKind: "refund" | "dispute" =
        normalizedEventType.includes("dispute") || args.financialOutcome === "reversed"
          ? "dispute"
          : "refund";
      if (args.provider !== "paystack" || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        verificationStatus = "ignored";
        processingMessage =
          "Verified refund/dispute event is missing a valid refund amount; manual reconciliation required";
      } else {
        const refundResult = await applyVerifiedRefundOrDisputeToSplitLedger(ctx, {
          schoolId,
          transactionRef: paymentReference,
          providerMode: providerMode ?? "test",
          routingMode: args.verifiedRoutingMode ?? attemptForEvent?.routingMode,
          currency: args.currency === undefined ? undefined : currency,
          allowLegacyModeA: true,
          kind: refundKind,
          refundedAmountKobo: amountMinor,
          evidenceReference: args.eventId,
          now,
        });
        if (refundResult === "legacy_reconciled") {
          await applyPendingSettlementReversalsForRef(ctx, {
            schoolId,
            transactionRef: paymentReference,
            providerMode: providerMode ?? "test",
            now,
          });
        }
        verificationStatus = refundResult === "ignored" ? "ignored" : "verified";
        processingMessage = refundResult === "ignored"
          ? `Verified ${refundKind} does not match the settlement details`
          : refundResult === "pending"
            ? `Verified ${refundKind} recorded pending settlement arrival`
            : `Verified ${refundKind} reconciled against the original payment`;
      }
    } else if (!successfulEventTypes.has(args.eventType)) {
      verificationStatus = "ignored";
      processingMessage = `Event type ${args.eventType} does not represent a completed payment`;
    } else if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      verificationStatus = "ignored";
      processingMessage = "The event did not include a valid received amount";
    } else if (queued?.resolution && queued.amountMinor === amountMinor && queued.currency === currency) {
      const matchedPayment = await ctx.db.get("billingPayments", queued.resolution.paymentId);
      if (matchedPayment && (!invoiceCandidate || matchedPayment.invoiceId === invoiceCandidate._id)) {
        payment = matchedPayment;
        invoice = await ctx.db.get("studentInvoices", matchedPayment.invoiceId);
        paymentId = matchedPayment._id;
        processingMessage = "Verified payment matched to invoice";
      } else {
        verificationStatus = "ignored";
        processingMessage = "Verified payment is already matched to a different invoice";
      }
    } else if (queued || !invoiceCandidate || invoiceCandidate.status === "draft" || currency !== invoiceCandidate.currency ||
        (args.provider === "paystack" && (args.providerMode ?? "test") !== await activeBillingProviderMode(ctx, schoolId))) {
      queueTransfer = !queued;
      processingMessage = "Verified payment requires manual invoice matching";
    } else if (invoiceCandidate.manualOutstandingFee && !attemptForEvent?.oldestFirstReview) {
      queueTransfer = true;
      processingMessage = "Verified payment requires an original reviewed fee checkout";
    } else if (attempt?.oldestFirstReview && (!attemptForEvent || !providerMode || !args.currency || attempt.currency !== currency ||
        attempt.invoiceId !== invoiceCandidate._id || attempt.grossAmountKobo !== amountMinor ||
        attempt.oldestFirstReview.studentId !== invoiceCandidate.studentId || attempt.oldestFirstReview.sessionId !== invoiceCandidate.sessionId ||
        attempt.oldestFirstReview.termId !== invoiceCandidate.termId || attempt.schoolAmountKobo !== attempt.oldestFirstReview.amountMinor)) {
      queueTransfer = true;
      processingMessage = "Verified payment does not match the reviewed fee checkout";
    } else if (attemptForEvent?.routingMode === "mode_b_split" && !modeBAttemptMatches) {
      queueTransfer = !queued;
      processingMessage =
        "Verified Mode B payment amount or metadata did not match checkout quote; manual reconciliation required";
    } else {
      const isModeBSplit = modeBAttemptMatches;
      const invoiceCreditMinor = isModeBSplit
        ? attemptForEvent!.schoolAmountKobo!
        : amountMinor;
      const grossAmountKobo = isModeBSplit
        ? attemptForEvent!.grossAmountKobo!
        : amountMinor;
      const meloSaasFeeKobo = isModeBSplit ? attemptForEvent!.meloSaasFeeKobo ?? 0 : 0;
      const meloConvenienceFeeKobo = isModeBSplit ? attemptForEvent!.meloConvenienceFeeKobo ?? 0 : 0;
      const estimatedPaystackFeeKobo = isModeBSplit ? attemptForEvent!.estimatedPaystackFeeKobo ?? 0 : 0;
      const portalServiceFeeKobo = isModeBSplit
        ? meloSaasFeeKobo + meloConvenienceFeeKobo + estimatedPaystackFeeKobo
        : 0;
      const invoiceWasRevoked = invoiceCandidate.status === "cancelled";
      const gatewayPaymentMessage = invoiceWasRevoked
        ? `Payment received after invoice revocation; recorded as unapplied for manual reconciliation${
            processingMessage ? ` (${processingMessage})` : ""
          }`
        : processingMessage ?? "Webhook payment applied successfully";
      const existing = await ledgerBySettlement(ctx, schoolId, args.provider, paymentReference);
      const legacy = existing ? undefined : await findCompatibleReceipt(ctx, schoolId, args.provider, paymentReference);
      const otherSettlement = args.provider === "paystack" && !existing
        ? await ledgerBySettlement(ctx, schoolId, "manual", paymentReference) : null;
      const receiptId = existing?.paymentId ?? legacy?._id;
      const priorReceipt = receiptId ? await ctx.db.get("billingPayments", receiptId) : null;
      const oldestFirst = attemptForEvent?.oldestFirstReview;
      let reviewCurrent = true;
      if (oldestFirst && attemptForEvent && !existing && !legacy) {
        try {
          const review = await reviewOldestFirstPayment(ctx, oldestFirstAttemptScope(attemptForEvent));
          reviewCurrent = review.reviewedVersion === oldestFirst.reviewedVersion &&
            matchesReviewedPeriodAllocations(review.rows, oldestFirst.periodAllocations);
        } catch (error) {
          if (!(error instanceof ConvexError)) throw error;
          reviewCurrent = false;
        }
      }
      if (!reviewCurrent) {
        queueTransfer = true;
        processingMessage = "Payment verified but not applied because the reviewed fees changed";
      } else if (otherSettlement?.kind === "sponsor_credit" || (oldestFirst && legacy) ||
          (existing && (existing.allocationReviewVersion !== oldestFirst?.reviewedVersion || existing.kind !== "payment" || existing.invoiceId !== invoiceCandidate._id ||
            existing.amountMinor !== invoiceCreditMinor || existing.fundingSource !== "family" || existing.providerMode !== providerMode)) ||
          (legacy && (legacy.invoiceId !== invoiceCandidate._id || (legacy.fundingSource ?? "family") !== "family" ||
            nairaToMinor(legacy.amountReceived) !== invoiceCreditMinor ||
            (legacy.status !== "successful" && legacy.status !== "reconciled") ||
            (args.provider === "paystack" && providerMode && await hasPaystackReceiptInOtherMode(ctx, legacy, paymentReference, providerMode)))) ||
          (priorReceipt?.reconciliationStatus === "unreconciled" && await receiptStatus(ctx, priorReceipt) === "reversed")) {
        queueTransfer = true;
        processingMessage = "Verified payment conflicts with an existing receipt";
      } else {
        const result = await createPaymentAndAllocation(ctx, {
          invoice: invoiceCandidate, provider: args.provider, providerMode, reference: paymentReference,
          amountMinor: invoiceCreditMinor, idempotencyKey: `gateway:${args.provider}:${providerMode ?? "unknown"}:${args.eventId}`,
          paymentMethod: "online", receivedAt: now, payerName: args.payerName,
          payerEmail: args.payerEmail, notes: gatewayPaymentMessage,
          actor: { role: args.provider }, gateway: true,
          oldestFirstAttemptId: oldestFirst ? attemptForEvent?._id : undefined,
          splitPaymentMetadata: isModeBSplit
            ? {
                routingMode: "mode_b_split",
                grossAmountKobo,
                portalServiceFeeKobo,
                meloSaasFeeKobo,
                meloConvenienceFeeKobo,
                ...(args.actualPaystackFeeKobo !== undefined
                  ? { paystackFeeKobo: args.actualPaystackFeeKobo }
                  : {}),
              }
            : {
                routingMode: "mode_a_direct",
                grossAmountKobo,
                portalServiceFeeKobo: 0,
                meloSaasFeeKobo: 0,
                meloConvenienceFeeKobo: 0,
                ...(args.actualPaystackFeeKobo !== undefined
                  ? { paystackFeeKobo: args.actualPaystackFeeKobo }
                  : {}),
              },
        });
        if (!existing && !legacy) {
          await applyVerifiedSplitLedgerEffects(ctx, {
            schoolId,
            studentId: invoiceCandidate.studentId,
            sessionId: invoiceCandidate.sessionId,
            termId: invoiceCandidate.termId,
            transactionRef: paymentReference,
            providerMode: providerMode ?? "test",
            routingMode: isModeBSplit ? "mode_b_split" : "mode_a_direct",
            transactionKind: "school_fee",
            billingPeriodKey: attemptForEvent?.billingPeriodKey,
            reviewedSaasTargetKobo: oldestFirst?.meloSaasTargetKobo,
            periodAllocations: oldestFirst?.periodAllocations,
            grossAmountKobo,
            schoolAmountKobo: invoiceCreditMinor,
            meloSaasFeeKobo,
            meloConvenienceFeeKobo,
            estimatedPaystackFeeKobo,
            actualPaystackFeeKobo: args.actualPaystackFeeKobo ?? null,
            destinationAccount: attemptForEvent?.subaccountCode,
            currency: invoiceCandidate.currency,
            now,
          });
          // Drain any out-of-order verified reversals that arrived before charge.success.
          await applyPendingSettlementReversalsForRef(ctx, {
            schoolId,
            transactionRef: paymentReference,
            providerMode: providerMode ?? "test",
            now,
          });
        }
        payment = result.payment;
        invoice = (await ctx.db.get("studentInvoices", invoiceCandidate._id)) ?? result.invoice;
        paymentId = result.payment._id;
        processingMessage = gatewayPaymentMessage;
      }
    }

    const eventRecord = {
      schoolId,
      provider: args.provider,
      providerMode: args.providerMode ?? undefined,
      eventId: args.eventId,
      eventType: args.eventType,
      reference: paymentReference,
      invoiceNumber: args.invoiceNumber ? normalizeBillingText(args.invoiceNumber) : undefined,
      invoiceId: invoice?._id ?? undefined,
      paymentId: paymentId ?? undefined,
      signatureValid: args.signatureValid,
      verificationStatus,
      rawBody: args.rawBody,
      payload: args.payload,
      processedAt: payment ? now : undefined,
      ...(processingMessage ? { verificationMessage: processingMessage } : {}),
      receivedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const eventId = existingEvent ? existingEvent._id : await ctx.db.insert("paymentGatewayEvents", eventRecord);
    if (existingEvent) await ctx.db.patch("paymentGatewayEvents", existingEvent._id, { ...eventRecord, createdAt: existingEvent.createdAt });
    if (queueTransfer) {
      const attemptInvoice =
        attemptForEvent?.invoiceId
          ? await ctx.db.get("studentInvoices", attemptForEvent.invoiceId)
          : null;
      const isModeBMismatch =
        attemptForEvent?.routingMode === "mode_b_split" && !modeBAttemptMatches;
      await ctx.db.insert("unmatchedBillingTransfers", {
        schoolId,
        provider: args.provider,
        providerMode: args.providerMode ?? undefined,
        externalSettlementRef: paymentReference,
        amountMinor,
        currency,
        gatewayEventId: eventId,
        receivedAt: now,
        ...(!modeBAttemptMatches && args.provider === "paystack" && args.actualPaystackFeeKobo !== undefined
          ? { actualPaystackFeeKobo: args.actualPaystackFeeKobo }
          : {}),
        ...(isModeBMismatch
          ? { modeBMismatchReason: "MODE_B_QUOTE_MISMATCH" }
          : {}),
        ...(modeBAttemptMatches && attemptForEvent
          ? {
              splitBreakdown: {
                routingMode: "mode_b_split" as const,
                schoolAmountKobo: attemptForEvent.schoolAmountKobo!,
                meloSaasFeeKobo: attemptForEvent.meloSaasFeeKobo ?? 0,
                meloConvenienceFeeKobo: attemptForEvent.meloConvenienceFeeKobo ?? 0,
                estimatedPaystackFeeKobo: attemptForEvent.estimatedPaystackFeeKobo ?? 0,
                ...(args.actualPaystackFeeKobo !== undefined
                  ? { actualPaystackFeeKobo: args.actualPaystackFeeKobo }
                  : {}),
                grossAmountKobo: attemptForEvent.grossAmountKobo!,
                ...(attemptForEvent.billingPeriodKey
                  ? { billingPeriodKey: attemptForEvent.billingPeriodKey }
                  : {}),
                ...(attemptForEvent.subaccountCode
                  ? { destinationAccount: attemptForEvent.subaccountCode }
                  : {}),
                invoiceId: attemptForEvent.invoiceId,
                ...(attemptInvoice
                  ? {
                      studentId: attemptInvoice.studentId,
                      sessionId: attemptInvoice.sessionId,
                      termId: attemptInvoice.termId,
                    }
                  : {}),
                ...(attemptForEvent.oldestFirstReview?.periodAllocations
                  ? { periodAllocations: attemptForEvent.oldestFirstReview.periodAllocations }
                  : {}),
              },
            }
          : {}),
      });
    }

    const event = await ctx.db.get(eventId);
    if (!event) {
      throw new ConvexError("Gateway event not found after persistence");
    }

    if (payment && invoice && (attemptForEvent ? attemptForEvent.invoiceId === payment.invoiceId : !attempt && invoiceCandidate !== null)) {
      await upsertBillingPaymentAttemptRecord({
        ctx,
        schoolId,
        invoiceId: invoice._id,
        provider: args.provider,
        providerMode: args.providerMode ?? attemptForEvent?.providerMode ?? null,
        reference: paymentReference,
        gatewayReference: args.gatewayReference ?? args.reference ?? paymentReference,
        amount: attemptForEvent?.amount ?? minorToNaira(amountMinor),
        currency: invoice.currency,
        authorizationUrl: attemptForEvent?.authorizationUrl ?? null,
        accessCode: attemptForEvent?.accessCode ?? null,
        checkoutPayload: attemptForEvent?.checkoutPayload ?? args.payload,
        callbackUrl: attemptForEvent?.callbackUrl ?? null,
        status: args.attemptReconciliationSource === "webhook" ? "webhook_reconciled" : "verified",
        reconciliationSource: args.attemptReconciliationSource ?? "return_page",
        paymentId,
        gatewayEventId: eventId,
        lastCheckedAt: now,
        resolvedAt: now,
        resolutionMessage: processingMessage,
      });
    } else if (attemptForEvent && !queued?.resolution) {
      const nextAttemptStatus =
        attemptForEvent.status === "manual_attention_needed" || (attemptForEvent.oldestFirstReview && queueTransfer)
          ? "manual_attention_needed"
          : verificationStatus === "rejected"
            ? "manual_attention_needed"
            : "awaiting_payer_return";
      await upsertBillingPaymentAttemptRecord({
        ctx,
        schoolId,
        invoiceId: attemptForEvent.invoiceId,
        provider: attemptForEvent.provider,
        providerMode: attemptForEvent.providerMode ?? null,
        reference: paymentReference,
        gatewayReference: args.gatewayReference ?? args.reference ?? attemptForEvent.gatewayReference ?? null,
        authorizationUrl: attemptForEvent.authorizationUrl ?? null,
        accessCode: attemptForEvent.accessCode ?? null,
        amount: attemptForEvent.amount,
        currency: attemptForEvent.currency,
        checkoutPayload: attemptForEvent.checkoutPayload,
        callbackUrl: attemptForEvent.callbackUrl ?? null,
        status: nextAttemptStatus,
        reconciliationSource: nextAttemptStatus === "awaiting_payer_return" ? attemptForEvent.reconciliationSource ?? null : null,
        paymentId: attemptForEvent.paymentId ?? null,
        gatewayEventId: eventId,
        lastCheckedAt: now,
        resolutionMessage:
          args.verificationMessage ??
          (nextAttemptStatus === "manual_attention_needed"
            ? "Manual attention needed"
            : "Awaiting payer return or gateway confirmation"),
      });
    }

    return gatewayVerificationResult(ctx, event, invoice, payment);
  },
});

async function gatewayVerificationResult(ctx: QueryCtx, event: Doc<"paymentGatewayEvents">,
  invoice: Doc<"studentInvoices"> | null, payment: Doc<"billingPayments"> | null) {
  const reversed = payment && await receiptStatus(ctx, payment) === "reversed";
  const result = gatewayEventDocToReturn(event);
  return {
    event: reversed ? { ...result, verificationStatus: "ignored" as const, verificationMessage: "This payment was reversed" } : result,
    invoice: invoice ? invoiceDocToReturn(invoice) : null,
    payment: payment && !reversed ? paymentDocToReturn(payment) : null,
  };
}

export const verifyOnlinePaymentByReference = action({
  args: {
    reference: v.string(),
  },
  returns: v.object({
    event: billingGatewayEventValidator,
    invoice: v.union(billingInvoiceValidator, v.null()),
    payment: v.union(billingPaymentValidator, v.null()),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    event: any;
    invoice: any;
    payment: any;
  }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.payments.record_manual",
    });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }
    assertAdmin({ isSchoolAdmin: viewer.isSchoolAdmin === true });

    return await verifyPaystackReferenceAndReconcile(ctx, args.reference, {
      expectedSchoolId: viewer.schoolId ?? null,
      attemptReconciliationSource: "admin_poll",
    });
  },
});

export const verifyPortalOnlinePaymentByReference = action({
  args: {
    reference: v.string(),
  },
  returns: portalPaymentVerificationResultValidator,
  handler: async (
    ctx,
    args
  ): Promise<{
    reference: string;
    verificationStatus: "verified" | "rejected" | "ignored";
    invoiceNumber: string | null;
    paymentRecorded: boolean;
    message: string;
  }> => {
    const referenceContext: any = await ctx.runQuery(
      (internal as any).functions.billingProviders.resolveSchoolPaystackReferenceContextInternal,
      {
        reference: args.reference,
      }
    );

    if (!referenceContext) {
      throw new ConvexError("Invoice not found");
    }

    await ctx.runQuery(api.functions.portal.resolvePortalInvoicePaymentContext, {
      invoiceId: referenceContext.invoiceId,
    });

    const result = await verifyPaystackReferenceAndReconcile(ctx, args.reference, {
      expectedSchoolId: referenceContext.schoolId,
      expectedInvoiceId: referenceContext.invoiceId,
      attemptReconciliationSource: "return_page",
      prefetchedReferenceContext: referenceContext,
    });

    if ((result.invoice && result.invoice._id !== referenceContext.invoiceId) ||
        (result.payment && result.payment.invoiceId !== referenceContext.invoiceId)) {
      return {
        reference: args.reference,
        verificationStatus: "ignored",
        invoiceNumber: referenceContext.invoiceNumber,
        paymentRecorded: false,
        message: "This payment was not applied to your invoice",
      };
    }
    return {
      reference: result.event.reference,
      verificationStatus: result.event.verificationStatus,
      invoiceNumber: referenceContext.invoiceNumber,
      paymentRecorded: result.payment !== null,
      message:
        result.event.verificationMessage ??
        (result.payment !== null
          ? "Payment verified successfully"
          : "Payment verification completed"),
    };
  },
});

export const reconcilePendingOnlinePayments = action({
  args: {
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    scannedCount: v.number(),
    checkedCount: v.number(),
    resolvedCount: v.number(),
    pendingCount: v.number(),
    manualAttentionCount: v.number(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    scannedCount: number;
    checkedCount: number;
    resolvedCount: number;
    pendingCount: number;
    manualAttentionCount: number;
  }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.payments.record_manual",
    });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }
    assertAdmin({ isSchoolAdmin: viewer.isSchoolAdmin === true });

    const pendingAttempts: any[] = await ctx.runQuery(
      (internal as any).functions.billing.listBillingPaymentAttemptsForReconciliationInternal,
      {
        schoolId: viewer.schoolId,
        limit: 50,
      }
    );
    const now = Date.now();
    const staleThreshold = args.force ? 0 : 2 * 60 * 1000;
    const candidates = pendingAttempts.filter((row: any) => {
      const isPendingState =
        row.attempt.status === "link_generated" ||
        row.attempt.status === "awaiting_payer_return" ||
        row.attempt.status === "manual_attention_needed";
      if (!isPendingState) {
        return false;
      }

      if (args.force) {
        return true;
      }

      return !row.attempt.lastCheckedAt || now - row.attempt.lastCheckedAt >= staleThreshold;
    });

    // Pre-fetch school Paystack secret context once per unique mode needed for non-Mode-B candidates.
    const neededDirectModes = [
      ...new Set(
        candidates
          .filter((row: any) => row.attempt.routingMode !== "mode_b_split")
          .map((row: any) => (row.attempt.providerMode ?? "test") as "test" | "live"),
      ),
    ];
    const prefetchedSecretKeys: Partial<Record<"test" | "live", string | null>> = {};
    if (neededDirectModes.length > 0) {
      const secretContexts = await Promise.all(
        neededDirectModes.map((mode) =>
          ctx.runQuery(
            (internal as any).functions.billingProviders.resolveSchoolPaystackGatewaySecretContextInternal,
            {
              schoolId: viewer.schoolId,
              mode,
              purpose: "payment_verification",
            },
          ),
        ),
      );
      neededDirectModes.forEach((mode, index) => {
        prefetchedSecretKeys[mode] = secretContexts[index]?.activeSecretKey ?? null;
      });
    }

    let checkedCount = 0;
    let resolvedCount = 0;
    let pendingCount = 0;
    let manualAttentionCount = 0;

    const RECONCILE_CONCURRENCY = 5;
    for (let i = 0; i < candidates.length; i += RECONCILE_CONCURRENCY) {
      const chunk = candidates.slice(i, i + RECONCILE_CONCURRENCY);
      const httpResults = await Promise.allSettled(
        chunk.map((row: any) =>
          verifyPaystackReferenceHttp(ctx, row.attempt.reference, {
            expectedSchoolId: viewer.schoolId ?? null,
            attemptReconciliationSource: "admin_poll",
            prefetchedReferenceContext: row.invoiceNumber
              ? {
                  schoolId: row.attempt.schoolId,
                  invoiceId: row.attempt.invoiceId,
                  invoiceNumber: row.invoiceNumber,
                  mode: (row.attempt.providerMode ?? "test") as "test" | "live",
                  routingMode: row.attempt.routingMode ?? "mode_a_direct",
                }
              : null,
            prefetchedSecretKeys,
          }),
        ),
      );

      for (let idx = 0; idx < chunk.length; idx += 1) {
        const row = chunk[idx];
        const settled = httpResults[idx];
        checkedCount += 1;

        try {
          if (settled.status === "rejected") {
            throw settled.reason;
          }
          const result = await ctx.runMutation(
            (internal as any).functions.billing.recordVerifiedGatewayEventInternal,
            settled.value,
          );

          if (result.payment) {
            resolvedCount += 1;
          } else if (row.attempt.status === "manual_attention_needed") {
            manualAttentionCount += 1;
          } else {
            pendingCount += 1;
          }
        } catch (error) {
          manualAttentionCount += 1;
          const errorMessage = error instanceof Error ? error.message : "Unable to confirm this payment right now.";
          await ctx.runMutation((internal as any).functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
            schoolId: row.attempt.schoolId,
            invoiceId: row.attempt.invoiceId,
            provider: row.attempt.provider,
            providerMode: row.attempt.providerMode ?? null,
            reference: row.attempt.reference,
            gatewayReference: row.attempt.gatewayReference ?? row.attempt.reference,
            authorizationUrl: row.attempt.authorizationUrl ?? null,
            accessCode: row.attempt.accessCode ?? null,
            amount: row.attempt.amount,
            currency: row.attempt.currency,
            status: "manual_attention_needed",
            reconciliationSource: null,
            checkoutPayload: row.attempt.checkoutPayload,
            callbackUrl: row.attempt.callbackUrl ?? null,
            paymentId: row.attempt.paymentId ?? null,
            gatewayEventId: row.attempt.gatewayEventId ?? null,
            lastCheckedAt: now,
            resolvedAt: row.attempt.resolvedAt ?? null,
            resolutionMessage: errorMessage,
          });
        }
      }
    }

    return {
      scannedCount: candidates.length,
      checkedCount,
      resolvedCount,
      pendingCount,
      manualAttentionCount,
    };
  },
});

export const reserveInvoicePaymentLinkInternal = internalMutation({
  args: { ...paymentLinkContextArgs, quote: v.string(), reference: v.string(), callbackUrl: v.optional(v.string()),
    checkoutOrigin: v.optional(v.literal("family_portal")) },
  handler: async (ctx, args) => {
    const context = await resolveInvoicePaymentLink(ctx, args);
    if (!context || context.quote !== args.quote) throw new ConvexError("QUOTE_CHANGED: Review the updated payment breakdown and confirm again.");
    const { pricing } = context;
    await upsertBillingPaymentAttemptRecord({ ctx, schoolId: args.schoolId, invoiceId: args.invoiceId,
      provider: "paystack", providerMode: context.mode, reference: args.reference, gatewayReference: args.reference,
      amount: pricing.breakdown.grossAmountKobo / 100, currency: context.currency, callbackUrl: args.callbackUrl,
      checkoutPayload: {}, checkoutOrigin: args.checkoutOrigin,
      checkoutPeriod: { sessionId: context.sessionId, termId: context.termId, cadence: pricing.billingCadence },
      ...invoicePaymentSplitSnapshot(pricing) });
  },
});

export const releaseRejectedInvoiceLinkInternal = internalMutation({
  args: { schoolId: v.id("schools"), reference: v.string(), oldestFirst: v.optional(v.boolean()) },
  handler: async (ctx, { schoolId, reference, oldestFirst }) => {
    const attempt = await loadBillingPaymentAttemptByReference(ctx, schoolId, reference);
    if (attempt?.status === "link_generated" && !attempt.authorizationUrl && !attempt.paymentId && !attempt.gatewayEventId &&
        Boolean(attempt.oldestFirstReview) === Boolean(oldestFirst)) await ctx.db.delete(attempt._id);
  },
});

function invoicePaymentSplitSnapshot(pricing: InvoicePaymentLinkContext["pricing"]) {
  const { breakdown } = pricing;
  return {
    routingMode: pricing.routingMode, subaccountCode: pricing.subaccountCode,
    schoolAmountKobo: breakdown.schoolAmountKobo, meloSaasFeeKobo: breakdown.meloSaasFeeKobo,
    meloConvenienceFeeKobo: breakdown.meloConvenienceFeeKobo, estimatedPaystackFeeKobo: breakdown.estimatedPaystackFeeKobo,
    grossAmountKobo: breakdown.grossAmountKobo, isPartialPayment: breakdown.isPartialPayment, billingPeriodKey: pricing.billingPeriodKey,
  };
}

async function createOnlinePaymentLinkForInvoiceContext(args: {
  ctx: ActionCtx;
  paymentContext: InvoicePaymentLinkContext;
  invoiceId: Id<"studentInvoices">;
  email: string;
  description: string;
  callbackUrl?: string;
  reservedReference?: string;
  checkoutOrigin?: "family_portal";
}) {
  const { mode, invoiceNumber, pricing: splitContext } = args.paymentContext;
  const { breakdown, routingMode } = splitContext;
  if (breakdown.isPartialPayment && !splitContext.allowPartialPayments) {
    throw new ConvexError("Partial payments are not enabled for this school");
  }

  let secretKey: string;
  let subaccountCode: string | undefined;

  if (routingMode === "mode_b_split") {
    if (!splitContext.subaccountCode) {
      throw new ConvexError(
        `School payout bank account must be linked to Paystack (${mode} mode) before accepting online payments`
      );
    }
    const masterKey = getMeloMasterPaystackSecretKey(mode);
    if (!masterKey) {
      throw new ConvexError(`Melo master Paystack (${mode}) credentials are not configured`);
    }
    secretKey = masterKey;
    subaccountCode = splitContext.subaccountCode;
  } else {
    const gatewayContext = await args.ctx.runQuery(
      internal.functions.billingProviders.resolveSchoolPaystackGatewaySecretContextInternal,
      {
        schoolId: args.paymentContext.schoolId,
        mode,
        purpose: "payment_initialization",
      }
    );

    if (!gatewayContext || !gatewayContext.activeSecretKey || !gatewayContext.readyForPayments) {
      throw new ConvexError(`Paystack ${mode} credentials are not ready for this school`);
    }
    secretKey = gatewayContext.activeSecretKey;
  }

  const gateway = createBillingGatewayAdapter({
    provider: "paystack",
    secretKey,
    mode,
  });
  const reference = args.reservedReference ?? `INV-PAY-${crypto.randomUUID()}`;
  const description = normalizeBillingText(args.description) ?? `Pay ${invoiceNumber}`;
  if (!args.reservedReference) {
    // Reserve before contacting Paystack so batch cancellation and checkout cannot race.
    await args.ctx.runMutation(internal.functions.billing.reserveInvoicePaymentLinkInternal, {
      schoolId: args.paymentContext.schoolId, invoiceId: args.invoiceId, requestedAmount: splitContext.requestedAmountKobo / 100,
      quote: args.paymentContext.quote, reference, callbackUrl: args.callbackUrl, checkoutOrigin: args.checkoutOrigin,
    });
  }
  try {
    const paymentLink = await gateway.createPaymentLink({
      amount: breakdown.grossAmountKobo / 100,
      grossAmountKobo: breakdown.grossAmountKobo,
      email: args.email.trim().toLowerCase(),
      schoolId: String(args.paymentContext.schoolId),
      schoolSlug: args.paymentContext.schoolSlug,
      invoiceId: String(args.invoiceId),
      invoiceNumber,
      description,
      reference,
      callbackUrl: args.callbackUrl,
      providerMode: mode,
      ...(routingMode === "mode_b_split" && subaccountCode
        ? {
            subaccount: subaccountCode,
            bearer: "account" as const,
            transactionChargeKobo: breakdown.transactionChargeKobo,
          }
        : {}),
      extraMetadata: {
        routingMode,
        schoolAmountKobo: breakdown.schoolAmountKobo,
        meloSaasFeeKobo: breakdown.meloSaasFeeKobo,
        meloConvenienceFeeKobo: breakdown.meloConvenienceFeeKobo,
        estimatedPaystackFeeKobo: breakdown.estimatedPaystackFeeKobo,
        isPartialPayment: breakdown.isPartialPayment,
        billingPeriodKey: splitContext.billingPeriodKey,
      },
    });
    if (paymentLink.reference !== reference || !paymentLink.authorizationUrl) throw new Error("Checkout reference did not match");
    return { paymentLink, splitSnapshot: invoicePaymentSplitSnapshot(splitContext) };
  } catch (error) {
    if (args.reservedReference) throw error;
    if (isDefinitiveBillingGatewayRejection(error)) {
      await args.ctx.runMutation(internal.functions.billing.releaseRejectedInvoiceLinkInternal, {
        schoolId: args.paymentContext.schoolId, reference,
      });
      throw error;
    }
    throw new ConvexError({ code: "CHECK_ORIGINAL_PAYMENT", reference,
      message: `Checkout was not confirmed. Check payment reference ${reference} before trying again.` });
  }
}

export const initializeOnlinePayment = action({
  args: {
    schoolId: v.id("schools"),
    invoiceId: v.id("studentInvoices"),
    amount: v.number(),
    email: v.string(),
    description: v.string(),
    callbackUrl: v.optional(v.string()),
  },
  returns: v.object({
    provider: billingPaymentProviderValidator,
    reference: v.string(),
    authorizationUrl: v.union(v.string(), v.null()),
    accessCode: v.union(v.string(), v.null()),
    checkoutPayload: v.any(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    provider: "paystack";
    reference: string;
    authorizationUrl: string | null;
    accessCode: string | null;
    checkoutPayload: Record<string, unknown>;
  }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, { schoolId: args.schoolId, capability: "finance.invoices.issue" });
    if (!viewer) {
      throw new ConvexError("Unauthorized");
    }

    if (!viewer.schoolId || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("Cross-school access denied");
    }

    const paymentContext = await ctx.runQuery(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, {
      schoolId: args.schoolId,
      invoiceId: args.invoiceId,
      requestedAmount: args.amount,
    });
    if (!paymentContext) throw new ConvexError("Invoice not found");

    const { paymentLink, splitSnapshot } = await createOnlinePaymentLinkForInvoiceContext({
      ctx,
      paymentContext,
      invoiceId: args.invoiceId,
      email: args.email,
      description: args.description || `Pay ${paymentContext.invoiceNumber} via front desk`,
      callbackUrl: args.callbackUrl,
    });

    await ctx.runMutation((internal as any).functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
      schoolId: paymentContext.schoolId,
      invoiceId: args.invoiceId,
      provider: paymentLink.provider,
      providerMode: paymentContext.mode,
      ...splitSnapshot,
      reference: paymentLink.reference,
      gatewayReference: paymentLink.reference,
      authorizationUrl: paymentLink.authorizationUrl,
      accessCode: paymentLink.accessCode,
      amount: splitSnapshot.grossAmountKobo / 100,
      currency: paymentContext.currency,
      status: "link_generated",
      reconciliationSource: null,
      checkoutPayload: paymentLink.checkoutPayload,
      callbackUrl: args.callbackUrl ?? null,
      resolutionMessage: "Payment link generated",
    });

    return paymentLink;
  },
});

export const initializePortalOnlinePayment = action({
  args: {
    invoiceId: v.id("studentInvoices"),
    oldestFirst: v.optional(v.object({ amountMinor: v.number(), confirmation: v.string() })),
    requestedAmount: v.optional(v.number()),
    quote: v.optional(v.string()),
    callbackUrl: v.optional(v.string()),
  },
  returns: v.object({
    provider: billingPaymentProviderValidator,
    reference: v.string(),
    authorizationUrl: v.union(v.string(), v.null()),
    accessCode: v.union(v.string(), v.null()),
    checkoutPayload: v.any(),
  }),
  handler: async (
    ctx,
    args
  ): Promise<{
    provider: "paystack";
    reference: string;
    authorizationUrl: string | null;
    accessCode: string | null;
    checkoutPayload: Record<string, unknown>;
  }> => {
    const portalPaymentContext = await ctx.runQuery(api.functions.portal.resolvePortalInvoicePaymentContext, {
      invoiceId: args.invoiceId,
    });
    if (args.oldestFirst) {
      if (!oldestFirstPaymentsEnabled() || args.requestedAmount !== undefined || args.quote !== undefined) {
        throw new ConvexError("Oldest-first checkout is not available");
      }
      const reference = `OF-PAY-${crypto.randomUUID()}`;
      const reservation = await ctx.runMutation(internal.functions.billing.reserveOldestFirstPaymentInternal, {
        invoiceId: args.invoiceId, ...args.oldestFirst, reference, callbackUrl: args.callbackUrl,
      });
      if ("existing" in reservation) return reservation.existing;
      const reserved = reservation.prepared;
      try {
        const { paymentLink } = await createOnlinePaymentLinkForInvoiceContext({ ctx, paymentContext: reserved,
          invoiceId: reserved.invoiceId, email: portalPaymentContext.payerEmail, description: `Portal payment for ${reserved.invoiceNumber}`,
          callbackUrl: args.callbackUrl, reservedReference: reference });
        if (paymentLink.reference !== reference || !paymentLink.authorizationUrl) throw new Error("Checkout reference did not match");
        await ctx.runMutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
          schoolId: reserved.schoolId, invoiceId: reserved.invoiceId, provider: "paystack", providerMode: reserved.mode,
          reference, gatewayReference: reference, authorizationUrl: paymentLink.authorizationUrl, accessCode: paymentLink.accessCode,
          checkoutPayload: paymentLink.checkoutPayload,
        });
        return paymentLink;
      } catch (error) {
        if (isDefinitiveBillingGatewayRejection(error)) {
          await ctx.runMutation(internal.functions.billing.releaseRejectedInvoiceLinkInternal, {
            schoolId: reserved.schoolId, reference, oldestFirst: true,
          });
          throw new ConvexError("Paystack rejected this checkout. Try again.");
        }
        // A missing reply does not prove that the provider rejected this reference.
        throw new ConvexError({ code: "CHECK_ORIGINAL_PAYMENT", reference,
          message: "Couldn’t open checkout. Check the original payment before trying again." });
      }
    }
    const paymentContext = await ctx.runQuery(internal.functions.billing.resolveBillingInvoiceForPaymentLinkInternal, {
      schoolId: portalPaymentContext.schoolId,
      invoiceId: args.invoiceId,
      requestedAmount: args.requestedAmount,
    });
    if (!paymentContext) throw new ConvexError("Invoice not found");
    if (portalPaymentContext.oldestFirstRequired && paymentContext.pricing.routingMode === "mode_b_split") {
      throw new ConvexError("Review the oldest unpaid bills before starting checkout");
    }
    const quoteRequired = paymentContext.pricing.routingMode !== "mode_a_direct" || args.requestedAmount !== undefined;
    if ((quoteRequired || args.quote !== undefined) && args.quote !== paymentContext.quote) {
      throw new ConvexError("QUOTE_CHANGED: Review the updated payment breakdown and confirm again.");
    }

    const { paymentLink, splitSnapshot } = await createOnlinePaymentLinkForInvoiceContext({
      ctx,
      paymentContext,
      invoiceId: args.invoiceId,
      email: portalPaymentContext.payerEmail,
      checkoutOrigin: "family_portal",
      description: `Portal payment for ${paymentContext.invoiceNumber}`,
      callbackUrl: args.callbackUrl,
    });

    await ctx.runMutation(internal.functions.billing.recordBillingPaymentAttemptGeneratedInternal, {
      checkoutOrigin: "family_portal",
      checkoutPeriod: { sessionId: paymentContext.sessionId, termId: paymentContext.termId, cadence: paymentContext.pricing.billingCadence },
      schoolId: paymentContext.schoolId,
      invoiceId: args.invoiceId,
      provider: paymentLink.provider,
      providerMode: paymentContext.mode,
      ...splitSnapshot,
      reference: paymentLink.reference,
      gatewayReference: paymentLink.reference,
      authorizationUrl: paymentLink.authorizationUrl,
      accessCode: paymentLink.accessCode,
      amount: splitSnapshot.grossAmountKobo / 100,
      currency: paymentContext.currency,
      status: "link_generated",
      reconciliationSource: null,
      checkoutPayload: paymentLink.checkoutPayload,
      callbackUrl: args.callbackUrl ?? null,
      resolutionMessage: "Payment link generated",
    });

    return paymentLink;
  },
});

export const toggleInvoiceOptionalLineItem = mutation({
  args: { ...optionalInvoiceSelectionArgs, schoolId: v.optional(v.id("schools")) },
  returns: billingInvoiceValidator,
  handler: async (ctx, args) => {
    const schoolId = args.schoolId ?? (await getAuthenticatedSchoolMembership(ctx)).schoolId;
    const actor = await requireCapability(ctx, schoolId, "finance.invoices.issue");
    if (!actor.userId || actor.isPlatformAdmin) throw new ConvexError("School finance access required");
    const invoice = await financeInvoice(ctx, schoolId, args.invoiceId);
    await updateOptionalInvoiceSelection(ctx, invoice, args, { ...actor, role: "school_finance" });

    const refreshed = await ctx.db.get("studentInvoices", invoice._id);
    if (!refreshed) throw new ConvexError("Invoice not found after update");
    return invoiceDocToReturn(refreshed);
  },
});

