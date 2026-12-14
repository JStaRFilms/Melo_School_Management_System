import { ConvexError, v } from "convex/values";
import { fundingSource, receiptAllocationSplit } from "../schema/v2Finance";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { paymentInstructionsValidator } from "./foundation/bankInstructions";
import { buildBillingPeriodKey } from "./foundation/splitPricing";

export const billingLineItemCategoryValidator = v.union(
  v.literal("tuition"),
  v.literal("boarding"),
  v.literal("transport"),
  v.literal("exam"),
  v.literal("activity"),
  v.literal("other")
);

export const billingInstallmentPolicyValidator = v.object({
  enabled: v.boolean(),
  installmentCount: v.number(),
  intervalDays: v.number(),
  firstDueDays: v.number(),
});

export const billingLineItemValidator = v.object({
  id: v.string(),
  label: v.string(),
  amount: v.number(),
  category: billingLineItemCategoryValidator,
  order: v.number(),
  isOptional: v.optional(v.boolean()),
  isSelected: v.optional(v.boolean()),
});

export const billingInstallmentScheduleValidator = v.object({
  id: v.string(),
  label: v.string(),
  dueAt: v.number(),
  amount: v.number(),
  isPaid: v.boolean(),
});

export const billingFeePlanBillingModeValidator = v.union(
  v.literal("class_default"),
  v.literal("manual_extra")
);

export const billingFeePlanValidator = v.object({
  allowPartialPayments: v.optional(v.boolean()),
  firstPaymentMinMinor: v.optional(v.number()),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
  _id: v.id("feePlans"),
  schoolId: v.id("schools"),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  currency: v.string(),
  billingMode: billingFeePlanBillingModeValidator,
  targetClassIds: v.array(v.id("classes")),
  lineItems: v.array(billingLineItemValidator),
  installmentPolicy: billingInstallmentPolicyValidator,
  isActive: v.boolean(),
  usage: v.optional(v.object({
    applicationCount: v.number(),
    invoiceCount: v.number(),
    revocableInvoiceCount: v.number(),
    blockedPaidInvoiceCount: v.number(),
    cancelledInvoiceCount: v.number(),
    canDelete: v.boolean(),
  })),
  createdAt: v.number(),
  updatedAt: v.number(),
  createdBy: v.id("users"),
  updatedBy: v.id("users"),
});

export const billingFeePlanApplicationValidator = v.object({
  _id: v.id("feePlanApplications"),
  schoolId: v.id("schools"),
  feePlanId: v.id("feePlans"),
  classId: v.id("classes"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  studentCount: v.number(),
  createdInvoiceCount: v.number(),
  skippedInvoiceCount: v.number(),
  notes: v.union(v.string(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
  createdBy: v.id("users"),
});

export const billingInvoiceStatusValidator = v.union(
  v.literal("draft"),
  v.literal("issued"),
  v.literal("partially_paid"),
  v.literal("paid"),
  v.literal("overdue"),
  v.literal("waived"),
  v.literal("cancelled")
);

export const billingInvoiceValidator = v.object({
  allowPartialPayments: v.optional(v.boolean()),
  firstPaymentMinMinor: v.optional(v.number()),
  paymentInstructions: v.union(paymentInstructionsValidator, v.null()),
  _id: v.id("studentInvoices"),
  schoolId: v.id("schools"),
  feePlanId: v.optional(v.id("feePlans")),
  origin: v.optional(v.union(v.literal("fee_plan"), v.literal("adhoc"))),
  feePlanApplicationId: v.union(v.id("feePlanApplications"), v.null()),
  requiresOldestFirstPayment: v.optional(v.boolean()),
  studentId: v.id("students"),
  classId: v.id("classes"),
  sessionId: v.id("academicSessions"),
  termId: v.id("academicTerms"),
  invoiceNumber: v.string(),
  feePlanNameSnapshot: v.string(),
  currency: v.string(),
  lineItems: v.array(billingLineItemValidator),
  installmentSchedule: v.array(billingInstallmentScheduleValidator),
  subtotal: v.number(),
  waiverAmount: v.number(),
  discountAmount: v.number(),
  totalAmount: v.number(),
  amountPaid: v.number(),
  balanceDue: v.number(),
  status: billingInvoiceStatusValidator,
  dueDate: v.number(),
  issuedAt: v.number(),
  issuedBy: v.id("users"),
  notes: v.union(v.string(), v.null()),
  lastPaymentId: v.union(v.id("billingPayments"), v.null()),
  lastPaymentAt: v.union(v.number(), v.null()),
  revokedAt: v.union(v.number(), v.null()),
  revokedBy: v.union(v.id("users"), v.null()),
  revocationReason: v.union(v.string(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const billingPaymentMethodValidator = v.union(
  v.literal("cash"),
  v.literal("bank_transfer"),
  v.literal("cheque"),
  v.literal("mobile_money"),
  v.literal("card"),
  v.literal("online")
);

export const billingPaymentProviderValidator = v.union(
  v.literal("paystack"),
  v.literal("flutterwave"),
  v.literal("stripe"),
  v.literal("manual")
);

export const billingPaymentProviderModeValidator = v.union(
  v.literal("test"),
  v.literal("live")
);

export const billingPaymentProviderStatusValidator = v.union(
  v.literal("not_configured"),
  v.literal("invalid"),
  v.literal("ready"),
  v.literal("disabled"),
  v.literal("rotation_pending")
);

export const billingPaymentStatusValidator = v.union(
  v.literal("pending"),
  v.literal("successful"),
  v.literal("failed"),
  v.literal("reconciled"),
  v.literal("reversed")
);

export const billingPaymentApplicationStatusValidator = v.union(
  v.literal("applied"),
  v.literal("partial"),
  v.literal("unapplied")
);

export const billingReconciliationStatusValidator = v.union(
  v.literal("unreconciled"),
  v.literal("reconciled"),
  v.literal("flagged")
);

export const billingPaymentValidator = v.object({
  _id: v.id("billingPayments"),
  allocationSplit: v.optional(receiptAllocationSplit),
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  fundingSource: v.optional(fundingSource),
  reference: v.string(),
  gatewayReference: v.union(v.string(), v.null()),
  provider: v.union(billingPaymentProviderValidator, v.null()),
  providerMode: v.union(billingPaymentProviderModeValidator, v.null()),
  paymentMethod: billingPaymentMethodValidator,
  amountReceived: v.number(),  amountApplied: v.number(),
  unappliedAmount: v.number(),
  routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"), v.null())),
  grossAmountKobo: v.optional(v.union(v.number(), v.null())),
  portalServiceFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloSaasFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloConvenienceFeeKobo: v.optional(v.union(v.number(), v.null())),
  paystackFeeKobo: v.optional(v.union(v.number(), v.null())),
  applicationStatus: billingPaymentApplicationStatusValidator,
  status: billingPaymentStatusValidator,
  payerName: v.union(v.string(), v.null()),
  payerEmail: v.union(v.string(), v.null()),
  receivedAt: v.number(),
  recordedBy: v.union(v.id("users"), v.null()),
  reconciliationStatus: billingReconciliationStatusValidator,
  reconciledBy: v.union(v.id("users"), v.null()),
  reconciledAt: v.union(v.number(), v.null()),
  notes: v.union(v.string(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const billingPaymentAttemptStatusValidator = v.union(
  v.literal("link_generated"),
  v.literal("awaiting_payer_return"),
  v.literal("verified"),
  v.literal("webhook_reconciled"),
  v.literal("manual_attention_needed")
);

export const billingPaymentAttemptReconciliationSourceValidator = v.union(
  v.literal("return_page"),
  v.literal("webhook"),
  v.literal("admin_poll"),
  v.null()
);

export const billingPaymentAttemptValidator = v.object({
  _id: v.id("billingPaymentAttempts"),
  schoolId: v.id("schools"),
  invoiceId: v.id("studentInvoices"),
  provider: billingPaymentProviderValidator,
  reference: v.string(),
  gatewayReference: v.union(v.string(), v.null()),
  providerMode: v.union(billingPaymentProviderModeValidator, v.null()),
  routingMode: v.optional(v.union(v.literal("mode_a_direct"), v.literal("mode_b_split"), v.null())),
  subaccountCode: v.optional(v.union(v.string(), v.null())),
  schoolAmountKobo: v.optional(v.union(v.number(), v.null())),
  meloSaasFeeKobo: v.optional(v.union(v.number(), v.null())),
  meloConvenienceFeeKobo: v.optional(v.union(v.number(), v.null())),
  estimatedPaystackFeeKobo: v.optional(v.union(v.number(), v.null())),
  grossAmountKobo: v.optional(v.union(v.number(), v.null())),
  isPartialPayment: v.optional(v.union(v.boolean(), v.null())),
  billingPeriodKey: v.optional(v.union(v.string(), v.null())),
  authorizationUrl: v.union(v.string(), v.null()),
  accessCode: v.union(v.string(), v.null()),
  amount: v.number(),
  currency: v.string(),
  status: billingPaymentAttemptStatusValidator,
  reconciliationSource: billingPaymentAttemptReconciliationSourceValidator,
  checkoutPayload: v.any(),
  callbackUrl: v.union(v.string(), v.null()),
  paymentId: v.union(v.id("billingPayments"), v.null()),
  gatewayEventId: v.union(v.id("paymentGatewayEvents"), v.null()),
  lastCheckedAt: v.union(v.number(), v.null()),
  resolvedAt: v.union(v.number(), v.null()),
  resolutionMessage: v.union(v.string(), v.null()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const billingSettingsValidator = v.union(
  v.null(),
  v.object({
    _id: v.id("schoolBillingSettings"),
    schoolId: v.id("schools"),
    invoicePrefix: v.string(),
    defaultCurrency: v.string(),
    defaultDueDays: v.number(),
    preferredProvider: billingPaymentProviderValidator,
    paymentProviderMode: billingPaymentProviderModeValidator,
    allowManualPayments: v.boolean(),
    allowOnlinePayments: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.union(v.id("users"), v.null()),
  })
);

export const billingGatewayEventValidator = v.object({
  _id: v.id("paymentGatewayEvents"),
  schoolId: v.id("schools"),
  provider: billingPaymentProviderValidator,
  providerMode: v.union(billingPaymentProviderModeValidator, v.null()),
  eventId: v.string(),
  eventType: v.string(),
  reference: v.string(),
  invoiceNumber: v.union(v.string(), v.null()),
  invoiceId: v.union(v.id("studentInvoices"), v.null()),
  paymentId: v.union(v.id("billingPayments"), v.null()),
  signatureValid: v.boolean(),
  verificationStatus: v.union(
    v.literal("verified"),
    v.literal("rejected"),
    v.literal("ignored")
  ),
  processedAt: v.union(v.number(), v.null()),
  verificationMessage: v.union(v.string(), v.null()),
  receivedAt: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const billingPaystackProviderModeStateValidator = v.object({
  provider: v.literal("paystack"),
  mode: billingPaymentProviderModeValidator,
  isEnabled: v.boolean(),
  status: billingPaymentProviderStatusValidator,
  publicKeyMasked: v.union(v.string(), v.null()),
  activeSecretMasked: v.union(v.string(), v.null()),
  pendingSecretMasked: v.union(v.string(), v.null()),
  publicKeyFingerprint: v.union(v.string(), v.null()),
  activeSecretFingerprint: v.union(v.string(), v.null()),
  pendingSecretFingerprint: v.union(v.string(), v.null()),
  lastValidatedAt: v.union(v.number(), v.null()),
  lastValidationMessage: v.union(v.string(), v.null()),
  hasActiveSecret: v.boolean(),
  hasPendingSecret: v.boolean(),
  readyForPayments: v.boolean(),
  readyForWebhookVerification: v.boolean(),
});

export const billingPaystackProviderOverviewValidator = v.object({
  provider: v.literal("paystack"),
  activeMode: billingPaymentProviderModeValidator,
  allowOnlinePayments: v.boolean(),
  readyForPayments: v.boolean(),
  modes: v.object({
    test: billingPaystackProviderModeStateValidator,
    live: billingPaystackProviderModeStateValidator,
  }),
});

export function normalizeBillingText(value: unknown) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }

  if (typeof value === "number" || typeof value === "bigint") {
    const trimmed = String(value).trim();
    return trimmed || undefined;
  }

  return undefined;
}

export function normalizeCurrencyCode(value: string | null | undefined, fallback = "NGN") {
  const normalized = normalizeBillingText(value);
  if (!normalized) {
    return fallback;
  }

  return normalized.toUpperCase();
}

export function nairaToMinor(value: number) {
  const minor = Math.round((Math.abs(value) + Number.EPSILON) * 100) * (value < 0 ? -1 : 1);
  if (!Number.isSafeInteger(minor)) throw new Error("Amount is outside the supported range");
  return minor;
}

export function minorToNaira(value: number) {
  if (!Number.isSafeInteger(value)) throw new Error("Amount must be a whole number of kobo");
  return value / 100;
}

export function normalizeBillingAmount(value: number) {
  return minorToNaira(nairaToMinor(value));
}

export function makeBillingLineItemId(prefix: string, order: number, label: string) {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "item";

  return `${prefix}-${String(order + 1).padStart(2, "0")}-${slug}`;
}

export function computeBillingSubtotal(
  lineItems: Array<{ amount: number; isOptional?: boolean; isSelected?: boolean }>
) {
  return minorToNaira(lineItems
    .filter((item) => !item.isOptional || item.isSelected !== false)
    .reduce((sum, item) => sum + nairaToMinor(item.amount), 0));
}

export function computeBillingInvoiceTotal(args: {
  lineItems: Array<{ amount: number; isOptional?: boolean; isSelected?: boolean }>;
  waiverAmount?: number;
  discountAmount?: number;
}) {
  const subtotal = computeBillingSubtotal(args.lineItems);
  const waiverAmount = normalizeBillingAmount(args.waiverAmount ?? 0);
  const discountAmount = normalizeBillingAmount(args.discountAmount ?? 0);
  const totalAmount = Math.max(
    0,
    normalizeBillingAmount(subtotal - waiverAmount - discountAmount)
  );

  return {
    subtotal,
    waiverAmount,
    discountAmount,
    totalAmount,
  };
}

export function deriveBillingInvoiceStatus(args: {
  totalAmount: number;
  amountPaid: number;
  dueDate: number;
  now?: number;
}) {
  const now = args.now ?? Date.now();
  if (args.totalAmount <= 0) {
    return "waived" as const;
  }

  if (args.amountPaid <= 0) {
    return args.dueDate < now ? ("overdue" as const) : ("issued" as const);
  }

  if (args.amountPaid < args.totalAmount) {
    return args.dueDate < now
      ? ("overdue" as const)
      : ("partially_paid" as const);
  }

  return "paid" as const;
}

export function buildBillingInstallmentSchedule(args: {
  totalAmount: number;
  policy: {
    enabled: boolean;
    installmentCount: number;
    intervalDays: number;
    firstDueDays: number;
  };
  issuedAt: number;
}) {
  const installmentCount = Math.max(1, Math.floor(args.policy.installmentCount));
  const normalizedCount =
    args.policy.enabled && installmentCount > 1 ? installmentCount : 1;
  const amountPerInstallment = normalizeBillingAmount(
    args.totalAmount / normalizedCount
  );
  const roundedAmounts = Array.from({ length: normalizedCount }, (_, index) => {
    if (index === normalizedCount - 1) {
      const priorTotal = amountPerInstallment * (normalizedCount - 1);
      return normalizeBillingAmount(args.totalAmount - priorTotal);
    }

    return amountPerInstallment;
  });

  const intervalDays = Math.max(1, Math.floor(args.policy.intervalDays || 30));
  const intervalMs = intervalDays * 24 * 60 * 60 * 1000;
  const firstDueDays = Math.max(0, Math.floor(args.policy.firstDueDays || 14));
  const firstDueAt = args.issuedAt + firstDueDays * 24 * 60 * 60 * 1000;

  return roundedAmounts.map((amount, index) => ({
    id: `inst-${index + 1}`,
    label: `Installment ${index + 1}`,
    dueAt: firstDueAt + index * intervalMs,
    amount,
    isPaid: false,
  }));
}

export function buildBillingInstallmentPolicy(input?: {
  enabled?: boolean;
  installmentCount?: number;
  intervalDays?: number;
  firstDueDays?: number;
}) {
  return {
    enabled: input?.enabled ?? false,
    installmentCount: Math.max(1, Math.floor(input?.installmentCount ?? 1)),
    intervalDays: Math.max(0, Math.floor(input?.intervalDays ?? 0)),
    firstDueDays: Math.max(0, Math.floor(input?.firstDueDays ?? 0)),
  };
}

export function generateBillingInvoiceNumber(args: {
  prefix: string;
  invoiceId: string;
}) {
  const invoiceSuffix = String(args.invoiceId).replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase();
  const timestamp = Date.now().toString(36).toUpperCase();
  return `${args.prefix}-${timestamp}-${invoiceSuffix}`;
}

export function periodAllocationsEqual(
  a?: ReadonlyArray<{
    billingPeriodKey: string;
    sessionId: string;
    termId?: string;
    cadence: string;
    targetKobo: number;
    schoolAmountKobo: number;
    meloSaasFeeKobo: number;
  }> | null,
  b?: ReadonlyArray<{
    billingPeriodKey: string;
    sessionId: string;
    termId?: string;
    cadence: string;
    targetKobo: number;
    schoolAmountKobo: number;
    meloSaasFeeKobo: number;
  }> | null,
) {
  if (!a?.length && !b?.length) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index];
    return (
      row.billingPeriodKey === other.billingPeriodKey &&
      row.sessionId === other.sessionId &&
      row.termId === other.termId &&
      row.cadence === other.cadence &&
      row.targetKobo === other.targetKobo &&
      row.schoolAmountKobo === other.schoolAmountKobo &&
      row.meloSaasFeeKobo === other.meloSaasFeeKobo
    );
  });
}

export function matchesReviewedPeriodAllocations(
  rows: ReadonlyArray<{ sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; appliedMinor: number }>,
  periodAllocations?: ReadonlyArray<{ billingPeriodKey: string; cadence: "termly" | "annually"; schoolAmountKobo: number }>,
) {
  if (!periodAllocations?.length) return true;
  const cadence = periodAllocations[0].cadence;
  const actualByPeriod = new Map<string, number>();
  for (const row of rows) {
    if (row.appliedMinor <= 0) continue;
    const key = buildBillingPeriodKey({ cadence, sessionId: row.sessionId, termId: row.termId });
    actualByPeriod.set(key, (actualByPeriod.get(key) ?? 0) + row.appliedMinor);
  }
  const expectedByPeriod = new Map<string, number>();
  for (const entry of periodAllocations) {
    expectedByPeriod.set(entry.billingPeriodKey, (expectedByPeriod.get(entry.billingPeriodKey) ?? 0) + entry.schoolAmountKobo);
  }
  if (actualByPeriod.size !== expectedByPeriod.size) return false;
  for (const [key, amount] of expectedByPeriod.entries()) {
    if (actualByPeriod.get(key) !== amount) return false;
  }
  return true;
}

export function oldestFirstAttemptScope(attempt: Doc<"billingPaymentAttempts">) {
  const review = attempt.oldestFirstReview;
  if (!review) throw new ConvexError("This payment has no reviewed allocation");
  if (attempt.routingMode !== "mode_b_split") return { schoolId: attempt.schoolId, invoiceId: attempt.invoiceId, amountMinor: review.amountMinor };
  if (!review.scopeInvoiceId || !attempt.billingPeriodKey ||
      (attempt.billingPeriodKey !== `term:${review.termId}` && attempt.billingPeriodKey !== `session:${review.sessionId}`)) {
    throw new ConvexError("This payment has no reviewed billing period");
  }
  if (review.multiBucket) {
    return { schoolId: attempt.schoolId, invoiceId: review.scopeInvoiceId, amountMinor: review.amountMinor };
  }
  if (!review.transactionKind) throw new ConvexError("This payment has no reviewed billing period");
  return { schoolId: attempt.schoolId, invoiceId: review.scopeInvoiceId, amountMinor: review.amountMinor,
    billingPeriodKey: attempt.billingPeriodKey, transactionKind: review.transactionKind };
}

export async function activeBillingProviderMode(ctx: QueryCtx, schoolId: Id<"schools">) {
  const settings = await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
  return settings?.paymentProviderMode ?? "test";
}

export function normalizeBillingReference(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("Reference is required");
  }

  return trimmed;
}

export function normalizeBillingLineItems(input: Array<{
  label: string;
  amount: number;
  category?: string;
  isOptional?: boolean;
}>, prefix: string) {
  return input.map((item, index) => ({
    id: makeBillingLineItemId(prefix, index, item.label),
    label: normalizeBillingText(item.label) ?? `Item ${index + 1}`,
    amount: normalizeBillingAmount(item.amount),
    category: (item.category as
      | "tuition"
      | "boarding"
      | "transport"
      | "exam"
      | "activity"
      | "other") ?? "other",
    order: index,
    isOptional: Boolean(item.isOptional),
  }));
}

export function summarizeBillingCollections(args: {
  invoices: Array<{ totalAmount: number; amountPaid: number; balanceDue: number; status: string }>;
  payments: Array<{ amountReceived: number; amountApplied: number; reconciliationStatus: string; status: string; paymentMethod: string; provider?: string | null }>;
}) {
  const totalInvoiceAmount = args.invoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0);
  const amountCollected = args.payments
    .filter((payment) => payment.status === "successful" || payment.status === "reconciled")
    .reduce((sum, payment) => sum + payment.amountApplied, 0);
  const outstandingBalance = args.invoices
    .filter((invoice) => invoice.status !== "cancelled")
    .reduce((sum, invoice) => sum + invoice.balanceDue, 0);
  const overdueInvoices = args.invoices.filter((invoice) => invoice.status === "overdue").length;
  const paidInvoices = args.invoices.filter((invoice) => invoice.status === "paid").length;
  const unreconciledPayments = args.payments.filter(
    (payment) => payment.reconciliationStatus !== "reconciled"
  ).length;
  const manualPayments = args.payments.filter((payment) => payment.provider === "manual").length;
  const gatewayPayments = args.payments.filter((payment) => payment.provider && payment.provider !== "manual").length;

  return {
    totalInvoiceAmount,
    amountCollected,
    outstandingBalance,
    overdueInvoices,
    paidInvoices,
    unreconciledPayments,
    manualPayments,
    gatewayPayments,
    invoiceCount: args.invoices.length,
    paymentCount: args.payments.length,
  };
}
