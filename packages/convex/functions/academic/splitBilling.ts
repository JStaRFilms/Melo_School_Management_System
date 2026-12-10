import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { api, internal } from "../../_generated/api";
import { isGroupPlatformOperator } from "./groups";
import { requireCapability } from "./rbac";
import { recordAuditEventHelper } from "./audit";
import { isBillableStudent } from "../foundation/commercialContract";
import {
  buildBillingPeriodKey,
  calculateSplitPricing,
  DEFAULT_CONVENIENCE_FEE_BPS,
  DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
  DEFAULT_SAAS_FEE_PER_STUDENT_KOBO,
  nairaToKobo,
  type BillingCadence,
  type RoutingMode,
  type SplitPricingBreakdown,
  type SplitTransactionKind,
} from "../foundation/splitPricing";
import {
  createBillingGatewayAdapter,
  createPaystackSubaccount,
  getMeloMasterPaystackSecretKey,
  listPaystackNigerianBanks,
  resolvePaystackBankAccount,
  updatePaystackSubaccount,
} from "../billingGateway";

const FALLBACK_NIGERIAN_BANKS = [
  { name: "Access Bank", code: "044", slug: "access-bank", active: true },
  { name: "First Bank of Nigeria", code: "011", slug: "first-bank-of-nigeria", active: true },
  { name: "Guaranty Trust Bank (GTBank)", code: "058", slug: "guaranty-trust-bank", active: true },
  { name: "United Bank for Africa (UBA)", code: "033", slug: "united-bank-for-africa", active: true },
  { name: "Zenith Bank", code: "057", slug: "zenith-bank", active: true },
  { name: "Fidelity Bank", code: "070", slug: "fidelity-bank", active: true },
  { name: "First City Monument Bank (FCMB)", code: "214", slug: "first-city-monument-bank", active: true },
  { name: "Stanbic IBTC Bank", code: "221", slug: "stanbic-ibtc-bank", active: true },
  { name: "Sterling Bank", code: "232", slug: "sterling-bank", active: true },
  { name: "Union Bank of Nigeria", code: "032", slug: "union-bank-of-nigeria", active: true },
  { name: "Wema Bank", code: "035", slug: "wema-bank", active: true },
  { name: "Ecobank Nigeria", code: "050", slug: "ecobank-nigeria", active: true },
  { name: "Polaris Bank", code: "076", slug: "polaris-bank", active: true },
  { name: "Providus Bank", code: "101", slug: "providus-bank", active: true },
  { name: "Kuda Bank", code: "50211", slug: "kuda-bank", active: true },
  { name: "Moniepoint MFB", code: "50515", slug: "moniepoint-mfb", active: true },
  { name: "OPay Digital Services", code: "999992", slug: "paycom", active: true },
  { name: "PalmPay", code: "999991", slug: "palmpay", active: true },
];

export interface EffectiveSchoolRouting {
  schoolId: Id<"schools">;
  routingMode: RoutingMode;
  isExplicitConfig: boolean;
  billingCadence: BillingCadence;
  saasFeePerStudentKobo: number;
  convenienceFeeBps: number;
  convenienceFeeCapKobo: number;
  allowPartialPayments: boolean;
  testSubaccountCode: string | null;
  liveSubaccountCode: string | null;
  payoutBankAccountId: Id<"schoolBankAccounts"> | null;
  meloBankDetails: {
    bankName: string;
    accountNumber: string;
    accountName: string;
    note?: string;
  } | null;
  updatedAt: number | null;
  updatedByEmail: string | null;
}

/**
 * Resolves a school's effective commercial routing config.
 *
 * - Explicit `schoolCommercialRouting` record always wins (Platform-controlled).
 * - If no explicit routing exists yet:
 *   - Schools that already have an active school-owned Paystack secret (`schoolPaymentProviders`)
 *     and no Paystack subaccount continue seamlessly on `mode_a_direct` (zero breakage).
 *   - All new schools default to `mode_b_split` with termly billing and 1% convenience fee capped at ₦500.
 */
export async function resolveEffectiveSchoolRouting(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
): Promise<EffectiveSchoolRouting> {
  const [explicit, bankAccounts, providerRows] = await Promise.all([
    ctx.db
      .query("schoolCommercialRouting")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .unique(),
    ctx.db
      .query("schoolBankAccounts")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(50),
    ctx.db
      .query("schoolPaymentProviders")
      .withIndex("by_school_and_provider", (q) =>
        q.eq("schoolId", schoolId).eq("provider", "paystack"),
      )
      .take(2),
  ]);

  const activeBanks = bankAccounts.filter((b) => b.status === "active");
  const linkedBank =
    (explicit?.payoutBankAccountId
      ? activeBanks.find((b) => b._id === explicit.payoutBankAccountId)
      : undefined) ??
    activeBanks.find((b) => b.isDefault) ??
    activeBanks.find((b) => Boolean(b.paystackTestSubaccountCode || b.paystackLiveSubaccountCode)) ??
    null;

  const testSubaccountCode =
    explicit?.testSubaccountCode ?? linkedBank?.paystackTestSubaccountCode ?? null;
  const liveSubaccountCode =
    explicit?.liveSubaccountCode ?? linkedBank?.paystackLiveSubaccountCode ?? null;

  if (explicit) {
    return {
      schoolId,
      routingMode: explicit.routingMode,
      isExplicitConfig: true,
      billingCadence: explicit.billingCadence,
      saasFeePerStudentKobo: explicit.saasFeePerStudentKobo,
      convenienceFeeBps: explicit.convenienceFeeBps,
      convenienceFeeCapKobo: explicit.convenienceFeeCapKobo,
      allowPartialPayments: explicit.allowPartialPayments,
      testSubaccountCode,
      liveSubaccountCode,
      payoutBankAccountId: explicit.payoutBankAccountId ?? linkedBank?._id ?? null,
      meloBankDetails: explicit.meloBankDetails ?? null,
      updatedAt: explicit.updatedAt,
      updatedByEmail: explicit.updatedByEmail ?? null,
    };
  }

  const hasLegacySchoolOwnedPaystack = providerRows.some((row) =>
    Boolean(
      row.activeSecretId ||
        row.pendingSecretId ||
        (row.isEnabled && (row.status === "ready" || row.status === "rotation_pending")),
    ),
  );
  const hasAnySubaccount = Boolean(testSubaccountCode || liveSubaccountCode);
  const defaultRoutingMode: RoutingMode =
    hasLegacySchoolOwnedPaystack && !hasAnySubaccount ? "mode_a_direct" : "mode_b_split";

  return {
    schoolId,
    routingMode: defaultRoutingMode,
    isExplicitConfig: false,
    billingCadence: "termly",
    saasFeePerStudentKobo: DEFAULT_SAAS_FEE_PER_STUDENT_KOBO,
    convenienceFeeBps: DEFAULT_CONVENIENCE_FEE_BPS,
    convenienceFeeCapKobo: DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
    allowPartialPayments: true,
    testSubaccountCode,
    liveSubaccountCode,
    payoutBankAccountId: linkedBank?._id ?? null,
    meloBankDetails: null,
    updatedAt: null,
    updatedByEmail: null,
  };
}

export function getSubaccountForMode(
  routing: Pick<EffectiveSchoolRouting, "testSubaccountCode" | "liveSubaccountCode">,
  mode: "test" | "live",
): string | null {
  return mode === "live" ? routing.liveSubaccountCode : routing.testSubaccountCode;
}

async function resolveActiveBillingPeriod(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
  cadence: BillingCadence,
): Promise<{
  sessionId: Id<"academicSessions"> | null;
  termId: Id<"academicTerms"> | null;
  billingPeriodKey: string | null;
  periodLabel: string;
}> {
  const sessions = await ctx.db
    .query("academicSessions")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .take(50);
  const activeSession =
    sessions.find((s) => s.isActive && !s.isArchived) ??
    sessions.find((s) => !s.isArchived) ??
    null;

  if (!activeSession) {
    return {
      sessionId: null,
      termId: null,
      billingPeriodKey: null,
      periodLabel: "No active academic period",
    };
  }

  if (cadence === "annually") {
    return {
      sessionId: activeSession._id,
      termId: null,
      billingPeriodKey: buildBillingPeriodKey({
        cadence: "annually",
        sessionId: String(activeSession._id),
      }),
      periodLabel: `${activeSession.name} (Annual)`,
    };
  }

  const terms = await ctx.db
    .query("academicTerms")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .take(100);
  const sessionTerms = terms.filter((t) => t.sessionId === activeSession._id);
  const activeTerm = sessionTerms.find((t) => t.isActive) ?? sessionTerms[0] ?? null;

  if (!activeTerm) {
    return {
      sessionId: activeSession._id,
      termId: null,
      billingPeriodKey: buildBillingPeriodKey({
        cadence: "annually",
        sessionId: String(activeSession._id),
      }),
      periodLabel: activeSession.name,
    };
  }

  return {
    sessionId: activeSession._id,
    termId: activeTerm._id,
    billingPeriodKey: buildBillingPeriodKey({
      cadence: "termly",
      sessionId: String(activeSession._id),
      termId: String(activeTerm._id),
    }),
    periodLabel: `${activeTerm.name} · ${activeSession.name}`,
  };
}

async function countActiveBillableStudents(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
): Promise<{ count: number; excludedCount: number; truncated: boolean }> {
  const students = await ctx.db
    .query("students")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .take(1001);
  const truncated = students.length > 1000;
  const rows = students.slice(0, 1000);
  const seen = new Set<Id<"users">>();
  let count = 0;

  for (const student of rows) {
    const [user, classroom] = await Promise.all([
      ctx.db.get(student.userId),
      ctx.db.get(student.classId),
    ]);
    if (
      classroom?.schoolId === schoolId &&
      !classroom.isArchived &&
      user?.schoolId === schoolId &&
      isBillableStudent(student, user) &&
      !seen.has(student.userId)
    ) {
      seen.add(student.userId);
      count += 1;
    }
  }

  return { count, excludedCount: rows.length - count, truncated };
}

async function computeSchoolReceivablesMetrics(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
) {
  const routing = await resolveEffectiveSchoolRouting(ctx, schoolId);
  const period = await resolveActiveBillingPeriod(ctx, schoolId, routing.billingCadence);
  const billable = await countActiveBillableStudents(ctx, schoolId);

  const [ledgerRows, settlementRows, directPayments, settings] = await Promise.all([
    period.billingPeriodKey
      ? ctx.db
          .query("studentPlatformFeeLedger")
          .withIndex("by_school_and_period", (q) =>
            q.eq("schoolId", schoolId).eq("billingPeriodKey", period.billingPeriodKey!),
          )
          .take(1000)
      : Promise.resolve([]),
    ctx.db
      .query("settlementLedgers")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .order("desc")
      .take(500),
    ctx.db
      .query("platformSchoolPayments")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .order("desc")
      .take(100),
    ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .unique(),
  ]);

  const expectedSaasKobo = billable.count * routing.saasFeePerStudentKobo;
  let autoCollectedSplitsKobo = 0;
  let overcollectedCreditKobo = 0;
  let settledStudentCount = 0;
  let partiallySettledStudentCount = 0;

  for (const row of ledgerRows) {
    autoCollectedSplitsKobo += row.collectedViaSplitKobo;
    overcollectedCreditKobo += row.overcollectedKobo;
    if (row.status === "settled") {
      settledStudentCount += 1;
    } else if (row.status === "partially_paid") {
      partiallySettledStudentCount += 1;
    }
  }

  const offlineOrUnpaidStudentCount = Math.max(
    0,
    billable.count - settledStudentCount - partiallySettledStudentCount,
  );

  let convenienceMarginKobo = 0;
  let paystackFeeVarianceKobo = 0;
  for (const s of settlementRows) {
    convenienceMarginKobo += s.meloConvenienceFeeKobo ?? 0;
    paystackFeeVarianceKobo += s.feeVarianceKobo ?? 0;
  }

  const paidDirectPayments = directPayments.filter(
    (p) =>
      p.status === "paid" &&
      (!period.billingPeriodKey ||
        !p.billingPeriodKey ||
        p.billingPeriodKey === period.billingPeriodKey),
  );
  const directPaymentsPaidKobo = paidDirectPayments.reduce(
    (sum, p) => sum + p.amountKobo,
    0,
  );

  const netBalanceOwedKobo = Math.max(
    0,
    expectedSaasKobo -
      autoCollectedSplitsKobo -
      overcollectedCreditKobo -
      directPaymentsPaidKobo,
  );

  return {
    routing,
    period,
    activeMode: (settings?.paymentProviderMode ?? "test") as "test" | "live",
    activeBillableStudents: billable.count,
    excludedStudents: billable.excludedCount,
    rosterTruncated: billable.truncated,
    expectedSaasKobo,
    autoCollectedSplitsKobo,
    overcollectedCreditKobo,
    settledStudentCount,
    partiallySettledStudentCount,
    offlineOrUnpaidStudentCount,
    convenienceMarginKobo,
    paystackFeeVarianceKobo,
    directPaymentsPaidKobo,
    netBalanceOwedKobo,
    recentPayments: directPayments.slice(0, 25),
  };
}

// ---------------------------------------------------------------------------
// Public & Internal Queries for Routing, Split Preview & Receivables
// ---------------------------------------------------------------------------

export const getSchoolCommercialRoutingInternal = internalQuery({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    return await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  },
});

export const getSchoolCommercialRouting = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    const platform = await isGroupPlatformOperator(ctx);
    if (!platform) {
      await requireCapability(ctx, args.schoolId, "finance.reports.view").catch(
        async () => {
          await requireCapability(ctx, args.schoolId, "finance.bank_details.manage");
        },
      );
    }
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const settings = await ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .unique();
    const activeMode = (settings?.paymentProviderMode ?? "test") as "test" | "live";
    return {
      ...routing,
      activeMode,
      activeSubaccountCode: getSubaccountForMode(routing, activeMode),
    };
  },
});

export const updateSchoolCommercialRouting = mutation({
  args: {
    schoolId: v.id("schools"),
    routingMode: v.union(v.literal("mode_b_split"), v.literal("mode_a_direct")),
    billingCadence: v.union(v.literal("termly"), v.literal("annually")),
    saasFeePerStudentKobo: v.number(),
    convenienceFeeBps: v.number(),
    convenienceFeeCapKobo: v.number(),
    allowPartialPayments: v.boolean(),
    meloBankDetails: v.optional(
      v.union(
        v.null(),
        v.object({
          bankName: v.string(),
          accountNumber: v.string(),
          accountName: v.string(),
          note: v.optional(v.string()),
        }),
      ),
    ),
    confirmation: v.string(),
  },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    if (args.confirmation !== "CONFIRM") {
      throw new ConvexError("Type CONFIRM to update school commercial routing");
    }
    const school = await ctx.db.get(args.schoolId);
    if (!school || school.status !== "active") {
      throw new ConvexError("Active school required");
    }
    if (!Number.isSafeInteger(args.saasFeePerStudentKobo) || args.saasFeePerStudentKobo < 0) {
      throw new ConvexError("Per-student SaaS fee must be a non-negative integer in kobo");
    }
    if (
      !Number.isSafeInteger(args.convenienceFeeBps) ||
      args.convenienceFeeBps < 0 ||
      args.convenienceFeeBps > 2500
    ) {
      throw new ConvexError("Convenience fee must be between 0 and 2500 basis points (25%)");
    }
    if (!Number.isSafeInteger(args.convenienceFeeCapKobo) || args.convenienceFeeCapKobo < 0) {
      throw new ConvexError("Convenience fee cap must be a non-negative integer in kobo");
    }

    const identity = await ctx.auth.getUserIdentity();
    const actorEmail = identity?.email ?? "platform-operator@melo.internal";
    const now = Date.now();

    const existing = await ctx.db
      .query("schoolCommercialRouting")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .unique();

    const meloBankDetails =
      args.meloBankDetails === undefined
        ? existing?.meloBankDetails
        : args.meloBankDetails === null
          ? undefined
          : {
              bankName: args.meloBankDetails.bankName.trim(),
              accountNumber: args.meloBankDetails.accountNumber.trim(),
              accountName: args.meloBankDetails.accountName.trim(),
              ...(args.meloBankDetails.note?.trim()
                ? { note: args.meloBankDetails.note.trim() }
                : {}),
            };

    let recordId: Id<"schoolCommercialRouting">;
    if (existing) {
      await ctx.db.patch(existing._id, {
        routingMode: args.routingMode,
        billingCadence: args.billingCadence,
        saasFeePerStudentKobo: args.saasFeePerStudentKobo,
        convenienceFeeBps: args.convenienceFeeBps,
        convenienceFeeCapKobo: args.convenienceFeeCapKobo,
        allowPartialPayments: args.allowPartialPayments,
        meloBankDetails,
        updatedByEmail: actorEmail,
        updatedAt: now,
      });
      recordId = existing._id;
    } else {
      recordId = await ctx.db.insert("schoolCommercialRouting", {
        schoolId: args.schoolId,
        routingMode: args.routingMode,
        billingCadence: args.billingCadence,
        saasFeePerStudentKobo: args.saasFeePerStudentKobo,
        convenienceFeeBps: args.convenienceFeeBps,
        convenienceFeeCapKobo: args.convenienceFeeCapKobo,
        allowPartialPayments: args.allowPartialPayments,
        meloBankDetails,
        updatedByEmail: actorEmail,
        createdAt: now,
        updatedAt: now,
      });
    }

    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: actorEmail,
      module: "commercial",
      action: "commercial.routing_updated",
      targetType: "schoolCommercialRouting",
      targetId: recordId,
      outcome: "success",
      safeSummary: `Updated commercial routing to ${args.routingMode} (${args.billingCadence}, ₦${(
        args.saasFeePerStudentKobo / 100
      ).toLocaleString()}/student, ${args.convenienceFeeBps / 100}% convenience cap ₦${(
        args.convenienceFeeCapKobo / 100
      ).toLocaleString()})`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  },
});

export const getSchoolReceivablesStatement = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    const platform = await isGroupPlatformOperator(ctx);
    if (!platform) {
      await requireCapability(ctx, args.schoolId, "finance.reports.view");
    }
    return await computeSchoolReceivablesMetrics(ctx, args.schoolId);
  },
});

export const getPlatformReceivablesSummary = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 100);
    const schools = await ctx.db.query("schools").order("desc").take(limit);
    const activeSchools = schools.filter((s) => s.status === "active");

    const rows = await Promise.all(
      activeSchools.map(async (school) => {
        const metrics = await computeSchoolReceivablesMetrics(ctx, school._id);
        return {
          schoolId: school._id,
          schoolName: school.name,
          schoolSlug: school.slug,
          routingMode: metrics.routing.routingMode,
          billingCadence: metrics.routing.billingCadence,
          saasFeePerStudentKobo: metrics.routing.saasFeePerStudentKobo,
          periodLabel: metrics.period.periodLabel,
          billingPeriodKey: metrics.period.billingPeriodKey,
          activeBillableStudents: metrics.activeBillableStudents,
          expectedSaasKobo: metrics.expectedSaasKobo,
          autoCollectedSplitsKobo: metrics.autoCollectedSplitsKobo,
          overcollectedCreditKobo: metrics.overcollectedCreditKobo,
          convenienceMarginKobo: metrics.convenienceMarginKobo,
          paystackFeeVarianceKobo: metrics.paystackFeeVarianceKobo,
          directPaymentsPaidKobo: metrics.directPaymentsPaidKobo,
          netBalanceOwedKobo: metrics.netBalanceOwedKobo,
          hasLiveSubaccount: Boolean(metrics.routing.liveSubaccountCode),
          hasTestSubaccount: Boolean(metrics.routing.testSubaccountCode),
        };
      }),
    );

    const totals = rows.reduce(
      (acc, row) => ({
        expectedSaasKobo: acc.expectedSaasKobo + row.expectedSaasKobo,
        autoCollectedSplitsKobo: acc.autoCollectedSplitsKobo + row.autoCollectedSplitsKobo,
        convenienceMarginKobo: acc.convenienceMarginKobo + row.convenienceMarginKobo,
        paystackFeeVarianceKobo: acc.paystackFeeVarianceKobo + row.paystackFeeVarianceKobo,
        directPaymentsPaidKobo: acc.directPaymentsPaidKobo + row.directPaymentsPaidKobo,
        netBalanceOwedKobo: acc.netBalanceOwedKobo + row.netBalanceOwedKobo,
      }),
      {
        expectedSaasKobo: 0,
        autoCollectedSplitsKobo: 0,
        convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0,
        netBalanceOwedKobo: 0,
      },
    );

    return { rows, totals };
  },
});

export const recordManualSchoolSaasPayment = mutation({
  args: {
    schoolId: v.id("schools"),
    amountKobo: v.number(),
    reference: v.string(),
    billingPeriodKey: v.optional(v.string()),
    notes: v.optional(v.string()),
    confirmation: v.string(),
  },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    if (args.confirmation !== "CONFIRM") {
      throw new ConvexError("Type CONFIRM to clear a manual SaaS bank transfer");
    }
    if (!Number.isSafeInteger(args.amountKobo) || args.amountKobo <= 0) {
      throw new ConvexError("Amount must be a positive integer in kobo");
    }
    const reference = args.reference.trim();
    if (!reference || reference.length > 120) {
      throw new ConvexError("A unique payment reference (1–120 characters) is required");
    }
    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }

    const existing = await ctx.db
      .query("platformSchoolPayments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .unique();
    if (existing) {
      if (existing.schoolId !== args.schoolId || existing.amountKobo !== args.amountKobo) {
        throw new ConvexError("This payment reference is already recorded with different details");
      }
      return existing._id;
    }

    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const activePeriod = await resolveActiveBillingPeriod(
      ctx,
      args.schoolId,
      routing.billingCadence,
    );
    const identity = await ctx.auth.getUserIdentity();
    const actorEmail = identity?.email ?? "platform-operator@melo.internal";
    const now = Date.now();

    const paymentId = await ctx.db.insert("platformSchoolPayments", {
      schoolId: args.schoolId,
      reference,
      provider: "bank_transfer",
      billingPeriodKey: args.billingPeriodKey?.trim() || activePeriod.billingPeriodKey || undefined,
      amountKobo: args.amountKobo,
      currency: "NGN",
      status: "paid",
      recordedByEmail: actorEmail,
      notes: args.notes?.trim() || undefined,
      paidAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: actorEmail,
      module: "commercial",
      action: "commercial.manual_saas_payment_cleared",
      targetType: "platformSchoolPayments",
      targetId: paymentId,
      outcome: "success",
      safeSummary: `Cleared manual SaaS bank transfer ${reference} for ₦${(
        args.amountKobo / 100
      ).toLocaleString()}`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return paymentId;
  },
});

// ---------------------------------------------------------------------------
// School → Melo Direct Paystack Checkout (`melo_` prefix)
// ---------------------------------------------------------------------------

export const createPendingMeloDirectPaymentInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    reference: v.string(),
    providerMode: v.union(v.literal("test"), v.literal("live")),
    billingPeriodKey: v.optional(v.string()),
    amountKobo: v.number(),
    authorizationUrl: v.optional(v.string()),
    payerEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("platformSchoolPayments", {
      schoolId: args.schoolId,
      reference: args.reference,
      provider: "paystack",
      providerMode: args.providerMode,
      billingPeriodKey: args.billingPeriodKey,
      amountKobo: args.amountKobo,
      currency: "NGN",
      status: "pending",
      authorizationUrl: args.authorizationUrl,
      payerEmail: args.payerEmail,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const getMeloDirectPaymentContextInternal = internalQuery({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    const [school, metrics] = await Promise.all([
      ctx.db.get(args.schoolId),
      computeSchoolReceivablesMetrics(ctx, args.schoolId),
    ]);
    if (!school) return null;
    return {
      schoolId: school._id,
      schoolName: school.name,
      schoolSlug: school.slug,
      activeMode: metrics.activeMode,
      billingPeriodKey: metrics.period.billingPeriodKey,
      netBalanceOwedKobo: metrics.netBalanceOwedKobo,
    };
  },
});

export const getMeloDirectPaymentByReferenceInternal = internalQuery({
  args: { reference: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("platformSchoolPayments")
      .withIndex("by_reference", (q) => q.eq("reference", args.reference.trim()))
      .unique();
  },
});

export const recordVerifiedMeloDirectPaymentInternal = internalMutation({
  args: {
    platformPaymentId: v.id("platformSchoolPayments"),
    schoolId: v.id("schools"),
    reference: v.string(),
    eventType: v.string(),
    amountKobo: v.number(),
    actualPaystackFeeKobo: v.optional(v.number()),
    receivedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.platformPaymentId);
    if (!record || record.schoolId !== args.schoolId) {
      throw new ConvexError("Melo SaaS payment record not found");
    }
    const normalizedEvent = args.eventType.toLowerCase();
    const isReversal =
      normalizedEvent.includes("refund") ||
      normalizedEvent.includes("reversed") ||
      normalizedEvent === "charge.dispute.resolve";
    const isSuccess =
      normalizedEvent === "charge.success" || normalizedEvent === "payment.success";

    const now = args.receivedAt;
    if (isReversal) {
      if (record.status !== "reversed") {
        await ctx.db.patch(record._id, {
          status: "reversed",
          updatedAt: now,
        });
      }
      return { status: "reversed" as const };
    }

    if (!isSuccess) {
      return { status: record.status };
    }

    if (record.status === "paid") {
      return { status: "paid" as const };
    }

    await ctx.db.patch(record._id, {
      status: "paid",
      paidAt: now,
      updatedAt: now,
    });

    const existingLedger = await ctx.db
      .query("settlementLedgers")
      .withIndex("by_school_and_ref", (q) =>
        q.eq("schoolId", args.schoolId).eq("transactionRef", args.reference),
      )
      .first();

    if (!existingLedger) {
      const actualFee = args.actualPaystackFeeKobo ?? 0;
      const platformNet = Math.max(0, args.amountKobo - actualFee);
      await ctx.db.insert("settlementLedgers", {
        schoolId: args.schoolId,
        transactionRef: args.reference,
        routingMode: "mode_b_split",
        grossAmountKobo: args.amountKobo,
        paystackFeeKobo: actualFee,
        platformFeeKobo: platformNet,
        netPayoutKobo: 0,
        meloSaasFeeKobo: platformNet,
        meloConvenienceFeeKobo: 0,
        estimatedPaystackFeeKobo: actualFee,
        actualPaystackFeeKobo: actualFee,
        feeVarianceKobo: 0,
        billingPeriodKey: record.billingPeriodKey,
        transactionKind: "saas_direct",
        currency: record.currency,
        clearingCycle: "unavailable",
        status: "settled",
        settledAt: now,
        createdAt: now,
      });
    }

    return { status: "paid" as const };
  },
});

export const initializeSchoolMeloBalancePayment = action({
  args: {
    schoolId: v.id("schools"),
    amountKobo: v.optional(v.number()),
    callbackUrl: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ reference: string; authorizationUrl: string; amountKobo: number }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.reports.view",
    });
    if (!viewer || !viewer.isSchoolAdmin || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("School finance admin access required");
    }

    const context: {
      schoolId: Id<"schools">;
      schoolName: string;
      schoolSlug: string;
      activeMode: "test" | "live";
      billingPeriodKey: string | null;
      netBalanceOwedKobo: number;
    } | null = await ctx.runQuery(
      internal.functions.academic.splitBilling.getMeloDirectPaymentContextInternal,
      { schoolId: args.schoolId },
    );
    if (!context) {
      throw new ConvexError("School commercial context unavailable");
    }

    const amountKobo = args.amountKobo ?? context.netBalanceOwedKobo;
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      throw new ConvexError("There is no positive balance owed to Melo to pay");
    }

    const secretKey = getMeloMasterPaystackSecretKey(context.activeMode);
    if (!secretKey) {
      throw new ConvexError(
        `Melo master Paystack (${context.activeMode}) credentials are not configured on this deployment`,
      );
    }

    const reference = `melo_${crypto.randomUUID().replaceAll("-", "")}`;
    const payerEmail = viewer.email?.trim().toLowerCase() || `billing@${context.schoolSlug}.melo.school`;
    const gateway = createBillingGatewayAdapter({
      provider: "paystack",
      secretKey,
      mode: context.activeMode,
    });

    // Zero split — 100% settles directly to Melo's master Paystack account.
    const link = await gateway.createPaymentLink({
      amount: amountKobo / 100,
      grossAmountKobo: amountKobo,
      email: payerEmail,
      schoolId: String(args.schoolId),
      schoolSlug: context.schoolSlug,
      invoiceId: reference,
      invoiceNumber: reference,
      description: `Melo SaaS balance payment for ${context.schoolName}`,
      reference,
      callbackUrl: args.callbackUrl,
      providerMode: context.activeMode,
      extraMetadata: {
        paymentDomain: "melo_saas",
        billingPeriodKey: context.billingPeriodKey ?? undefined,
      },
    });

    if (!link.authorizationUrl) {
      throw new ConvexError("Paystack did not return a checkout URL");
    }

    await ctx.runMutation(
      internal.functions.academic.splitBilling.createPendingMeloDirectPaymentInternal,
      {
        schoolId: args.schoolId,
        reference,
        providerMode: context.activeMode,
        billingPeriodKey: context.billingPeriodKey ?? undefined,
        amountKobo,
        authorizationUrl: link.authorizationUrl,
        payerEmail,
      },
    );

    return {
      reference,
      authorizationUrl: link.authorizationUrl,
      amountKobo,
    };
  },
});

export const verifySchoolMeloBalancePayment = action({
  args: {
    schoolId: v.id("schools"),
    reference: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ reference: string; status: string; amountKobo: number }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.reports.view",
    });
    if (!viewer || !viewer.isSchoolAdmin || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("School finance admin access required");
    }

    const payment = await ctx.runQuery(
      internal.functions.academic.splitBilling.getMeloDirectPaymentByReferenceInternal,
      { reference: args.reference },
    );
    if (!payment || String(payment.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("Melo payment reference not found");
    }
    if (payment.status === "paid") {
      return { reference: payment.reference, status: "paid", amountKobo: payment.amountKobo };
    }

    const mode = payment.providerMode ?? "test";
    const secretKey = getMeloMasterPaystackSecretKey(mode);
    if (!secretKey) {
      throw new ConvexError(`Melo master Paystack (${mode}) credentials are not configured`);
    }

    const gateway = createBillingGatewayAdapter({
      provider: "paystack",
      secretKey,
      mode,
    });
    const verification = await gateway.verifyPayment(payment.reference);
    if (verification.status.toLowerCase() !== "success") {
      return {
        reference: payment.reference,
        status: verification.status.toLowerCase(),
        amountKobo: payment.amountKobo,
      };
    }

    await ctx.runMutation(
      internal.functions.academic.splitBilling.recordVerifiedMeloDirectPaymentInternal,
      {
        platformPaymentId: payment._id,
        schoolId: args.schoolId,
        reference: payment.reference,
        eventType: "charge.success",
        amountKobo: verification.amountMinor || payment.amountKobo,
        actualPaystackFeeKobo: verification.feesMinor ?? undefined,
        receivedAt: Date.now(),
      },
    );

    return { reference: payment.reference, status: "paid", amountKobo: payment.amountKobo };
  },
});

// ---------------------------------------------------------------------------
// Programmatic Paystack Subaccounts for School Bank Accounts
// ---------------------------------------------------------------------------

export const getBankAccountForSubaccountInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    bankAccountId: v.id("schoolBankAccounts"),
  },
  handler: async (ctx, args) => {
    const [school, account, routing] = await Promise.all([
      ctx.db.get(args.schoolId),
      ctx.db.get(args.bankAccountId),
      resolveEffectiveSchoolRouting(ctx, args.schoolId),
    ]);
    if (!school || !account || account.schoolId !== args.schoolId || account.status !== "active") {
      return null;
    }
    return {
      schoolId: school._id,
      schoolName: school.name,
      account: {
        _id: account._id,
        bankName: account.bankName,
        bankCode: account.bankCode ?? null,
        accountNumber: account.accountNumber,
        accountName: account.accountName,
        currency: account.currency,
        paystackTestSubaccountCode: account.paystackTestSubaccountCode ?? null,
        paystackLiveSubaccountCode: account.paystackLiveSubaccountCode ?? null,
      },
      routingTestSubaccountCode: routing.testSubaccountCode,
      routingLiveSubaccountCode: routing.liveSubaccountCode,
    };
  },
});

export const saveBankAccountSubaccountInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    bankAccountId: v.id("schoolBankAccounts"),
    bankCode: v.string(),
    bankName: v.optional(v.string()),
    verifiedAccountName: v.string(),
    testSubaccountCode: v.optional(v.string()),
    liveSubaccountCode: v.optional(v.string()),
    actorEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.bankAccountId);
    if (!account || account.schoolId !== args.schoolId || account.status !== "active") {
      throw new ConvexError("Active bank account not found");
    }
    const now = Date.now();
    await ctx.db.patch(account._id, {
      bankCode: args.bankCode,
      ...(args.bankName ? { bankName: args.bankName } : {}),
      verifiedAccountName: args.verifiedAccountName,
      verifiedAt: now,
      ...(args.testSubaccountCode
        ? { paystackTestSubaccountCode: args.testSubaccountCode }
        : {}),
      ...(args.liveSubaccountCode
        ? { paystackLiveSubaccountCode: args.liveSubaccountCode }
        : {}),
      updatedAt: now,
    });

    const existingRouting = await ctx.db
      .query("schoolCommercialRouting")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .unique();

    if (existingRouting) {
      await ctx.db.patch(existingRouting._id, {
        payoutBankAccountId: account._id,
        ...(args.testSubaccountCode ? { testSubaccountCode: args.testSubaccountCode } : {}),
        ...(args.liveSubaccountCode ? { liveSubaccountCode: args.liveSubaccountCode } : {}),
        updatedByEmail: args.actorEmail,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("schoolCommercialRouting", {
        schoolId: args.schoolId,
        routingMode: "mode_b_split",
        billingCadence: "termly",
        saasFeePerStudentKobo: DEFAULT_SAAS_FEE_PER_STUDENT_KOBO,
        convenienceFeeBps: DEFAULT_CONVENIENCE_FEE_BPS,
        convenienceFeeCapKobo: DEFAULT_CONVENIENCE_FEE_CAP_KOBO,
        allowPartialPayments: true,
        payoutBankAccountId: account._id,
        ...(args.testSubaccountCode ? { testSubaccountCode: args.testSubaccountCode } : {}),
        ...(args.liveSubaccountCode ? { liveSubaccountCode: args.liveSubaccountCode } : {}),
        updatedByEmail: args.actorEmail,
        createdAt: now,
        updatedAt: now,
      });
    }

    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "user",
      actorEmailSnapshot: args.actorEmail,
      module: "finance",
      action: "bank_account.paystack_subaccount_linked",
      targetType: "schoolBankAccounts",
      targetId: account._id,
      outcome: "success",
      safeSummary: `Linked Paystack payout subaccount (${[
        args.testSubaccountCode ? "test" : null,
        args.liveSubaccountCode ? "live" : null,
      ]
        .filter(Boolean)
        .join(", ")}) for verified bank account`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return {
      bankAccountId: account._id,
      verifiedAccountName: args.verifiedAccountName,
      testSubaccountCode: args.testSubaccountCode ?? account.paystackTestSubaccountCode ?? null,
      liveSubaccountCode: args.liveSubaccountCode ?? account.paystackLiveSubaccountCode ?? null,
    };
  },
});

export const listNigerianBanks = action({
  args: { schoolId: v.id("schools") },
  handler: async (
    ctx,
    args,
  ): Promise<Array<{ name: string; code: string; slug: string; active: boolean }>> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.bank_details.manage",
    });
    if (!viewer || !viewer.isSchoolAdmin || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("Bank details management access required");
    }

    const secretKey =
      getMeloMasterPaystackSecretKey("live") ?? getMeloMasterPaystackSecretKey("test");
    if (!secretKey) {
      return FALLBACK_NIGERIAN_BANKS;
    }
    try {
      const banks = await listPaystackNigerianBanks(secretKey);
      return banks.length > 0 ? banks : FALLBACK_NIGERIAN_BANKS;
    } catch {
      return FALLBACK_NIGERIAN_BANKS;
    }
  },
});

export const resolveNigerianBankAccount = action({
  args: {
    schoolId: v.id("schools"),
    bankCode: v.string(),
    accountNumber: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ accountName: string; accountNumber: string; bankId: number | null }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.bank_details.manage",
    });
    if (!viewer || !viewer.isSchoolAdmin || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("Bank details management access required");
    }

    const secretKey =
      getMeloMasterPaystackSecretKey("live") ?? getMeloMasterPaystackSecretKey("test");
    if (!secretKey) {
      throw new ConvexError(
        "Melo master Paystack credentials are not configured for live NUBAN resolution",
      );
    }

    return await resolvePaystackBankAccount(secretKey, {
      bankCode: args.bankCode,
      accountNumber: args.accountNumber,
    });
  },
});

export const linkBankAccountPaystackSubaccount = action({
  args: {
    schoolId: v.id("schools"),
    bankAccountId: v.id("schoolBankAccounts"),
    bankCode: v.string(),
    bankName: v.optional(v.string()),
    confirmation: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    bankAccountId: Id<"schoolBankAccounts">;
    verifiedAccountName: string;
    testSubaccountCode: string | null;
    liveSubaccountCode: string | null;
  }> => {
    const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, {
      capability: "finance.bank_details.manage",
    });
    if (!viewer || !viewer.isSchoolAdmin || String(viewer.schoolId) !== String(args.schoolId)) {
      throw new ConvexError("Bank details management access required");
    }
    if (args.confirmation !== "CONFIRM") {
      throw new ConvexError("Type CONFIRM before linking or updating the school payout subaccount");
    }

    const context = await ctx.runQuery(
      internal.functions.academic.splitBilling.getBankAccountForSubaccountInternal,
      { schoolId: args.schoolId, bankAccountId: args.bankAccountId },
    );
    if (!context) {
      throw new ConvexError("Active bank account not found");
    }
    if (context.account.currency !== "NGN") {
      throw new ConvexError("Paystack subaccounts currently support NGN bank accounts only");
    }

    const testKey = getMeloMasterPaystackSecretKey("test");
    const liveKey = getMeloMasterPaystackSecretKey("live");
    if (!testKey && !liveKey) {
      throw new ConvexError(
        "Melo master Paystack credentials are not configured on this deployment",
      );
    }

    const verificationKey = liveKey ?? testKey!;
    const resolved = await resolvePaystackBankAccount(verificationKey, {
      bankCode: args.bankCode,
      accountNumber: context.account.accountNumber,
    });

    let testSubaccountCode = context.account.paystackTestSubaccountCode ?? undefined;
    let liveSubaccountCode = context.account.paystackLiveSubaccountCode ?? undefined;

    if (testKey) {
      const existingTest = context.account.paystackTestSubaccountCode ?? context.routingTestSubaccountCode;
      const res = existingTest
        ? await updatePaystackSubaccount(testKey, {
            subaccountCode: existingTest,
            businessName: context.schoolName,
            bankCode: args.bankCode,
            accountNumber: context.account.accountNumber,
          })
        : await createPaystackSubaccount(testKey, {
            businessName: context.schoolName,
            bankCode: args.bankCode,
            accountNumber: context.account.accountNumber,
            primaryContactEmail: viewer.email ?? undefined,
          });
      testSubaccountCode = res.subaccountCode;
    }

    if (liveKey) {
      const existingLive = context.account.paystackLiveSubaccountCode ?? context.routingLiveSubaccountCode;
      const res = existingLive
        ? await updatePaystackSubaccount(liveKey, {
            subaccountCode: existingLive,
            businessName: context.schoolName,
            bankCode: args.bankCode,
            accountNumber: context.account.accountNumber,
          })
        : await createPaystackSubaccount(liveKey, {
            businessName: context.schoolName,
            bankCode: args.bankCode,
            accountNumber: context.account.accountNumber,
            primaryContactEmail: viewer.email ?? undefined,
          });
      liveSubaccountCode = res.subaccountCode;
    }

    return await ctx.runMutation(
      internal.functions.academic.splitBilling.saveBankAccountSubaccountInternal,
      {
        schoolId: args.schoolId,
        bankAccountId: args.bankAccountId,
        bankCode: args.bankCode,
        bankName: args.bankName,
        verifiedAccountName: resolved.accountName,
        testSubaccountCode,
        liveSubaccountCode,
        actorEmail: viewer.email ?? "school-admin",
      },
    );
  },
});

// ---------------------------------------------------------------------------
// Student Split Pricing Resolution & Atomic Ledger Reconciliation
// ---------------------------------------------------------------------------

async function computeInvoiceSplitPricingContext(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    balanceDueKobo: number;
    requestedAmountKobo: number;
    currency: string;
    mode: "test" | "live";
    transactionKind?: SplitTransactionKind;
  },
): Promise<{
  routingMode: RoutingMode;
  billingCadence: BillingCadence;
  billingPeriodKey: string;
  subaccountCode: string | null;
  allowPartialPayments: boolean;
  convenienceFeeBps: number;
  convenienceFeeCapKobo: number;
  meloSaasTargetKobo: number;
  meloSaasRemainingKobo: number;
  breakdown: SplitPricingBreakdown;
}> {
  const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  const billingPeriodKey = buildBillingPeriodKey({
    cadence: routing.billingCadence,
    sessionId: String(args.sessionId),
    termId: String(args.termId),
  });

  const ledger = await ctx.db
    .query("studentPlatformFeeLedger")
    .withIndex("by_school_and_student_and_period", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("studentId", args.studentId)
        .eq("billingPeriodKey", billingPeriodKey),
    )
    .unique();

  const meloSaasTargetKobo = ledger?.targetKobo ?? routing.saasFeePerStudentKobo;
  const meloSaasRemainingKobo =
    ledger !== null
      ? Math.max(0, ledger.remainingKobo)
      : routing.saasFeePerStudentKobo;

  const breakdown = calculateSplitPricing({
    routingMode: routing.routingMode,
    transactionKind: args.transactionKind ?? "tuition_invoice",
    balanceDueKobo: args.balanceDueKobo,
    requestedAmountKobo: args.requestedAmountKobo,
    meloSaasRemainingKobo,
    convenienceFeeBps: routing.convenienceFeeBps,
    convenienceFeeCapKobo: routing.convenienceFeeCapKobo,
    currency: args.currency,
  });

  return {
    routingMode: routing.routingMode,
    billingCadence: routing.billingCadence,
    billingPeriodKey,
    subaccountCode: getSubaccountForMode(routing, args.mode),
    allowPartialPayments: routing.allowPartialPayments,
    convenienceFeeBps: routing.convenienceFeeBps,
    convenienceFeeCapKobo: routing.convenienceFeeCapKobo,
    meloSaasTargetKobo,
    meloSaasRemainingKobo,
    breakdown,
  };
}

export const resolveStudentSplitPricingContextInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    balanceDueKobo: v.number(),
    requestedAmountKobo: v.number(),
    currency: v.string(),
    mode: v.union(v.literal("test"), v.literal("live")),
    transactionKind: v.optional(
      v.union(
        v.literal("tuition_invoice"),
        v.literal("non_tuition"),
        v.literal("admissions"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    return await computeInvoiceSplitPricingContext(ctx, args);
  },
});

export const getInvoiceSplitPreview = query({
  args: {
    invoiceId: v.id("studentInvoices"),
    requestedAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || invoice.balanceDue <= 0) {
      return null;
    }

    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }

    const settings = await ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", invoice.schoolId))
      .unique();
    const mode = (settings?.paymentProviderMode ?? "test") as "test" | "live";

    const balanceDueKobo = nairaToKobo(invoice.balanceDue);
    const requestedAmountKobo =
      args.requestedAmount !== undefined
        ? nairaToKobo(args.requestedAmount)
        : balanceDueKobo;

    try {
      const result = await computeInvoiceSplitPricingContext(ctx, {
        schoolId: invoice.schoolId,
        studentId: invoice.studentId,
        sessionId: invoice.sessionId,
        termId: invoice.termId,
        balanceDueKobo,
        requestedAmountKobo,
        currency: invoice.currency,
        mode,
        transactionKind: "tuition_invoice",
      });
      return { ...result, error: null as string | null };
    } catch (error) {
      const fallback = await computeInvoiceSplitPricingContext(ctx, {
        schoolId: invoice.schoolId,
        studentId: invoice.studentId,
        sessionId: invoice.sessionId,
        termId: invoice.termId,
        balanceDueKobo,
        requestedAmountKobo: balanceDueKobo,
        currency: invoice.currency,
        mode,
        transactionKind: "tuition_invoice",
      });
      return {
        ...fallback,
        error: error instanceof Error ? error.message : "Invalid payment amount",
      };
    }
  },
});

/**
 * Atomically updates `studentPlatformFeeLedger` and appends a double-entry
 * `settlementLedgers` row inside the SAME Convex transaction as payment allocation.
 *
 * Handles concurrent double-payment race conditions by recording any overcollection
 * beyond `targetKobo` in `overcollectedKobo` (which automatically credits the school's
 * net Melo balance).
 */
export async function applyVerifiedSplitLedgerEffects(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId?: Id<"students">;
    sessionId?: Id<"academicSessions">;
    termId?: Id<"academicTerms">;
    transactionRef: string;
    routingMode: RoutingMode;
    transactionKind: "school_fee" | "admissions" | "saas_direct";
    billingPeriodKey?: string;
    grossAmountKobo: number;
    schoolAmountKobo: number;
    meloSaasFeeKobo: number;
    meloConvenienceFeeKobo: number;
    estimatedPaystackFeeKobo: number;
    actualPaystackFeeKobo?: number | null;
    destinationAccount?: string;
    currency: string;
    now: number;
  },
): Promise<{ duplicateSaasCreditKobo: number }> {
  let duplicateSaasCreditKobo = 0;

  if (
    args.routingMode === "mode_b_split" &&
    args.transactionKind === "school_fee" &&
    args.studentId &&
    args.sessionId &&
    args.billingPeriodKey
  ) {
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const existingLedger = await ctx.db
      .query("studentPlatformFeeLedger")
      .withIndex("by_school_and_student_and_period", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("studentId", args.studentId!)
          .eq("billingPeriodKey", args.billingPeriodKey!),
      )
      .unique();

    if (existingLedger) {
      // Idempotency guard: if this exact payment ref already updated the ledger, skip.
      if (existingLedger.lastPaymentRef !== args.transactionRef && args.meloSaasFeeKobo > 0) {
        const remainingBefore = Math.max(0, existingLedger.targetKobo - existingLedger.collectedViaSplitKobo);
        const appliedToTarget = Math.min(remainingBefore, args.meloSaasFeeKobo);
        duplicateSaasCreditKobo = Math.max(0, args.meloSaasFeeKobo - appliedToTarget);

        const nextCollected = existingLedger.collectedViaSplitKobo + appliedToTarget;
        const nextRemaining = Math.max(0, existingLedger.targetKobo - nextCollected);
        const nextOvercollected = existingLedger.overcollectedKobo + duplicateSaasCreditKobo;
        const nextStatus =
          nextRemaining === 0
            ? ("settled" as const)
            : nextCollected > 0
              ? ("partially_paid" as const)
              : ("unpaid" as const);

        await ctx.db.patch(existingLedger._id, {
          collectedViaSplitKobo: nextCollected,
          remainingKobo: nextRemaining,
          overcollectedKobo: nextOvercollected,
          status: nextStatus,
          lastPaymentRef: args.transactionRef,
          updatedAt: args.now,
        });
      }
    } else if (args.meloSaasFeeKobo > 0 || routing.saasFeePerStudentKobo > 0) {
      const targetKobo = routing.saasFeePerStudentKobo;
      const appliedToTarget = Math.min(targetKobo, args.meloSaasFeeKobo);
      duplicateSaasCreditKobo = Math.max(0, args.meloSaasFeeKobo - appliedToTarget);
      const remainingKobo = Math.max(0, targetKobo - appliedToTarget);
      const status =
        remainingKobo === 0
          ? ("settled" as const)
          : appliedToTarget > 0
            ? ("partially_paid" as const)
            : ("unpaid" as const);

      await ctx.db.insert("studentPlatformFeeLedger", {
        schoolId: args.schoolId,
        studentId: args.studentId,
        billingPeriodKey: args.billingPeriodKey,
        cadence: routing.billingCadence,
        sessionId: args.sessionId,
        termId: routing.billingCadence === "termly" ? args.termId : undefined,
        targetKobo,
        collectedViaSplitKobo: appliedToTarget,
        remainingKobo,
        overcollectedKobo: duplicateSaasCreditKobo,
        status,
        lastPaymentRef: args.transactionRef,
        createdAt: args.now,
        updatedAt: args.now,
      });
    }
  }

  // Record balanced settlement ledger row (idempotent by schoolId + transactionRef).
  const existingSettlement = await ctx.db
    .query("settlementLedgers")
    .withIndex("by_school_and_ref", (q) =>
      q.eq("schoolId", args.schoolId).eq("transactionRef", args.transactionRef),
    )
    .first();

  if (!existingSettlement) {
    const actualPaystackFeeKobo =
      args.actualPaystackFeeKobo !== undefined && args.actualPaystackFeeKobo !== null
        ? args.actualPaystackFeeKobo
        : args.estimatedPaystackFeeKobo;
    const feeVarianceKobo = actualPaystackFeeKobo - args.estimatedPaystackFeeKobo;
    const netPayoutKobo = args.schoolAmountKobo;
    const platformFeeKobo =
      args.routingMode === "mode_b_split"
        ? Math.max(0, args.grossAmountKobo - actualPaystackFeeKobo - netPayoutKobo)
        : 0;
    const recordedPaystackFeeKobo =
      args.routingMode === "mode_b_split"
        ? args.grossAmountKobo - netPayoutKobo - platformFeeKobo
        : actualPaystackFeeKobo;
    const recordedNetPayoutKobo =
      args.routingMode === "mode_b_split"
        ? netPayoutKobo
        : Math.max(0, args.grossAmountKobo - recordedPaystackFeeKobo);

    await ctx.db.insert("settlementLedgers", {
      schoolId: args.schoolId,
      transactionRef: args.transactionRef,
      routingMode: args.routingMode,
      grossAmountKobo: args.grossAmountKobo,
      paystackFeeKobo: recordedPaystackFeeKobo,
      platformFeeKobo,
      netPayoutKobo: recordedNetPayoutKobo,
      meloSaasFeeKobo: args.meloSaasFeeKobo,
      meloConvenienceFeeKobo: args.meloConvenienceFeeKobo,
      estimatedPaystackFeeKobo: args.estimatedPaystackFeeKobo,
      actualPaystackFeeKobo,
      feeVarianceKobo,
      billingPeriodKey: args.billingPeriodKey,
      studentId: args.studentId,
      transactionKind: args.transactionKind,
      duplicateSaasCreditKobo: duplicateSaasCreditKobo > 0 ? duplicateSaasCreditKobo : undefined,
      currency: args.currency,
      clearingCycle: "unavailable",
      destinationAccount: args.destinationAccount,
      status: "pending_clearing",
      createdAt: args.now,
    });
  }

  return { duplicateSaasCreditKobo };
}

/**
 * Handles verified `refund.processed` and merchant-accepted `charge.dispute.resolve` events:
 * 1. Appends an idempotent negative `settlementLegs` entry (`refund` | `dispute`).
 * 2. If a full refund/dispute reverses a payment that settled a student's Melo SaaS fee,
 *    reopens `studentPlatformFeeLedger` so SaaS receivables remain accurate.
 */
export async function applyVerifiedRefundOrDisputeToSplitLedger(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    transactionRef: string;
    kind: "refund" | "dispute";
    refundedAmountKobo: number;
    evidenceReference: string;
    now: number;
  },
): Promise<boolean> {
  const settlement = await ctx.db
    .query("settlementLedgers")
    .withIndex("by_school_and_ref", (q) =>
      q.eq("schoolId", args.schoolId).eq("transactionRef", args.transactionRef),
    )
    .first();

  if (!settlement) {
    return false;
  }

  const existingLegs = await ctx.db
    .query("settlementLegs")
    .withIndex("by_settlementId", (q) => q.eq("settlementId", settlement._id))
    .take(100);
  const alreadyRecorded = existingLegs.some(
    (leg) => leg.evidenceReference === args.evidenceReference,
  );
  if (alreadyRecorded) {
    return false;
  }

  const signedAmount = -Math.abs(args.refundedAmountKobo);
  if (signedAmount === 0) {
    return false;
  }

  await ctx.db.insert("settlementLegs", {
    schoolId: args.schoolId,
    settlementId: settlement._id,
    kind: args.kind,
    amountMinor: signedAmount,
    evidenceReference: args.evidenceReference,
    createdAt: args.now,
  });

  if (args.kind === "dispute") {
    await ctx.db.patch(settlement._id, { status: "held_dispute" });
  }

  // Reopen student's Melo SaaS fee ledger when a full refund/dispute reverses a settled payment.
  const isFullReversal = Math.abs(args.refundedAmountKobo) >= settlement.grossAmountKobo;
  const collectedSaas = settlement.meloSaasFeeKobo ?? 0;
  if (
    isFullReversal &&
    collectedSaas > 0 &&
    settlement.studentId &&
    settlement.billingPeriodKey
  ) {
    const ledger = await ctx.db
      .query("studentPlatformFeeLedger")
      .withIndex("by_school_and_student_and_period", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("studentId", settlement.studentId!)
          .eq("billingPeriodKey", settlement.billingPeriodKey!),
      )
      .unique();

    if (ledger) {
      const nextCollected = Math.max(0, ledger.collectedViaSplitKobo - collectedSaas);
      const nextRemaining = Math.max(0, ledger.targetKobo - nextCollected);
      const nextStatus =
        nextRemaining === 0
          ? ("settled" as const)
          : nextCollected > 0
            ? ("partially_paid" as const)
            : ("unpaid" as const);
      await ctx.db.patch(ledger._id, {
        collectedViaSplitKobo: nextCollected,
        remainingKobo: nextRemaining,
        status: nextStatus,
        updatedAt: args.now,
      });
    }
  }

  await recordAuditEventHelper(ctx, {
    schoolId: args.schoolId,
    actorKind: "system",
    actorEmailSnapshot: "billing-webhook@melo.internal",
    module: "commercial",
    action: `settlement.${args.kind}_reconciled`,
    targetType: "settlementLedgers",
    targetId: settlement._id,
    outcome: "success",
    safeSummary: `Recorded verified ${args.kind} leg (${signedAmount} kobo) for ${args.transactionRef}`,
    retentionClass: "permanent_statutory",
  });

  return true;
}
