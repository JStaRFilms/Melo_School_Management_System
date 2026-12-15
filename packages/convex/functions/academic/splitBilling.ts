import { paginationOptsValidator } from "convex/server";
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
import type { Doc, Id } from "../../_generated/dataModel";
import { api, internal } from "../../_generated/api";
import { isGroupPlatformOperator } from "./groups";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { recordAuditEventHelper } from "./audit";
import { findDirectMeloSettlement, matchesDirectMeloSettlement, readDirectRefundEvidence } from "./directMeloRefundEvidence";
import { getPortalStudentAccess, resolvePortalMemberships } from "./portalIdentity";
import { isBillableStudent } from "../foundation/commercialContract";
import { ledgerByKey, ledgerBySettlement, paymentRefundTotals, paymentReversal, postLedgerEntry } from "../billingLedger";
import {
  buildBillingPeriodKey,
  calculateSplitPricing,
  classifyInvoiceTransactionKind,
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
} from "../billingGateway";

import { FALLBACK_NIGERIAN_BANKS } from "../foundation/nigerianBanks";

export type ProviderMode = "test" | "live";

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
  lockedPeriodKey: string | null;
  pendingPeriodTerms: {
    billingCadence: BillingCadence;
    saasFeePerStudentKobo: number;
    scheduledAt: number;
    scheduledByEmail: string;
  } | null;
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
 * Resolves a school's active academic billing period for a given cadence.
 */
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

/**
 * Resolves a school's effective commercial routing config.
 *
 * - Explicit `schoolCommercialRouting` record always wins (Platform-controlled).
 * - If no explicit routing exists yet:
 *   - Schools that already have an active school-owned Paystack secret (`schoolPaymentProviders`)
 *     ALWAYS stay on `mode_a_direct` regardless of linked subaccounts until Platform explicitly
 *     migrates them (zero silent merchant switching).
 *   - All new schools default to `mode_b_split` with termly billing and 1% convenience fee capped at ₦500.
 * - Subaccount codes resolve strictly from an active, verified bank account record (`status === "active"`
 *   and `verifiedAt !== undefined`) so archived or edited/unverified accounts can never receive payouts.
 * - Pending period-boundary term changes (`pendingPeriodTerms`) automatically activate once the
 *   school's active academic period moves past `lockedPeriodKey`.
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
  const linkedBank = explicit?.payoutBankAccountId
    ? activeBanks.find((b) => b._id === explicit.payoutBankAccountId) ?? null
    : (activeBanks.find(
        (b) =>
          b.isDefault &&
          Boolean(b.verifiedAt) &&
          Boolean(b.paystackTestSubaccountCode || b.paystackLiveSubaccountCode),
      ) ??
        activeBanks.find(
          (b) =>
            Boolean(b.verifiedAt) &&
            Boolean(b.paystackTestSubaccountCode || b.paystackLiveSubaccountCode),
        ) ??
        activeBanks.find((b) => b.isDefault) ??
        null);

  const bankIsVerified = Boolean(linkedBank && linkedBank.status === "active" && linkedBank.verifiedAt);
  const testSubaccountCode = bankIsVerified
    ? (linkedBank?.paystackTestSubaccountCode ?? null)
    : null;
  const liveSubaccountCode = bankIsVerified
    ? (linkedBank?.paystackLiveSubaccountCode ?? null)
    : null;

  if (explicit) {
    let billingCadence: BillingCadence = explicit.billingCadence;
    let saasFeePerStudentKobo = explicit.saasFeePerStudentKobo;
    let pendingPeriodTerms = explicit.pendingPeriodTerms ?? null;
    let lockedPeriodKey = explicit.lockedPeriodKey ?? null;

    if (explicit.pendingPeriodTerms && explicit.lockedPeriodKey) {
      const currentLockedCadencePeriod = await resolveActiveBillingPeriod(
        ctx,
        schoolId,
        explicit.billingCadence,
      );
      if (
        currentLockedCadencePeriod.billingPeriodKey &&
        currentLockedCadencePeriod.billingPeriodKey !== explicit.lockedPeriodKey
      ) {
        billingCadence = explicit.pendingPeriodTerms.billingCadence;
        saasFeePerStudentKobo = explicit.pendingPeriodTerms.saasFeePerStudentKobo;
        pendingPeriodTerms = null;
        lockedPeriodKey = null;
      }
    }

    return {
      schoolId,
      routingMode: explicit.routingMode,
      isExplicitConfig: true,
      billingCadence,
      saasFeePerStudentKobo,
      convenienceFeeBps: explicit.convenienceFeeBps,
      convenienceFeeCapKobo: explicit.convenienceFeeCapKobo,
      allowPartialPayments: explicit.allowPartialPayments,
      testSubaccountCode,
      liveSubaccountCode,
      payoutBankAccountId: linkedBank?._id ?? null,
      lockedPeriodKey,
      pendingPeriodTerms,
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
  // Preserve legacy school-owned Paystack routing regardless of linked bank subaccounts
  // until Platform explicitly assigns Mode B.
  const defaultRoutingMode: RoutingMode = hasLegacySchoolOwnedPaystack
    ? "mode_a_direct"
    : "mode_b_split";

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
    lockedPeriodKey: null,
    pendingPeriodTerms: null,
    meloBankDetails: null,
    updatedAt: null,
    updatedByEmail: null,
  };
}

export function getSubaccountForMode(
  routing: Pick<EffectiveSchoolRouting, "testSubaccountCode" | "liveSubaccountCode">,
  mode: ProviderMode,
): string | null {
  return mode === "live" ? routing.liveSubaccountCode : routing.testSubaccountCode;
}

/**
 * Counts active billable students for a single school, preloading classes once
 * to halve read amplification and returning a clear truncation indicator if > cap.
 */
async function countActiveBillableStudents(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
  maxStudents = 1000,
  maxClasses = 250,
): Promise<{ count: number; excludedCount: number; truncated: boolean }> {
  const [students, classes] = await Promise.all([
    ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(maxStudents + 1),
    ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(maxClasses + 1),
  ]);
  const truncated = students.length > maxStudents || classes.length > maxClasses;
  const rows = students.slice(0, maxStudents);
  const classRows = classes.slice(0, maxClasses);
  const activeClassIds = new Set<Id<"classes">>(
    classRows
      .filter((c) => c.schoolId === schoolId && !c.isArchived)
      .map((c) => c._id),
  );
  const seen = new Set<Id<"users">>();
  let count = 0;

  for (const student of rows) {
    if (!activeClassIds.has(student.classId)) continue;
    const user = await ctx.db.get(student.userId);
    if (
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

// Snapshots made before this version may have excluded active legacy enrollments.
const BILLABLE_ROSTER_VERSION = 1;

function currentBillableSnapshotCount(aggregate: Doc<"schoolReceivablesPeriodAggregates"> | null) {
  // Recheck empty snapshots: students may have enrolled since they were written.
  return aggregate?.billableRosterVersion === BILLABLE_ROSTER_VERSION
    ? aggregate.billableStudentCount || null
    : null;
}

function aggregateHasVerifiedActivity(
  agg: Doc<"schoolReceivablesPeriodAggregates"> | null,
): boolean {
  if (!agg) return false;
  return (
    agg.autoCollectedSplitsKobo > 0 ||
    agg.overcollectedCreditKobo > 0 ||
    agg.directPaymentsPaidKobo > 0 ||
    agg.settledStudentCount > 0 ||
    agg.partiallySettledStudentCount > 0
  );
}

/**
 * Computes a complete receivables baseline for `(schoolId, billingPeriodKey, providerMode)` directly
 * from `studentPlatformFeeLedger`, `settlementLedgers`, and `platformSchoolPayments`.
 * Used both as a fallback when no aggregate row exists yet (pre-aggregate historical data) and to
 * seed a brand-new `schoolReceivablesPeriodAggregates` row on its first write without dropping history.
 */
async function computePeriodAggregateBaseline(
  ctx: QueryCtx | MutationCtx,
  args: {
    schoolId: Id<"schools">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
  },
): Promise<{
  complete: boolean;
  autoCollectedSplitsKobo: number;
  overcollectedCreditKobo: number;
  settledStudentCount: number;
  partiallySettledStudentCount: number;
  convenienceMarginKobo: number;
  paystackFeeVarianceKobo: number;
  directPaymentsPaidKobo: number;
}> {
  const CAP = 1000;
  const [modeLedgers, legacyLedgers, settlements, periodPaidPayments, unscopedPaidPayments] =
    await Promise.all([
      ctx.db
        .query("studentPlatformFeeLedger")
        .withIndex("by_school_and_period_and_mode", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("billingPeriodKey", args.billingPeriodKey)
            .eq("providerMode", args.providerMode),
        )
        .take(CAP + 1),
      args.providerMode === "test"
        ? ctx.db
            .query("studentPlatformFeeLedger")
            .withIndex("by_school_and_period", (q) =>
              q.eq("schoolId", args.schoolId).eq("billingPeriodKey", args.billingPeriodKey),
            )
            .take(CAP + 1)
        : Promise.resolve([] as Doc<"studentPlatformFeeLedger">[]),
      ctx.db
        .query("settlementLedgers")
        .withIndex("by_school_and_period", (q) =>
          q.eq("schoolId", args.schoolId).eq("billingPeriodKey", args.billingPeriodKey),
        )
        .take(CAP + 1),
      ctx.db
        .query("platformSchoolPayments")
        .withIndex("by_school_and_status_and_period", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("status", "paid")
            .eq("billingPeriodKey", args.billingPeriodKey),
        )
        .take(CAP + 1),
      ctx.db
        .query("platformSchoolPayments")
        .withIndex("by_school_and_status_and_period", (q) =>
          q
            .eq("schoolId", args.schoolId)
            .eq("status", "paid")
            .eq("billingPeriodKey", undefined),
        )
        .take(CAP + 1),
    ]);

  const complete =
    modeLedgers.length <= CAP &&
    legacyLedgers.length <= CAP &&
    settlements.length <= CAP &&
    periodPaidPayments.length <= CAP &&
    unscopedPaidPayments.length <= CAP;

  const seenLedgerIds = new Set<string>();
  const periodLedgers: Doc<"studentPlatformFeeLedger">[] = [];
  for (const row of modeLedgers.slice(0, CAP)) {
    seenLedgerIds.add(String(row._id));
    periodLedgers.push(row);
  }
  for (const row of legacyLedgers.slice(0, CAP)) {
    if (row.providerMode === undefined && !seenLedgerIds.has(String(row._id))) {
      seenLedgerIds.add(String(row._id));
      periodLedgers.push(row);
    }
  }

  let autoCollectedSplitsKobo = 0;
  let overcollectedCreditKobo = 0;
  let settledStudentCount = 0;
  let partiallySettledStudentCount = 0;
  for (const row of periodLedgers) {
    autoCollectedSplitsKobo += row.collectedViaSplitKobo;
    overcollectedCreditKobo += row.overcollectedKobo;
    if (row.status === "settled") settledStudentCount += 1;
    else if (row.status === "partially_paid") partiallySettledStudentCount += 1;
  }

  let convenienceMarginKobo = 0;
  let paystackFeeVarianceKobo = 0;
  for (const row of settlements.slice(0, CAP)) {
    const rowMode: ProviderMode = row.providerMode ?? "test";
    if (rowMode !== args.providerMode) continue;
    // Attribute settlements strictly to their persisted billingPeriodKey so rollover never
    // carries prior periods' admissions margin or fee variance into a new period.
    if (row.billingPeriodKey !== args.billingPeriodKey) continue;
    convenienceMarginKobo += row.meloConvenienceFeeKobo ?? 0;
    if (row.routingMode === "mode_b_split" && row.feeVarianceKobo !== undefined) {
      paystackFeeVarianceKobo += row.feeVarianceKobo;
    }
  }

  let directPaymentsPaidKobo = 0;
  for (const payment of [
    ...periodPaidPayments.slice(0, CAP),
    ...unscopedPaidPayments.slice(0, CAP),
  ]) {
    if (!directPaymentMatchesScope(payment, args.providerMode, args.billingPeriodKey)) continue;
    directPaymentsPaidKobo += Math.max(0, payment.amountKobo - (payment.refundedAmountKobo ?? 0));
  }

  return {
    complete,
    autoCollectedSplitsKobo,
    overcollectedCreditKobo,
    settledStudentCount,
    partiallySettledStudentCount,
    convenienceMarginKobo,
    paystackFeeVarianceKobo,
    directPaymentsPaidKobo,
  };
}

/**
 * Atomically maintains the per-(school, billingPeriodKey, providerMode) receivables aggregate
 * so school statements and Platform receivables summaries read O(1) complete balances without
 * truncating at 100 direct payments or 1,000 student ledger rows.
 *
 * On first creation (`!existing`), seeds totals from `computePeriodAggregateBaseline` (which
 * already observes all prior records and any writes committed earlier in the current transaction)
 * so pre-existing split credits and paid direct transfers are never dropped.
 */
async function upsertPeriodAggregateDelta(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
    cadence: BillingCadence;
    saasFeePerStudentKobo: number;
    now: number;
    autoCollectedSplitsDelta?: number;
    overcollectedCreditDelta?: number;
    settledStudentCountDelta?: number;
    partiallySettledStudentCountDelta?: number;
    convenienceMarginDelta?: number;
    paystackFeeVarianceDelta?: number;
    directPaymentsPaidDelta?: number;
    refreshBillableSnapshot?: boolean;
  },
): Promise<Doc<"schoolReceivablesPeriodAggregates"> | null> {
  const existing = await ctx.db
    .query("schoolReceivablesPeriodAggregates")
    .withIndex("by_school_and_period_and_mode", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("billingPeriodKey", args.billingPeriodKey)
        .eq("providerMode", args.providerMode),
    )
    .unique();

  const activePeriod = await resolveActiveBillingPeriod(ctx, args.schoolId, args.cadence);
  const isActivePeriod = activePeriod.billingPeriodKey === args.billingPeriodKey;
  // Restrict live roster snapshots strictly to the active period so writes against a
  // historical period never overwrite or fabricate its historical roster count.
  const shouldRefreshBillable =
    isActivePeriod &&
    (args.refreshBillableSnapshot === true || currentBillableSnapshotCount(existing) === null);
  const billableSnapshot = shouldRefreshBillable
    ? await countActiveBillableStudents(ctx, args.schoolId)
    : null;
  const completeBillablePatch =
    billableSnapshot && !billableSnapshot.truncated
      ? {
          billableStudentCount: billableSnapshot.count,
          excludedStudentCount: billableSnapshot.excludedCount,
          billableRosterVersion: BILLABLE_ROSTER_VERSION,
        }
      : billableSnapshot?.truncated
        ? {
            billableStudentCount: undefined,
            excludedStudentCount: undefined,
            billableRosterVersion: undefined,
          }
        : {};

  if (existing) {
    const wasUnlocked = !aggregateHasVerifiedActivity(existing);
    const patch = {
      ...(wasUnlocked
        ? {
            cadence: args.cadence,
            saasFeePerStudentKobo: args.saasFeePerStudentKobo,
          }
        : {}),
      autoCollectedSplitsKobo: Math.max(
        0,
        existing.autoCollectedSplitsKobo + (args.autoCollectedSplitsDelta ?? 0),
      ),
      overcollectedCreditKobo: Math.max(
        0,
        existing.overcollectedCreditKobo + (args.overcollectedCreditDelta ?? 0),
      ),
      settledStudentCount: Math.max(
        0,
        existing.settledStudentCount + (args.settledStudentCountDelta ?? 0),
      ),
      partiallySettledStudentCount: Math.max(
        0,
        existing.partiallySettledStudentCount + (args.partiallySettledStudentCountDelta ?? 0),
      ),
      convenienceMarginKobo:
        existing.convenienceMarginKobo + (args.convenienceMarginDelta ?? 0),
      paystackFeeVarianceKobo:
        existing.paystackFeeVarianceKobo + (args.paystackFeeVarianceDelta ?? 0),
      directPaymentsPaidKobo: Math.max(
        0,
        existing.directPaymentsPaidKobo + (args.directPaymentsPaidDelta ?? 0),
      ),
      ...completeBillablePatch,
      updatedAt: args.now,
    };
    await ctx.db.patch(existing._id, patch);
    return { ...existing, ...patch };
  }

  // Seed brand-new aggregate from full committed state ONLY when the baseline scan is complete
  // so a truncated baseline is never persisted as an authoritative aggregate.
  const baseline = await computePeriodAggregateBaseline(ctx, {
    schoolId: args.schoolId,
    billingPeriodKey: args.billingPeriodKey,
    providerMode: args.providerMode,
  });
  if (!baseline.complete) {
    return null;
  }

  const inserted = {
    schoolId: args.schoolId,
    billingPeriodKey: args.billingPeriodKey,
    providerMode: args.providerMode,
    cadence: args.cadence,
    saasFeePerStudentKobo: args.saasFeePerStudentKobo,
    ...(billableSnapshot && !billableSnapshot.truncated
      ? {
          billableStudentCount: billableSnapshot.count,
          excludedStudentCount: billableSnapshot.excludedCount,
          billableRosterVersion: BILLABLE_ROSTER_VERSION,
        }
      : {}),
    autoCollectedSplitsKobo: baseline.autoCollectedSplitsKobo,
    overcollectedCreditKobo: baseline.overcollectedCreditKobo,
    settledStudentCount: baseline.settledStudentCount,
    partiallySettledStudentCount: baseline.partiallySettledStudentCount,
    convenienceMarginKobo: baseline.convenienceMarginKobo,
    paystackFeeVarianceKobo: baseline.paystackFeeVarianceKobo,
    directPaymentsPaidKobo: baseline.directPaymentsPaidKobo,
    updatedAt: args.now,
  };
  const id = await ctx.db.insert("schoolReceivablesPeriodAggregates", inserted);
  return { _id: id, _creationTime: args.now, ...inserted };
}

/**
 * Helper to resolve effective period terms (cadence & per-student rate) consistently across
 * pricing, settlement, and receivables statements. An aggregate's `saasFeePerStudentKobo`
 * locks the period rate only once that aggregate has verified SaaS activity; unlocked aggregates
 * defer to current routing so immediate rate changes apply cleanly across both modes.
 */
async function resolvePeriodAggregateAndRate(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    billingPeriodKey: string | null;
    providerMode: ProviderMode;
    routing: EffectiveSchoolRouting;
  },
) {
  if (!args.billingPeriodKey) {
    return {
      aggregate: null as Doc<"schoolReceivablesPeriodAggregates"> | null,
      effectiveRateKobo: args.routing.saasFeePerStudentKobo,
    };
  }
  const aggregate = await ctx.db
    .query("schoolReceivablesPeriodAggregates")
    .withIndex("by_school_and_period_and_mode", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("billingPeriodKey", args.billingPeriodKey!)
        .eq("providerMode", args.providerMode),
    )
    .unique();
  return {
    aggregate,
    effectiveRateKobo:
      aggregate && aggregateHasVerifiedActivity(aggregate)
        ? aggregate.saasFeePerStudentKobo
        : args.routing.saasFeePerStudentKobo,
  };
}

/**
 * Returns whether a direct payment row applies to the given `(activeMode, billingPeriodKey)`.
 * - Paystack direct payments apply strictly to their matching `providerMode` (`test` vs `live`).
 * - Verified manual `bank_transfer` credits default to `"live"` receivables so test checkouts
 *   and live manual transfers stay strictly isolated.
 */
function directPaymentMatchesScope(
  payment: Doc<"platformSchoolPayments">,
  activeMode: ProviderMode,
  billingPeriodKey: string | null,
): boolean {
  const effectiveMode: ProviderMode =
    payment.provider === "bank_transfer"
      ? (payment.providerMode ?? "live")
      : (payment.providerMode ?? "test");
  if (effectiveMode !== activeMode) return false;
  if (!billingPeriodKey) return true;
  return !payment.billingPeriodKey || payment.billingPeriodKey === billingPeriodKey;
}

async function resolveRequestedBillingPeriod(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
  requestedPeriodKey: string,
  activePeriod: {
    sessionId: Id<"academicSessions"> | null;
    termId: Id<"academicTerms"> | null;
    billingPeriodKey: string | null;
    periodLabel: string;
  },
): Promise<{
  supported: boolean;
  billingPeriodKey: string;
  periodLabel: string;
}> {
  if (activePeriod.billingPeriodKey && requestedPeriodKey === activePeriod.billingPeriodKey) {
    return {
      supported: true,
      billingPeriodKey: requestedPeriodKey,
      periodLabel: activePeriod.periodLabel,
    };
  }

  if (requestedPeriodKey.startsWith("term:")) {
    const rawTermId = requestedPeriodKey.slice("term:".length);
    const terms = await ctx.db
      .query("academicTerms")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(100);
    const match = terms.find((t) => String(t._id) === rawTermId);
    if (match) {
      const session = await ctx.db.get(match.sessionId);
      return {
        supported: true,
        billingPeriodKey: requestedPeriodKey,
        periodLabel: session ? `${match.name} · ${session.name}` : match.name,
      };
    }
  } else if (requestedPeriodKey.startsWith("session:")) {
    const rawSessionId = requestedPeriodKey.slice("session:".length);
    const sessions = await ctx.db
      .query("academicSessions")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .take(50);
    const match = sessions.find((s) => String(s._id) === rawSessionId);
    if (match) {
      return {
        supported: true,
        billingPeriodKey: requestedPeriodKey,
        periodLabel: `${match.name} (Annual)`,
      };
    }
  }

  // Also allow periods with existing persisted aggregates or ledgers for this school.
  const existingLedger = await ctx.db
    .query("studentPlatformFeeLedger")
    .withIndex("by_school_and_period", (q) =>
      q.eq("schoolId", schoolId).eq("billingPeriodKey", requestedPeriodKey),
    )
    .first();
  if (existingLedger) {
    return { supported: true, billingPeriodKey: requestedPeriodKey, periodLabel: requestedPeriodKey };
  }

  return { supported: false, billingPeriodKey: requestedPeriodKey, periodLabel: requestedPeriodKey };
}

async function computeSchoolReceivablesMetrics(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  options?: {
    modeOverride?: ProviderMode;
    billingPeriodKeyOverride?: string;
    periodLabelOverride?: string;
    includeRecentPayments?: boolean;
  },
) {
  const [routing, settings] = await Promise.all([
    resolveEffectiveSchoolRouting(ctx, schoolId),
    ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
      .unique(),
  ]);
  const activeMode: ProviderMode =
    options?.modeOverride ?? ((settings?.paymentProviderMode ?? "test") as ProviderMode);
  const activePeriod = await resolveActiveBillingPeriod(ctx, schoolId, routing.billingCadence);
  const period =
    options?.billingPeriodKeyOverride !== undefined
      ? {
          ...activePeriod,
          billingPeriodKey: options.billingPeriodKeyOverride,
          periodLabel: options.periodLabelOverride ?? options.billingPeriodKeyOverride,
        }
      : activePeriod;

  const { aggregate, effectiveRateKobo } = await resolvePeriodAggregateAndRate(ctx, {
    schoolId,
    billingPeriodKey: period.billingPeriodKey,
    providerMode: activeMode,
    routing,
  });

  // Fallback to baseline ledger/payment totals when no aggregate exists yet (never drop prior credits).
  const baseline =
    !aggregate && period.billingPeriodKey
      ? await computePeriodAggregateBaseline(ctx, {
          schoolId,
          billingPeriodKey: period.billingPeriodKey,
          providerMode: activeMode,
        })
      : null;
  const totalsSource =
    aggregate ??
    baseline ?? {
      complete: true,
      autoCollectedSplitsKobo: 0,
      overcollectedCreditKobo: 0,
      settledStudentCount: 0,
      partiallySettledStudentCount: 0,
      convenienceMarginKobo: 0,
      paystackFeeVarianceKobo: 0,
      directPaymentsPaidKobo: 0,
    };

  const isHistoricalPeriod = Boolean(
    options?.billingPeriodKeyOverride &&
      options.billingPeriodKeyOverride !== activePeriod.billingPeriodKey,
  );

  // For historical periods, ONLY use the period's saved roster snapshot; never substitute today's live roster.
  const historicalRosterUnavailable =
    isHistoricalPeriod && aggregate?.billableStudentCount === undefined;
  const billable = historicalRosterUnavailable
    ? { count: 0, excludedCount: 0, truncated: true }
    : isHistoricalPeriod && aggregate?.billableStudentCount !== undefined
      ? {
          count: aggregate.billableStudentCount,
          excludedCount: aggregate.excludedStudentCount ?? 0,
          truncated: false,
        }
      : await countActiveBillableStudents(ctx, schoolId);

  const balanceComplete =
    !historicalRosterUnavailable &&
    !billable.truncated &&
    (aggregate !== null || (baseline?.complete ?? true));

  const recentPayments =
    options?.includeRecentPayments === false
      ? []
      : (
          await ctx.db
            .query("platformSchoolPayments")
            .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
            .order("desc")
            .take(50)
        )
          .filter((p) => directPaymentMatchesScope(p, activeMode, period.billingPeriodKey))
          .slice(0, 25);

  const expectedSaasKobo = billable.count * effectiveRateKobo;
  const autoCollectedSplitsKobo = totalsSource.autoCollectedSplitsKobo;
  const overcollectedCreditKobo = totalsSource.overcollectedCreditKobo;
  const settledStudentCount = totalsSource.settledStudentCount;
  const partiallySettledStudentCount = totalsSource.partiallySettledStudentCount;
  const convenienceMarginKobo = totalsSource.convenienceMarginKobo;
  const paystackFeeVarianceKobo = totalsSource.paystackFeeVarianceKobo;
  const directPaymentsPaidKobo = totalsSource.directPaymentsPaidKobo;

  const offlineOrUnpaidStudentCount = Math.max(
    0,
    billable.count - settledStudentCount - partiallySettledStudentCount,
  );

  const netBalanceOwedKobo = Math.max(
    0,
    expectedSaasKobo -
      autoCollectedSplitsKobo -
      overcollectedCreditKobo -
      directPaymentsPaidKobo,
  );

  return {
    routing: {
      ...routing,
      saasFeePerStudentKobo: effectiveRateKobo,
    },
    period,
    activeMode,
    activeBillableStudents: billable.count,
    excludedStudents: billable.excludedCount,
    rosterTruncated: billable.truncated,
    balanceComplete,
    historicalRosterUnavailable,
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
    recentPayments,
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
    const activeMode = (settings?.paymentProviderMode ?? "test") as ProviderMode;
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

    const currentEffective = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const currentPeriod = await resolveActiveBillingPeriod(
      ctx,
      args.schoolId,
      currentEffective.billingCadence,
    );

    // Check whether the current active billing period already has verified SaaS activity.
    // If so, cadence and per-student rate changes take effect at the next billing-period boundary
    // so mid-period statements, pricing, and already-settled students never diverge.
    let hasActivePeriodActivity = false;
    if (currentPeriod.billingPeriodKey) {
      const [existingLedgerRow, testAgg, liveAgg] = await Promise.all([
        ctx.db
          .query("studentPlatformFeeLedger")
          .withIndex("by_school_and_period", (q) =>
            q.eq("schoolId", args.schoolId).eq("billingPeriodKey", currentPeriod.billingPeriodKey!),
          )
          .first(),
        ctx.db
          .query("schoolReceivablesPeriodAggregates")
          .withIndex("by_school_and_period_and_mode", (q) =>
            q
              .eq("schoolId", args.schoolId)
              .eq("billingPeriodKey", currentPeriod.billingPeriodKey!)
              .eq("providerMode", "test"),
          )
          .unique(),
        ctx.db
          .query("schoolReceivablesPeriodAggregates")
          .withIndex("by_school_and_period_and_mode", (q) =>
            q
              .eq("schoolId", args.schoolId)
              .eq("billingPeriodKey", currentPeriod.billingPeriodKey!)
              .eq("providerMode", "live"),
          )
          .unique(),
      ]);
      hasActivePeriodActivity = Boolean(
        existingLedgerRow ||
          (testAgg && (testAgg.autoCollectedSplitsKobo > 0 || testAgg.directPaymentsPaidKobo > 0)) ||
          (liveAgg && (liveAgg.autoCollectedSplitsKobo > 0 || liveAgg.directPaymentsPaidKobo > 0)),
      );
    }

    const termsChanging =
      args.billingCadence !== currentEffective.billingCadence ||
      args.saasFeePerStudentKobo !== currentEffective.saasFeePerStudentKobo;
    const deferTermsToNextPeriod = Boolean(
      hasActivePeriodActivity && termsChanging && currentPeriod.billingPeriodKey,
    );

    const preserveExistingPending = Boolean(
      !termsChanging &&
        existing?.pendingPeriodTerms &&
        existing.lockedPeriodKey &&
        existing.lockedPeriodKey === currentPeriod.billingPeriodKey,
    );

    const appliedCadence: BillingCadence = deferTermsToNextPeriod
      ? currentEffective.billingCadence
      : args.billingCadence;
    const appliedSaasFeeKobo = deferTermsToNextPeriod
      ? currentEffective.saasFeePerStudentKobo
      : args.saasFeePerStudentKobo;
    const lockedPeriodKey = deferTermsToNextPeriod
      ? currentPeriod.billingPeriodKey!
      : preserveExistingPending
        ? existing!.lockedPeriodKey
        : undefined;
    const pendingPeriodTerms = deferTermsToNextPeriod
      ? {
          billingCadence: args.billingCadence,
          saasFeePerStudentKobo: args.saasFeePerStudentKobo,
          scheduledAt: now,
          scheduledByEmail: actorEmail,
        }
      : preserveExistingPending
        ? existing!.pendingPeriodTerms
        : undefined;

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
        billingCadence: appliedCadence,
        saasFeePerStudentKobo: appliedSaasFeeKobo,
        convenienceFeeBps: args.convenienceFeeBps,
        convenienceFeeCapKobo: args.convenienceFeeCapKobo,
        allowPartialPayments: args.allowPartialPayments,
        lockedPeriodKey,
        pendingPeriodTerms,
        meloBankDetails,
        updatedByEmail: actorEmail,
        updatedAt: now,
      });
      recordId = existing._id;
    } else {
      recordId = await ctx.db.insert("schoolCommercialRouting", {
        schoolId: args.schoolId,
        routingMode: args.routingMode,
        billingCadence: appliedCadence,
        saasFeePerStudentKobo: appliedSaasFeeKobo,
        convenienceFeeBps: args.convenienceFeeBps,
        convenienceFeeCapKobo: args.convenienceFeeCapKobo,
        allowPartialPayments: args.allowPartialPayments,
        lockedPeriodKey,
        pendingPeriodTerms,
        meloBankDetails,
        updatedByEmail: actorEmail,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Seed/refresh period aggregate billable snapshot and sync unlocked terms across BOTH modes
    // so switching between test and live never inherits a stale rate from an unlocked aggregate.
    const activePeriodForApplied = await resolveActiveBillingPeriod(
      ctx,
      args.schoolId,
      appliedCadence,
    );
    if (activePeriodForApplied.billingPeriodKey) {
      const settings = await ctx.db
        .query("schoolBillingSettings")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .unique();
      const activeMode = (settings?.paymentProviderMode ?? "test") as ProviderMode;
      if (!hasActivePeriodActivity) {
        for (const modeToSync of ["test", "live"] as const) {
          const existingModeAgg = await ctx.db
            .query("schoolReceivablesPeriodAggregates")
            .withIndex("by_school_and_period_and_mode", (q) =>
              q
                .eq("schoolId", args.schoolId)
                .eq("billingPeriodKey", activePeriodForApplied.billingPeriodKey!)
                .eq("providerMode", modeToSync),
            )
            .unique();
          if (existingModeAgg && !aggregateHasVerifiedActivity(existingModeAgg)) {
            await ctx.db.patch(existingModeAgg._id, {
              cadence: appliedCadence,
              saasFeePerStudentKobo: appliedSaasFeeKobo,
              updatedAt: now,
            });
          }
        }
      }
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: activePeriodForApplied.billingPeriodKey,
        providerMode: activeMode,
        cadence: appliedCadence,
        saasFeePerStudentKobo: appliedSaasFeeKobo,
        now,
        refreshBillableSnapshot: true,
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
      safeSummary: deferTermsToNextPeriod
        ? `Updated routing to ${args.routingMode}; scheduled ${args.billingCadence} (₦${(
            args.saasFeePerStudentKobo / 100
          ).toLocaleString()}/student) for next billing period`
        : `Updated commercial routing to ${args.routingMode} (${appliedCadence}, ₦${(
            appliedSaasFeeKobo / 100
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
  args: {
    schoolId: v.id("schools"),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    paymentReference: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await isGroupPlatformOperator(ctx);
    if (!platform) {
      await requireCapability(ctx, args.schoolId, "finance.reports.view");
    }
    const [statement, exactPayment] = await Promise.all([
      computeSchoolReceivablesMetrics(ctx, args.schoolId, {
        modeOverride: args.providerMode,
        includeRecentPayments: true,
      }),
      args.paymentReference ? readSchoolMeloCheckout(ctx, args.schoolId, args.paymentReference) : undefined,
    ]);
    return { ...statement, exactPayment };
  },
});

type ExactMeloPayment = {
  reference: string;
  amountKobo: number;
  providerMode: ProviderMode;
  billingPeriodKey: string | null;
  recordedStatus: Doc<"platformSchoolPayments">["status"];
};

async function readSchoolMeloCheckout(ctx: QueryCtx, schoolId: Id<"schools">, reference: string): Promise<ExactMeloPayment | null> {
  if (!/^melo_[a-f0-9]{32}$/.test(reference)) return null;
  const viewer = await ctx.runQuery(api.functions.auth.getViewerContext, { capability: "finance.reports.view" });
  if (!viewer?.isSchoolAdmin || viewer.schoolId !== schoolId) return null;
  const matches = await ctx.db.query("platformSchoolPayments").withIndex("by_reference", q => q.eq("reference", reference)).take(2);
  const payment = matches[0];
  if (matches.length !== 1 || payment.schoolId !== schoolId || payment.provider !== "paystack" || payment.currency !== "NGN") return null;
  return { reference: payment.reference, amountKobo: payment.amountKobo, providerMode: payment.providerMode ?? "test",
    billingPeriodKey: payment.billingPeriodKey ?? null, recordedStatus: payment.status };
}

export const getPlatformReceivablesSummary = query({
  args: {
    limit: v.optional(v.number()),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
  },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    // Cap schools per summary call and read from per-period aggregates (O(1) per school)
    // so Platform summary never approaches Convex's 4,096 index-range transaction limit.
    const limit = Math.min(Math.max(args.limit ?? 25, 1), 50);
    const schools = await ctx.db.query("schools").order("desc").take(limit);
    const activeSchools = schools.filter((s) => s.status === "active");

    const rows = await readReceivablesSummaryRows(ctx, activeSchools, args.providerMode);
    const totals = rows.reduce(
      (acc, row) => ({
        expectedSaasKobo: acc.expectedSaasKobo + (row.expectedSaasKobo ?? 0),
        autoCollectedSplitsKobo: acc.autoCollectedSplitsKobo + row.autoCollectedSplitsKobo,
        convenienceMarginKobo: acc.convenienceMarginKobo + row.convenienceMarginKobo,
        paystackFeeVarianceKobo: acc.paystackFeeVarianceKobo + row.paystackFeeVarianceKobo,
        directPaymentsPaidKobo: acc.directPaymentsPaidKobo + row.directPaymentsPaidKobo,
        netBalanceOwedKobo: acc.netBalanceOwedKobo + (row.netBalanceOwedKobo ?? 0),
        incompleteSchoolCount: acc.incompleteSchoolCount + (row.rosterCountComplete ? 0 : 1),
      }),
      {
        expectedSaasKobo: 0,
        autoCollectedSplitsKobo: 0,
        convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0,
        netBalanceOwedKobo: 0,
        incompleteSchoolCount: 0,
      },
    );

    return { rows, totals };
  },
});

async function readReceivablesSummaryRows(
  ctx: QueryCtx,
  schools: Doc<"schools">[],
  providerMode?: ProviderMode,
  rosterScan = { total: 300, perSchool: 100 },
) {
  let rosterScanBudgetRemaining = rosterScan.total;
  const rows = [];
  for (const school of schools) {
    const [routing, settings] = await Promise.all([
      resolveEffectiveSchoolRouting(ctx, school._id),
      ctx.db
        .query("schoolBillingSettings")
        .withIndex("by_school", (q) => q.eq("schoolId", school._id))
        .unique(),
    ]);
    const activeMode: ProviderMode =
      providerMode ?? ((settings?.paymentProviderMode ?? "test") as ProviderMode);
    const period = await resolveActiveBillingPeriod(ctx, school._id, routing.billingCadence);
    const { aggregate, effectiveRateKobo } = await resolvePeriodAggregateAndRate(ctx, {
      schoolId: school._id,
      billingPeriodKey: period.billingPeriodKey,
      providerMode: activeMode,
      routing,
    });

    let billableCount = currentBillableSnapshotCount(aggregate);
    if (billableCount === null && rosterScanBudgetRemaining > 0) {
      const cap = Math.min(rosterScan.perSchool, rosterScanBudgetRemaining);
      const counted = await countActiveBillableStudents(ctx, school._id, cap);
      rosterScanBudgetRemaining -= counted.count + counted.excludedCount;
      if (!counted.truncated) billableCount = counted.count;
    }

    const baseline =
      !aggregate && period.billingPeriodKey
        ? await computePeriodAggregateBaseline(ctx, {
            schoolId: school._id,
            billingPeriodKey: period.billingPeriodKey,
            providerMode: activeMode,
          })
        : null;
    const totalsSource =
      aggregate ??
      baseline ?? {
        complete: true,
        autoCollectedSplitsKobo: 0,
        overcollectedCreditKobo: 0,
        settledStudentCount: 0,
        partiallySettledStudentCount: 0,
        convenienceMarginKobo: 0,
        paystackFeeVarianceKobo: 0,
        directPaymentsPaidKobo: 0,
      };
    const balanceComplete =
      billableCount !== null && (aggregate !== null || (baseline?.complete ?? true));

    const autoCollectedSplitsKobo = totalsSource.autoCollectedSplitsKobo;
    const overcollectedCreditKobo = totalsSource.overcollectedCreditKobo;
    const convenienceMarginKobo = totalsSource.convenienceMarginKobo;
    const paystackFeeVarianceKobo = totalsSource.paystackFeeVarianceKobo;
    const directPaymentsPaidKobo = totalsSource.directPaymentsPaidKobo;
    const expectedSaasKobo =
      balanceComplete && billableCount !== null ? billableCount * effectiveRateKobo : null;
    const netBalanceOwedKobo =
      expectedSaasKobo !== null
        ? Math.max(
            0,
            expectedSaasKobo -
              autoCollectedSplitsKobo -
              overcollectedCreditKobo -
              directPaymentsPaidKobo,
          )
        : null;

    rows.push({
      schoolId: school._id,
      schoolName: school.name,
      schoolSlug: school.slug,
      routingMode: routing.routingMode,
      billingCadence: routing.billingCadence,
      saasFeePerStudentKobo: effectiveRateKobo,
      activeMode,
      periodLabel: period.periodLabel,
      billingPeriodKey: period.billingPeriodKey,
      activeBillableStudents: balanceComplete ? billableCount : null,
      rosterCountComplete: balanceComplete,
      expectedSaasKobo,
      autoCollectedSplitsKobo,
      overcollectedCreditKobo,
      convenienceMarginKobo,
      paystackFeeVarianceKobo,
      directPaymentsPaidKobo,
      netBalanceOwedKobo,
      hasLiveSubaccount: Boolean(routing.liveSubaccountCode),
      hasTestSubaccount: Boolean(routing.testSubaccountCode),
    });
  }

  return rows;
}

export const getPlatformRevenueOverviewPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    const schools = await ctx.db.query("schools")
      .withIndex("by_status", q => q.eq("status", "active"))
      .order("desc")
      // Schools without aggregates can each read up to five bounded payment ranges.
      .paginate({ ...paginationOpts, numItems: Math.min(Math.max(paginationOpts.numItems, 1), 5), maximumRowsRead: 5 });
    const rows = await readReceivablesSummaryRows(ctx, schools.page, undefined, { total: 1500, perSchool: 300 });
    const page = (["live", "test"] as const).map(mode => {
      const totals = {
        mode,
        schoolCount: 0,
        incompleteSchoolCount: 0,
        activeBillableStudents: 0,
        expectedSaasKobo: 0,
        collectedKobo: 0,
        netBalanceOwedKobo: 0,
        convenienceMarginKobo: 0,
      };
      for (const row of rows) {
        if (row.activeMode !== mode) continue;
        totals.schoolCount++;
        if (!row.rosterCountComplete) totals.incompleteSchoolCount++;
        totals.activeBillableStudents += row.activeBillableStudents ?? 0;
        totals.expectedSaasKobo += row.expectedSaasKobo ?? 0;
        totals.collectedKobo += row.autoCollectedSplitsKobo + row.directPaymentsPaidKobo;
        totals.netBalanceOwedKobo += row.netBalanceOwedKobo ?? 0;
        totals.convenienceMarginKobo += row.convenienceMarginKobo;
      }
      return totals;
    });
    return { ...schools, page };
  },
});

export const previewManualSchoolSaasPayment = query({
  args: {
    schoolId: v.id("schools"),
    amountKobo: v.number(),
    reference: v.string(),
    billingPeriodKey: v.optional(v.string()),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw new ConvexError("School not found");
    }
    const providerMode: ProviderMode = args.providerMode ?? "live";
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const activePeriod = await resolveActiveBillingPeriod(
      ctx,
      args.schoolId,
      routing.billingCadence,
    );
    const requestedPeriodKey = args.billingPeriodKey?.trim() || undefined;
    const resolvedPeriod = requestedPeriodKey
      ? await resolveRequestedBillingPeriod(ctx, args.schoolId, requestedPeriodKey, activePeriod)
      : {
          supported: true,
          billingPeriodKey: activePeriod.billingPeriodKey ?? "",
          periodLabel: activePeriod.periodLabel,
        };
    const targetPeriodKey = requestedPeriodKey ?? activePeriod.billingPeriodKey ?? undefined;

    const metrics = await computeSchoolReceivablesMetrics(ctx, args.schoolId, {
      modeOverride: providerMode,
      ...(resolvedPeriod.supported && requestedPeriodKey
        ? {
            billingPeriodKeyOverride: resolvedPeriod.billingPeriodKey,
            periodLabelOverride: resolvedPeriod.periodLabel,
          }
        : {}),
      includeRecentPayments: false,
    });
    const reference = args.reference.trim();
    const normalizedNotes = args.notes?.trim() || undefined;

    let conflict: string | null = null;
    let isReplay = false;
    if (!Number.isSafeInteger(args.amountKobo) || args.amountKobo <= 0) {
      conflict = "Amount must be a positive integer in kobo";
    } else if (!reference || reference.length > 120) {
      conflict = "A unique payment reference (1–120 characters) is required";
    } else {
      const existing = await ctx.db
        .query("platformSchoolPayments")
        .withIndex("by_reference", (q) => q.eq("reference", reference))
        .unique();
      if (existing) {
        const matches =
          existing.schoolId === args.schoolId &&
          existing.provider === "bank_transfer" &&
          existing.amountKobo === args.amountKobo &&
          (existing.billingPeriodKey ?? undefined) === targetPeriodKey &&
          (existing.providerMode ?? "live") === providerMode &&
          (existing.notes ?? undefined) === normalizedNotes;
        if (matches) {
          isReplay = true;
        } else {
          conflict = "This payment reference is already recorded with different clearing details";
        }
      } else if (!resolvedPeriod.supported) {
        conflict = "Unsupported billing period for this school";
      }
    }

    const balanceUnavailable = !metrics.balanceComplete;
    const currentOwedKobo = balanceUnavailable ? null : metrics.netBalanceOwedKobo;
    const afterOwedKobo =
      currentOwedKobo === null
        ? null
        : conflict || isReplay
          ? currentOwedKobo
          : Math.max(0, currentOwedKobo - args.amountKobo);
    const overpaymentCreditKobo =
      currentOwedKobo === null
        ? null
        : conflict || isReplay
          ? 0
          : Math.max(0, args.amountKobo - currentOwedKobo);

    return {
      schoolId: args.schoolId,
      schoolName: school.name,
      providerMode,
      billingPeriodKey: targetPeriodKey ?? null,
      periodLabel: resolvedPeriod.periodLabel,
      currentOwedKobo,
      amountKobo: args.amountKobo,
      afterOwedKobo,
      overpaymentCreditKobo,
      balanceUnavailable,
      conflict,
      isReplay,
    };
  },
});

export const recordManualSchoolSaasPayment = mutation({
  args: {
    schoolId: v.id("schools"),
    amountKobo: v.number(),
    reference: v.string(),
    billingPeriodKey: v.optional(v.string()),
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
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

    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
    const activePeriod = await resolveActiveBillingPeriod(
      ctx,
      args.schoolId,
      routing.billingCadence,
    );
    const requestedPeriodKey = args.billingPeriodKey?.trim() || undefined;
    const targetPeriodKey = requestedPeriodKey || activePeriod.billingPeriodKey || undefined;
    // Verified manual bank transfers apply to live receivables by default.
    const providerMode: ProviderMode = args.providerMode ?? "live";
    const normalizedNotes = args.notes?.trim() || undefined;

    const existing = await ctx.db
      .query("platformSchoolPayments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .unique();
    if (existing) {
      const exactReplay =
        existing.schoolId === args.schoolId &&
        existing.provider === "bank_transfer" &&
        existing.amountKobo === args.amountKobo &&
        (existing.billingPeriodKey ?? undefined) === targetPeriodKey &&
        (existing.providerMode ?? "live") === providerMode &&
        (existing.notes ?? undefined) === normalizedNotes;
      if (!exactReplay) {
        throw new ConvexError(
          "This payment reference is already recorded with different clearing details",
        );
      }
      return existing._id;
    }

    if (requestedPeriodKey) {
      const resolvedPeriod = await resolveRequestedBillingPeriod(
        ctx,
        args.schoolId,
        requestedPeriodKey,
        activePeriod,
      );
      if (!resolvedPeriod.supported) {
        throw new ConvexError("Unsupported billing period for this school");
      }
    }

    const identity = await ctx.auth.getUserIdentity();
    const actorEmail = identity?.email ?? "platform-operator@melo.internal";
    const now = Date.now();

    const paymentId = await ctx.db.insert("platformSchoolPayments", {
      schoolId: args.schoolId,
      reference,
      provider: "bank_transfer",
      providerMode,
      billingPeriodKey: targetPeriodKey,
      amountKobo: args.amountKobo,
      currency: "NGN",
      status: "paid",
      recordedByEmail: actorEmail,
      notes: normalizedNotes,
      paidAt: now,
      createdAt: now,
      updatedAt: now,
    });

    if (targetPeriodKey) {
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: targetPeriodKey,
        providerMode,
        cadence: routing.billingCadence,
        saasFeePerStudentKobo: routing.saasFeePerStudentKobo,
        now,
        directPaymentsPaidDelta: args.amountKobo,
      });
    }

    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: actorEmail,
      module: "commercial",
      action: "commercial.manual_saas_payment_cleared",
      targetType: "platformSchoolPayments",
      targetId: paymentId,
      outcome: "success",
      safeSummary: `Cleared manual SaaS bank transfer ${reference} (${providerMode}, period ${
        targetPeriodKey ?? "unscoped"
      }) for ₦${(args.amountKobo / 100).toLocaleString()}`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return paymentId;
  },
});

export const reverseManualSchoolSaasPayment = mutation({
  args: {
    schoolId: v.id("schools"),
    paymentId: v.id("platformSchoolPayments"),
    reason: v.string(),
    idempotencyKey: v.string(),
    confirmation: v.string(),
  },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) {
      throw new ConvexError("Forbidden: active Platform authority required");
    }
    if (args.confirmation !== "CONFIRM") {
      throw new ConvexError("Type CONFIRM to reverse a cleared manual SaaS payment");
    }
    const reason = args.reason.trim();
    if (!reason || reason.length > 500) {
      throw new ConvexError("A reversal reason (1–500 characters) is required");
    }
    const idempotencyKey = args.idempotencyKey.trim();
    if (!idempotencyKey || idempotencyKey.length > 160) {
      throw new ConvexError("A valid idempotencyKey is required");
    }

    const payment = await ctx.db.get(args.paymentId);
    if (!payment || payment.schoolId !== args.schoolId) {
      throw new ConvexError("Manual SaaS payment not found");
    }
    if (payment.provider !== "bank_transfer") {
      throw new ConvexError("Only manually cleared bank transfer credits can be reversed here");
    }
    if (payment.status === "reversed") {
      if (payment.reversalIdempotencyKey === idempotencyKey && payment.reversalReason === reason) {
        return { paymentId: payment._id, status: "reversed" as const, replayed: true };
      }
      throw new ConvexError("This manual SaaS payment has already been reversed");
    }
    if (payment.status !== "paid") {
      throw new ConvexError("Only paid manual SaaS credits can be reversed");
    }

    const identity = await ctx.auth.getUserIdentity();
    const actorEmail = identity?.email ?? "platform-operator@melo.internal";
    const now = Date.now();
    const providerMode: ProviderMode = payment.providerMode ?? "live";
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);

    await ctx.db.patch(payment._id, {
      status: "reversed",
      refundedAmountKobo: payment.amountKobo,
      reversedAt: now,
      reversalReason: reason,
      reversedByEmail: actorEmail,
      reversalIdempotencyKey: idempotencyKey,
      updatedAt: now,
    });

    if (payment.billingPeriodKey) {
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: payment.billingPeriodKey,
        providerMode,
        cadence: routing.billingCadence,
        saasFeePerStudentKobo: routing.saasFeePerStudentKobo,
        now,
        directPaymentsPaidDelta: -payment.amountKobo,
      });
    }

    await recordAuditEventHelper(ctx, {
      schoolId: args.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: actorEmail,
      module: "commercial",
      action: "commercial.manual_saas_payment_reversed",
      targetType: "platformSchoolPayments",
      targetId: payment._id,
      correlationId: idempotencyKey,
      outcome: "success",
      safeSummary: `Reversed manual SaaS bank transfer ${payment.reference} for ₦${(
        payment.amountKobo / 100
      ).toLocaleString()} (${reason})`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return { paymentId: payment._id, status: "reversed" as const, replayed: false };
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
      computeSchoolReceivablesMetrics(ctx, args.schoolId, {
        includeRecentPayments: false,
      }),
    ]);
    if (!school) return null;
    return {
      schoolId: school._id,
      schoolName: school.name,
      schoolSlug: school.slug,
      activeMode: metrics.activeMode,
      billingPeriodKey: metrics.period.billingPeriodKey,
      balanceComplete: metrics.balanceComplete,
      netBalanceOwedKobo: metrics.balanceComplete ? metrics.netBalanceOwedKobo : null,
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
    providerMode: v.optional(v.union(v.literal("test"), v.literal("live"))),
    eventId: v.optional(v.string()),
    eventType: v.string(),
    amountKobo: v.optional(v.number()),
    currency: v.optional(v.string()),
    actualPaystackFeeKobo: v.optional(v.number()),
    financialOutcome: v.optional(v.union(v.literal("refunded"), v.literal("reversed"))),
    receivedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.platformPaymentId);
    if (!record || record.schoolId !== args.schoolId || record.provider !== "paystack") {
      throw new ConvexError("Melo SaaS payment record not found");
    }
    if (record.reference !== args.reference.trim()) {
      throw new ConvexError("Melo SaaS payment reference mismatch");
    }
    const recordMode: ProviderMode = record.providerMode ?? "test";
    if (args.providerMode && args.providerMode !== recordMode) {
      throw new ConvexError("Melo SaaS payment provider mode mismatch");
    }
    if (args.currency && args.currency.toUpperCase() !== record.currency.toUpperCase()) {
      throw new ConvexError("Melo SaaS payment currency mismatch");
    }

    const normalizedEvent = args.eventType.trim().toLowerCase();
    const isVerifiedReversal =
      args.financialOutcome === "refunded" || args.financialOutcome === "reversed";
    const isSuccess =
      normalizedEvent === "charge.success" || normalizedEvent === "payment.success";
    const now = args.receivedAt;
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);

    if (isVerifiedReversal) {
      if (
        args.amountKobo === undefined ||
        !Number.isSafeInteger(args.amountKobo) ||
        args.amountKobo <= 0
      ) {
        return { status: record.status, ignored: true };
      }
      const evidenceRef =
        args.eventId ?? `melo:${normalizedEvent}:${record.reference}:${args.amountKobo}`;
      const reversalKind: "refund" | "dispute" =
        args.financialOutcome === "reversed" ? "dispute" : "refund";

      const { settlement, ambiguous } = await findDirectMeloSettlement(ctx, args.schoolId, record.reference);
      if (ambiguous || (settlement && !matchesDirectMeloSettlement(settlement, record))) {
        throw new ConvexError("Melo SaaS refund settlement requires review");
      }
      const history = settlement ? await readDirectRefundEvidence(ctx, settlement) : null;
      if (history?.seen.has(evidenceRef)) return { status: record.status };
      if (history && (!history.complete || history.conflictingEvidence)) {
        throw new ConvexError("Melo SaaS refund history requires review");
      }

      let settlementId = settlement?._id;
      if (!settlementId) {
        // Out-of-order reversal before charge.success: anchor a ledger row so reversal leg is preserved monotonically.
        settlementId = await ctx.db.insert("settlementLedgers", {
          schoolId: args.schoolId,
          transactionRef: record.reference,
          providerMode: recordMode,
          routingMode: "mode_b_split",
          grossAmountKobo: record.amountKobo,
          paystackFeeKobo: 0,
          platformFeeKobo: record.amountKobo,
          netPayoutKobo: 0,
          meloSaasFeeKobo: record.amountKobo,
          meloConvenienceFeeKobo: 0,
          billingPeriodKey: record.billingPeriodKey,
          transactionKind: "saas_direct",
          currency: record.currency,
          clearingCycle: "unavailable",
          status: reversalKind === "dispute" ? "held_dispute" : "pending_clearing",
          createdAt: now,
        });
      }
      await ctx.db.insert("settlementLegs", {
        schoolId: args.schoolId,
        settlementId,
        kind: reversalKind,
        amountMinor: -args.amountKobo,
        evidenceReference: evidenceRef,
        createdAt: now,
      });
      if (settlement && reversalKind === "dispute") {
        await ctx.db.patch(settlementId, { status: "held_dispute" });
      }

      const previousLegTotal = history?.refundedKobo ?? 0;
      const cumulativeRefundedKobo = previousLegTotal + Math.min(args.amountKobo, record.amountKobo - previousLegTotal);
      const effectiveDeltaReversed = cumulativeRefundedKobo - (record.refundedAmountKobo ?? 0);
      const isFullReversal = cumulativeRefundedKobo >= record.amountKobo;
      const nextStatus = isFullReversal ? ("reversed" as const) : record.status;

      await ctx.db.patch(record._id, {
        status: nextStatus,
        refundedAmountKobo: cumulativeRefundedKobo,
        ...(isFullReversal ? { reversedAt: now } : {}),
        updatedAt: now,
      });

      // Only adjust receivables if this payment had already credited them.
      if (record.status === "paid" && record.billingPeriodKey && effectiveDeltaReversed !== 0) {
        await upsertPeriodAggregateDelta(ctx, {
          schoolId: args.schoolId,
          billingPeriodKey: record.billingPeriodKey,
          providerMode: recordMode,
          cadence: routing.billingCadence,
          saasFeePerStudentKobo: routing.saasFeePerStudentKobo,
          now,
          directPaymentsPaidDelta: -effectiveDeltaReversed,
        });
      }

      return { status: nextStatus };
    }

    if (!isSuccess) {
      return { status: record.status };
    }

    // Require explicit providerMode, currency, and gross amount match against the persisted checkout attempt.
    if (args.providerMode !== recordMode) {
      throw new ConvexError("Melo SaaS payment provider mode is required and must match checkout attempt");
    }
    if (!args.currency || args.currency.trim().toUpperCase() !== record.currency.trim().toUpperCase()) {
      throw new ConvexError("Melo SaaS payment currency is required and must match checkout attempt");
    }
    if (
      args.amountKobo === undefined ||
      !Number.isSafeInteger(args.amountKobo) ||
      args.amountKobo !== record.amountKobo
    ) {
      throw new ConvexError(
        `Verified Paystack amount (${args.amountKobo ?? "missing"} kobo) does not match Melo checkout total (${record.amountKobo} kobo)`,
      );
    }

    // Monotonicity: a reversed payment (including out-of-order reversal) can NEVER be marked paid again.
    if (record.status === "reversed" || (record.refundedAmountKobo ?? 0) >= record.amountKobo) {
      return { status: "reversed" as const };
    }

    if (record.status === "paid") {
      return { status: "paid" as const };
    }

    const alreadyRefunded = record.refundedAmountKobo ?? 0;
    const netCreditKobo = Math.max(0, record.amountKobo - alreadyRefunded);

    await ctx.db.patch(record._id, {
      status: "paid",
      paidAt: now,
      updatedAt: now,
    });

    if (record.billingPeriodKey && netCreditKobo > 0) {
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: record.billingPeriodKey,
        providerMode: recordMode,
        cadence: routing.billingCadence,
        saasFeePerStudentKobo: routing.saasFeePerStudentKobo,
        now,
        directPaymentsPaidDelta: netCreditKobo,
      });
    }

    const existingLedger = await ctx.db
      .query("settlementLedgers")
      .withIndex("by_school_and_ref", (q) =>
        q.eq("schoolId", args.schoolId).eq("transactionRef", args.reference),
      )
      .first();

    if (!existingLedger) {
      const hasActualFee =
        args.actualPaystackFeeKobo !== undefined && args.actualPaystackFeeKobo !== null;
      const recordedFee = hasActualFee ? args.actualPaystackFeeKobo! : 0;
      const platformNet = args.amountKobo - recordedFee;
      await ctx.db.insert("settlementLedgers", {
        schoolId: args.schoolId,
        transactionRef: args.reference,
        providerMode: recordMode,
        routingMode: "mode_b_split",
        grossAmountKobo: args.amountKobo,
        paystackFeeKobo: recordedFee,
        platformFeeKobo: platformNet,
        netPayoutKobo: 0,
        meloSaasFeeKobo: platformNet,
        meloConvenienceFeeKobo: 0,
        ...(hasActualFee ? { actualPaystackFeeKobo: args.actualPaystackFeeKobo } : {}),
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

function schoolMeloPaymentCallback(origin: string | undefined) {
  const configured = process.env.MELO_ADMIN_PAYMENT_RETURN_ORIGIN?.trim();
  const unavailable = () => new ConvexError({ code: "MELO_CHECKOUT_UNAVAILABLE", message: "Paystack checkout is not available from this School Admin address." });
  if (!configured) throw unavailable();
  let parsed: URL;
  try { parsed = new URL(configured); } catch { throw unavailable(); }
  if (configured !== parsed.origin || origin !== parsed.origin ||
    (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && parsed.hostname === "localhost"))) throw unavailable();
  return `${parsed.origin}/billing/subscription`;
}

export const initializeSchoolMeloBalancePayment = action({
  args: {
    schoolId: v.id("schools"),
    amountKobo: v.optional(v.number()),
    expectedBalanceOwedKobo: v.optional(v.number()),
    callbackUrl: v.optional(v.string()),
    reviewedBalance: v.optional(v.object({ amountKobo: v.number(), billingPeriodKey: v.string(),
      providerMode: v.union(v.literal("test"), v.literal("live")) })),
    returnOrigin: v.optional(v.string()),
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
      activeMode: ProviderMode;
      billingPeriodKey: string | null;
      balanceComplete: boolean;
      netBalanceOwedKobo: number | null;
    } | null = await ctx.runQuery(
      internal.functions.academic.splitBilling.getMeloDirectPaymentContextInternal,
      { schoolId: args.schoolId },
    );
    if (!context) {
      throw new ConvexError("School commercial context unavailable");
    }

    const reviewed = args.reviewedBalance;
    if (args.returnOrigin !== undefined && !reviewed) throw new ConvexError("Review the school balance before paying.");
    let callbackUrl = args.callbackUrl;
    if (reviewed) {
      if (args.amountKobo !== undefined || args.expectedBalanceOwedKobo !== undefined || args.callbackUrl !== undefined ||
        !Number.isSafeInteger(reviewed.amountKobo) || reviewed.amountKobo <= 0 || !reviewed.billingPeriodKey.trim()) {
        throw new ConvexError("Review the full school balance before paying.");
      }
      if (!context.balanceComplete || !context.billingPeriodKey || context.activeMode !== reviewed.providerMode ||
        context.billingPeriodKey !== reviewed.billingPeriodKey || context.netBalanceOwedKobo !== reviewed.amountKobo) {
        throw new ConvexError({ code: "MELO_BALANCE_CHANGED", message: "The balance, billing period or payment mode changed. Review the statement again." });
      }
      callbackUrl = schoolMeloPaymentCallback(args.returnOrigin);
    }

    const usesDisplayedBalanceQuote =
      args.amountKobo === undefined || args.expectedBalanceOwedKobo !== undefined;
    if (
      usesDisplayedBalanceQuote &&
      (!context.balanceComplete || context.netBalanceOwedKobo === null)
    ) {
      throw new ConvexError(
        "Current balance owed to Melo cannot be computed completely; specify an explicit payment amount or contact Melo support",
      );
    }
    if (
      args.expectedBalanceOwedKobo !== undefined &&
      context.netBalanceOwedKobo !== args.expectedBalanceOwedKobo
    ) {
      throw new ConvexError(
        "BALANCE_CHANGED: Current balance owed to Melo has changed; review the updated statement before paying",
      );
    }

    const amountKobo = args.amountKobo ?? context.netBalanceOwedKobo!;
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      throw new ConvexError("There is no positive balance owed to Melo to pay");
    }

    const secretKey = getMeloMasterPaystackSecretKey(context.activeMode);
    if (!secretKey) {
      if (reviewed) throw new ConvexError({ code: "MELO_CHECKOUT_UNAVAILABLE", message: "Paystack checkout is not available in this payment mode." });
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
      callbackUrl,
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
  ): Promise<ExactMeloPayment & { status: string; providerStatus?: string }> => {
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
    const mode: ProviderMode = payment.providerMode ?? "test";
    const details = { reference: payment.reference, amountKobo: payment.amountKobo,
      providerMode: mode, billingPeriodKey: payment.billingPeriodKey ?? null };
    if (payment.status === "paid" || payment.status === "reversed") {
      return { ...details, status: payment.status, recordedStatus: payment.status };
    }
    const secretKey = getMeloMasterPaystackSecretKey(mode);
    if (!secretKey) {
      throw new ConvexError(`Melo master Paystack (${mode}) credentials are not configured`);
    }

    const gateway = createBillingGatewayAdapter({
      provider: "paystack",
      secretKey,
      mode,
    });
    const verification = await gateway.verifyPayment(payment.reference, { requireCurrency: true });
    if (
      verification.reference !== payment.reference ||
      verification.currency.toUpperCase() !== payment.currency.toUpperCase() ||
      verification.amountMinor !== payment.amountKobo
    ) {
      throw new ConvexError(
        "Paystack verification details did not match the pending Melo payment attempt",
      );
    }

    const providerStatus = verification.status.toLowerCase();
    if (providerStatus !== "success") {
      // Keep the legacy status field, but never confuse provider observations with a ledger outcome.
      return { ...details, status: providerStatus, providerStatus, recordedStatus: payment.status };
    }

    const result = await ctx.runMutation(
      internal.functions.academic.splitBilling.recordVerifiedMeloDirectPaymentInternal,
      {
        platformPaymentId: payment._id,
        schoolId: args.schoolId,
        reference: payment.reference,
        providerMode: mode,
        eventType: "charge.success",
        amountKobo: verification.amountMinor,
        currency: verification.currency,
        actualPaystackFeeKobo: verification.feesMinor ?? undefined,
        receivedAt: Date.now(),
      },
    );

    return { ...details, status: result.status, providerStatus, recordedStatus: result.status };
  },
});

// ---------------------------------------------------------------------------
// Programmatic Paystack Subaccounts for School Bank Accounts
// ---------------------------------------------------------------------------

async function getBankLinkProviderMode(ctx: QueryCtx | MutationCtx, schoolId: Id<"schools">): Promise<ProviderMode> {
  const settings = await ctx.db.query("schoolBillingSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .unique();
  return settings?.paymentProviderMode ?? "test";
}

export const authorizeBankAccountManagement = internalQuery({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    const { userId } = await getAuthenticatedSchoolMembership(ctx, { schoolId, capability: "finance.bank_details.manage" });
    await requireCapability(ctx, schoolId, "finance.bank_details.manage");
    const user = await ctx.db.get("users", userId);
    return { email: user?.email };
  },
});

export const getBankAccountForSubaccountInternal = internalQuery({
  args: {
    schoolId: v.id("schools"),
    bankAccountId: v.id("schoolBankAccounts"),
  },
  handler: async (ctx, args) => {
    const [school, account] = await Promise.all([
      ctx.db.get(args.schoolId),
      ctx.db.get(args.bankAccountId),
    ]);
    if (!school || !account || account.schoolId !== args.schoolId || account.status !== "active") {
      return null;
    }
    return {
      schoolId: school._id,
      schoolName: school.name,
      providerMode: await getBankLinkProviderMode(ctx, args.schoolId),
      account: {
        _id: account._id,
        bankName: account.bankName,
        bankCode: account.bankCode ?? null,
        accountNumber: account.accountNumber,
        accountName: account.accountName,
        currency: account.currency,
        updatedAt: account.updatedAt,
        paystackTestSubaccountCode: account.paystackTestSubaccountCode ?? null,
        paystackLiveSubaccountCode: account.paystackLiveSubaccountCode ?? null,
      },
    };
  },
});

export const saveBankAccountSubaccountInternal = internalMutation({
  args: {
    schoolId: v.id("schools"),
    bankAccountId: v.id("schoolBankAccounts"),
    expectedUpdatedAt: v.number(),
    expectedAccountNumber: v.string(),
    bankCode: v.string(),
    bankName: v.optional(v.string()),
    verifiedAccountName: v.string(),
    expectedProviderMode: v.union(v.literal("test"), v.literal("live")),
    subaccountCode: v.string(),
    actorEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.bankAccountId);
    if (!account || account.schoolId !== args.schoolId || account.status !== "active") {
      throw new ConvexError("Active bank account not found");
    }
    if (
      account.updatedAt !== args.expectedUpdatedAt ||
      account.accountNumber !== args.expectedAccountNumber
    ) {
      throw new ConvexError(
        "Bank account changed while linking Paystack subaccount; reload and link again",
      );
    }

    const providerMode = await getBankLinkProviderMode(ctx, args.schoolId);
    if (providerMode !== args.expectedProviderMode) {
      throw new ConvexError("Paystack mode changed while linking the bank account. Reload and link again.");
    }

    const now = Math.max(Date.now(), account.updatedAt + 1);
    const sameBank = account.bankCode === args.bankCode;
    const testSubaccountCode = providerMode === "test" ? args.subaccountCode : sameBank ? account.paystackTestSubaccountCode : undefined;
    const liveSubaccountCode = providerMode === "live" ? args.subaccountCode : sameBank ? account.paystackLiveSubaccountCode : undefined;
    await ctx.db.patch(account._id, {
      bankCode: args.bankCode,
      ...(args.bankName ? { bankName: args.bankName } : {}),
      verifiedAccountName: args.verifiedAccountName,
      verifiedAt: now,
      paystackTestSubaccountCode: testSubaccountCode,
      paystackLiveSubaccountCode: liveSubaccountCode,
      updatedAt: now,
    });

    // Bank linking stays independent of Platform routing assignment:
    // NEVER auto-create a `schoolCommercialRouting` row here (preserves legacy Mode A schools).
    // If Platform already assigned a routing row, point `payoutBankAccountId` to this verified account.
    const existingRouting = await ctx.db
      .query("schoolCommercialRouting")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .unique();

    if (existingRouting) {
      await ctx.db.patch(existingRouting._id, {
        payoutBankAccountId: account._id,
        testSubaccountCode: undefined,
        liveSubaccountCode: undefined,
        updatedByEmail: args.actorEmail,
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
      safeSummary: `Linked Paystack payout subaccount (${providerMode}) for verified bank account`,
      retentionClass: "permanent_statutory",
      alertTier: "tier1_critical",
    });

    return {
      bankAccountId: account._id,
      verifiedAccountName: args.verifiedAccountName,
      testSubaccountCode: testSubaccountCode ?? null,
      liveSubaccountCode: liveSubaccountCode ?? null,
    };
  },
});

export const listNigerianBanks = action({
  args: { schoolId: v.id("schools") },
  handler: async (
    ctx,
    args,
  ): Promise<Array<{ name: string; code: string; slug: string; active: boolean }>> => {
    await ctx.runQuery(internal.functions.academic.splitBilling.authorizeBankAccountManagement, { schoolId: args.schoolId });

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
    await ctx.runQuery(internal.functions.academic.splitBilling.authorizeBankAccountManagement, { schoolId: args.schoolId });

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
    const viewer = await ctx.runQuery(internal.functions.academic.splitBilling.authorizeBankAccountManagement, { schoolId: args.schoolId });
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

    const secretKey = getMeloMasterPaystackSecretKey(context.providerMode);
    if (!secretKey) {
      throw new ConvexError(`Melo's Paystack ${context.providerMode} credentials are not configured.`);
    }

    const bankCode = args.bankCode.trim();
    const resolved = await resolvePaystackBankAccount(secretKey, {
      bankCode,
      accountNumber: context.account.accountNumber,
    });

    // A linked code may already be on an open checkout. Never repoint it.
    const existingCode = context.providerMode === "test"
      ? context.account.paystackTestSubaccountCode
      : context.account.paystackLiveSubaccountCode;
    const subaccountCode = (context.account.bankCode === bankCode && existingCode) || (
      await createPaystackSubaccount(secretKey, {
        businessName: context.schoolName,
        bankCode,
        accountNumber: context.account.accountNumber,
        primaryContactEmail: viewer.email ?? undefined,
      })
    ).subaccountCode;

    return await ctx.runMutation(
      internal.functions.academic.splitBilling.saveBankAccountSubaccountInternal,
      {
        schoolId: args.schoolId,
        bankAccountId: args.bankAccountId,
        expectedUpdatedAt: context.account.updatedAt,
        expectedAccountNumber: context.account.accountNumber,
        bankCode,
        bankName: args.bankName,
        verifiedAccountName: resolved.accountName,
        expectedProviderMode: context.providerMode,
        subaccountCode,
        actorEmail: viewer.email ?? "school-admin",
      },
    );
  },
});

// ---------------------------------------------------------------------------
// Student Split Pricing Resolution & Atomic Ledger Reconciliation
// ---------------------------------------------------------------------------

async function loadStudentPeriodLedger(
  ctx: QueryCtx | MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
  },
): Promise<Doc<"studentPlatformFeeLedger"> | null> {
  const exact = await ctx.db
    .query("studentPlatformFeeLedger")
    .withIndex("by_school_and_student_and_period_and_mode", (q) =>
      q
        .eq("schoolId", args.schoolId)
        .eq("studentId", args.studentId)
        .eq("billingPeriodKey", args.billingPeriodKey)
        .eq("providerMode", args.providerMode),
    )
    .unique();
  if (exact) return exact;

  // Backward compatibility for pre-migration test rows without providerMode:
  // ONLY apply when operating in `test` mode (never leak test rows into `live`).
  if (args.providerMode === "test") {
    const legacyRows = await ctx.db
      .query("studentPlatformFeeLedger")
      .withIndex("by_school_and_student_and_period", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("studentId", args.studentId)
          .eq("billingPeriodKey", args.billingPeriodKey),
      )
      .take(4);
    return legacyRows.find((r) => r.providerMode === undefined) ?? null;
  }

  return null;
}

export interface SplitPeriodAllocationInput {
  billingPeriodKey: string;
  sessionId: Id<"academicSessions">;
  termId?: Id<"academicTerms">;
  cadence: BillingCadence;
  targetKobo: number;
  schoolAmountKobo: number;
  meloSaasFeeKobo: number;
  appliedSaasFeeKobo?: number;
  duplicateSaasCreditKobo?: number;
}

export async function loadStudentPeriodSaasState(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
    routing: EffectiveSchoolRouting;
  },
): Promise<{
  meloSaasTargetKobo: number;
  meloSaasRemainingKobo: number;
}> {
  const [ledger, periodRate] = await Promise.all([
    loadStudentPeriodLedger(ctx, {
      schoolId: args.schoolId,
      studentId: args.studentId,
      billingPeriodKey: args.billingPeriodKey,
      providerMode: args.providerMode,
    }),
    resolvePeriodAggregateAndRate(ctx, {
      schoolId: args.schoolId,
      billingPeriodKey: args.billingPeriodKey,
      providerMode: args.providerMode,
      routing: args.routing,
    }),
  ]);
  return {
    meloSaasTargetKobo: ledger?.targetKobo ?? periodRate.effectiveRateKobo,
    meloSaasRemainingKobo:
      ledger !== null ? Math.max(0, ledger.remainingKobo) : periodRate.effectiveRateKobo,
  };
}

export async function computeInvoiceSplitPricingContext(
  ctx: QueryCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    sessionId: Id<"academicSessions">;
    termId: Id<"academicTerms">;
    balanceDueKobo: number;
    requestedAmountKobo: number;
    currency: string;
    mode: ProviderMode;
    transactionKind?: SplitTransactionKind;
    invoice?: Pick<Doc<"studentInvoices">, "allowPartialPayments" | "firstPaymentMinMinor" | "amountPaid">;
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
  requestedAmountKobo: number;
  transactionKind: SplitTransactionKind;
  breakdown: SplitPricingBreakdown;
}> {
  const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);
  const billingPeriodKey = buildBillingPeriodKey({
    cadence: routing.billingCadence,
    sessionId: String(args.sessionId),
    termId: String(args.termId),
  });

  const [ledger, periodRate] = await Promise.all([
    loadStudentPeriodLedger(ctx, {
      schoolId: args.schoolId,
      studentId: args.studentId,
      billingPeriodKey,
      providerMode: args.mode,
    }),
    resolvePeriodAggregateAndRate(ctx, {
      schoolId: args.schoolId,
      billingPeriodKey,
      providerMode: args.mode,
      routing,
    }),
  ]);

  const meloSaasTargetKobo = ledger?.targetKobo ?? periodRate.effectiveRateKobo;
  const meloSaasRemainingKobo =
    ledger !== null ? Math.max(0, ledger.remainingKobo) : periodRate.effectiveRateKobo;
  const transactionKind = args.transactionKind ?? "tuition_invoice";

  const allowPartialPayments = routing.allowPartialPayments && args.invoice?.allowPartialPayments !== false;
  const breakdown = calculateSplitPricing({
    invoicePolicy: args.invoice && { allowPartialPayments,
      firstPaymentMinMinor: nairaToKobo(args.invoice.amountPaid) === 0 ? args.invoice.firstPaymentMinMinor : undefined },
    routingMode: routing.routingMode,
    transactionKind,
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
    allowPartialPayments,
    convenienceFeeBps: routing.convenienceFeeBps,
    convenienceFeeCapKobo: routing.convenienceFeeCapKobo,
    meloSaasTargetKobo,
    meloSaasRemainingKobo,
    requestedAmountKobo: args.requestedAmountKobo,
    transactionKind,
    breakdown,
  };
}

// The client echoes what it saw. Authorization and pricing still come from the server.
export function invoiceCheckoutQuote(
  invoice: Doc<"studentInvoices">,
  mode: ProviderMode,
  pricing: Awaited<ReturnType<typeof computeInvoiceSplitPricingContext>>,
) {
  const { breakdown } = pricing;
  return JSON.stringify([
    invoice._id, invoice.schoolId, invoice.currency, mode, pricing.routingMode,
    pricing.billingPeriodKey, pricing.requestedAmountKobo, breakdown.grossAmountKobo,
    breakdown.schoolAmountKobo, breakdown.portalServiceFeeKobo, breakdown.invoiceBalanceAfterKobo,
    breakdown.minimumPartialPaymentKobo,
  ]);
}

async function canViewerPreviewInvoice(
  ctx: QueryCtx,
  invoice: Doc<"studentInvoices">,
): Promise<boolean> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return false;

  if (await isGroupPlatformOperator(ctx)) {
    return true;
  }

  // Authorized school finance staff
  try {
    await requireCapability(ctx, invoice.schoolId, "finance.invoices.issue");
    return true;
  } catch {
    try {
      await requireCapability(ctx, invoice.schoolId, "finance.reports.view");
      return true;
    } catch {
      // Fall through to portal household check
    }
  }

  // Portal parent/student household access check (matches `resolvePortalInvoicePaymentContext`)
  try {
    const portalAuth = await resolvePortalMemberships(ctx);
    const accessible = await getPortalStudentAccess(ctx, portalAuth);
    return accessible.some(
      (entry) =>
        entry.student._id === invoice.studentId &&
        entry.student.schoolId === invoice.schoolId,
    );
  } catch {
    return false;
  }
}

export const getInvoiceSplitPreview = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    invoiceId: v.id("studentInvoices"),
    requestedAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (args.schoolId) {
      const capability = ["finance.invoices.issue", "finance.reports.view"] as const;
      await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability });
      await requireCapability(ctx, args.schoolId, capability);
    }
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || (args.schoolId && invoice.schoolId !== args.schoolId) ||
      invoice.balanceDue <= 0 || invoice.status === "draft" || invoice.status === "cancelled" || invoice.status === "waived" || invoice.status === "paid") {
      return null;
    }
    if (!args.schoolId && !(await canViewerPreviewInvoice(ctx, invoice))) return null;

    const settings = await ctx.db
      .query("schoolBillingSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", invoice.schoolId))
      .unique();
    const mode = (settings?.paymentProviderMode ?? "test") as ProviderMode;

    const balanceDueKobo = nairaToKobo(invoice.balanceDue);
    const requestedAmountKobo =
      args.requestedAmount !== undefined
        ? nairaToKobo(args.requestedAmount)
        : balanceDueKobo;
    const transactionKind = classifyInvoiceTransactionKind(invoice.lineItems);

    const toPublicPreview = (
      result: Awaited<ReturnType<typeof computeInvoiceSplitPricingContext>>,
      error: string | null,
    ) => {
      const { subaccountCode, ...safeResult } = result;
      return {
        ...safeResult,
        payoutReady: result.routingMode === "mode_a_direct" || Boolean(subaccountCode),
        quote: error ? null : invoiceCheckoutQuote(invoice, mode, result),
        error,
      };
    };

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
        transactionKind,
        invoice,
      });
      return toPublicPreview(result, null);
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
        transactionKind,
        invoice,
      });
      return toPublicPreview(
        fallback,
        error instanceof Error ? error.message : "Invalid payment amount",
      );
    }
  },
});

/**
 * Atomically updates `studentPlatformFeeLedger`, appends a balanced `settlementLedgers` row,
 * and increments `schoolReceivablesPeriodAggregates` inside the SAME Convex transaction as
 * payment allocation.
 *
 * - Strictly isolates `test` vs `live` provider modes.
 * - Handles concurrent double-payment race conditions by recording any overcollection beyond
 *   `targetKobo` in `overcollectedKobo` (and storing exact `appliedSaasFeeKobo` + `duplicateSaasCreditKobo`
 *   on `settlementLedgers` so refunds reverse the exact applied vs duplicate slices).
 * - Keeps unavailable `actualPaystackFeeKobo` unset, computes `feeVarianceKobo` only for comparable
 *   Mode B settlements, and preserves signed `platformFeeKobo` (no clamping negative variance to 0).
 */
async function applySinglePeriodSaasLedgerUpdate(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
    sessionId: Id<"academicSessions">;
    termId?: Id<"academicTerms">;
    cadence: BillingCadence;
    targetKobo: number;
    meloSaasFeeKobo: number;
    transactionRef: string;
    now: number;
  },
): Promise<{
  appliedSaasFeeKobo: number;
  duplicateSaasCreditKobo: number;
  settledCountDelta: number;
  partialCountDelta: number;
}> {
  let appliedSaasFeeKobo = 0;
  let duplicateSaasCreditKobo = 0;
  let settledCountDelta = 0;
  let partialCountDelta = 0;

  if (args.meloSaasFeeKobo <= 0) {
    return { appliedSaasFeeKobo, duplicateSaasCreditKobo, settledCountDelta, partialCountDelta };
  }

  const existingLedger = await loadStudentPeriodLedger(ctx, {
    schoolId: args.schoolId,
    studentId: args.studentId,
    billingPeriodKey: args.billingPeriodKey,
    providerMode: args.providerMode,
  });

  if (existingLedger) {
    if (existingLedger.lastPaymentRef !== args.transactionRef) {
      const prevStatus = existingLedger.status;
      const remainingBefore = Math.max(
        0,
        existingLedger.targetKobo - existingLedger.collectedViaSplitKobo,
      );
      appliedSaasFeeKobo = Math.min(remainingBefore, args.meloSaasFeeKobo);
      duplicateSaasCreditKobo = Math.max(0, args.meloSaasFeeKobo - appliedSaasFeeKobo);

      const nextCollected = existingLedger.collectedViaSplitKobo + appliedSaasFeeKobo;
      const nextRemaining = Math.max(0, existingLedger.targetKobo - nextCollected);
      const nextOvercollected = existingLedger.overcollectedKobo + duplicateSaasCreditKobo;
      const nextStatus =
        nextRemaining === 0
          ? ("settled" as const)
          : nextCollected > 0
            ? ("partially_paid" as const)
            : ("unpaid" as const);

      if (prevStatus !== nextStatus) {
        if (prevStatus === "settled") settledCountDelta -= 1;
        if (prevStatus === "partially_paid") partialCountDelta -= 1;
        if (nextStatus === "settled") settledCountDelta += 1;
        if (nextStatus === "partially_paid") partialCountDelta += 1;
      }

      await ctx.db.patch(existingLedger._id, {
        providerMode: args.providerMode,
        collectedViaSplitKobo: nextCollected,
        remainingKobo: nextRemaining,
        overcollectedKobo: nextOvercollected,
        status: nextStatus,
        lastPaymentRef: args.transactionRef,
        updatedAt: args.now,
      });
    }
  } else {
    const existingAgg = await ctx.db
      .query("schoolReceivablesPeriodAggregates")
      .withIndex("by_school_and_period_and_mode", (q) =>
        q
          .eq("schoolId", args.schoolId)
          .eq("billingPeriodKey", args.billingPeriodKey)
          .eq("providerMode", args.providerMode),
      )
      .unique();
    const targetKobo =
      existingAgg && aggregateHasVerifiedActivity(existingAgg)
        ? existingAgg.saasFeePerStudentKobo
        : args.targetKobo;
    appliedSaasFeeKobo = Math.min(targetKobo, args.meloSaasFeeKobo);
    duplicateSaasCreditKobo = Math.max(0, args.meloSaasFeeKobo - appliedSaasFeeKobo);
    const remainingKobo = Math.max(0, targetKobo - appliedSaasFeeKobo);
    const status =
      remainingKobo === 0
        ? ("settled" as const)
        : appliedSaasFeeKobo > 0
          ? ("partially_paid" as const)
          : ("unpaid" as const);

    if (status === "settled") settledCountDelta += 1;
    if (status === "partially_paid") partialCountDelta += 1;

    await ctx.db.insert("studentPlatformFeeLedger", {
      schoolId: args.schoolId,
      studentId: args.studentId,
      billingPeriodKey: args.billingPeriodKey,
      providerMode: args.providerMode,
      cadence: args.cadence,
      sessionId: args.sessionId,
      termId: args.cadence === "termly" ? args.termId : undefined,
      targetKobo,
      collectedViaSplitKobo: appliedSaasFeeKobo,
      remainingKobo,
      overcollectedKobo: duplicateSaasCreditKobo,
      status,
      lastPaymentRef: args.transactionRef,
      createdAt: args.now,
      updatedAt: args.now,
    });
  }

  return { appliedSaasFeeKobo, duplicateSaasCreditKobo, settledCountDelta, partialCountDelta };
}

async function reverseSinglePeriodSaasLedgerUpdate(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId: Id<"students">;
    billingPeriodKey: string;
    providerMode: ProviderMode;
    cadence: BillingCadence;
    targetKobo: number;
    appliedToReverse: number;
    duplicateToReverse: number;
    now: number;
  },
): Promise<void> {
  if (args.appliedToReverse <= 0 && args.duplicateToReverse <= 0) return;

  let settledCountDelta = 0;
  let partialCountDelta = 0;

  const ledger = await loadStudentPeriodLedger(ctx, {
    schoolId: args.schoolId,
    studentId: args.studentId,
    billingPeriodKey: args.billingPeriodKey,
    providerMode: args.providerMode,
  });

  if (ledger) {
    const prevStatus = ledger.status;
    const nextCollected = Math.max(0, ledger.collectedViaSplitKobo - args.appliedToReverse);
    const nextOvercollected = Math.max(0, ledger.overcollectedKobo - args.duplicateToReverse);
    const nextRemaining = Math.max(0, ledger.targetKobo - nextCollected);
    const nextStatus =
      nextRemaining === 0
        ? ("settled" as const)
        : nextCollected > 0
          ? ("partially_paid" as const)
          : ("unpaid" as const);

    if (prevStatus !== nextStatus) {
      if (prevStatus === "settled") settledCountDelta -= 1;
      if (prevStatus === "partially_paid") partialCountDelta -= 1;
      if (nextStatus === "settled") settledCountDelta += 1;
      if (nextStatus === "partially_paid") partialCountDelta += 1;
    }

    await ctx.db.patch(ledger._id, {
      collectedViaSplitKobo: nextCollected,
      overcollectedKobo: nextOvercollected,
      remainingKobo: nextRemaining,
      status: nextStatus,
      updatedAt: args.now,
    });
  }

  await upsertPeriodAggregateDelta(ctx, {
    schoolId: args.schoolId,
    billingPeriodKey: args.billingPeriodKey,
    providerMode: args.providerMode,
    cadence: args.cadence,
    saasFeePerStudentKobo: args.targetKobo,
    now: args.now,
    autoCollectedSplitsDelta: -args.appliedToReverse,
    overcollectedCreditDelta: -args.duplicateToReverse,
    settledStudentCountDelta: settledCountDelta,
    partiallySettledStudentCountDelta: partialCountDelta,
  });
}

export async function applyVerifiedSplitLedgerEffects(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    studentId?: Id<"students">;
    sessionId?: Id<"academicSessions">;
    termId?: Id<"academicTerms">;
    transactionRef: string;
    providerMode?: ProviderMode;
    routingMode: RoutingMode;
    transactionKind: "school_fee" | "admissions" | "saas_direct";
    billingPeriodKey?: string;
    reviewedSaasTargetKobo?: number;
    periodAllocations?: SplitPeriodAllocationInput[];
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
): Promise<{
  duplicateSaasCreditKobo: number;
  appliedSaasFeeKobo: number;
  settlementId: Id<"settlementLedgers">;
}> {
  const providerMode: ProviderMode = args.providerMode ?? "test";
  const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);

  // An oldest-first quote may settle after the school's cadence or rate has changed.
  const settlementCadence = args.reviewedSaasTargetKobo !== undefined && args.billingPeriodKey
    ? args.billingPeriodKey.startsWith("session:") ? "annually" : "termly"
    : routing.billingCadence;
  const settlementRate = args.reviewedSaasTargetKobo ?? routing.saasFeePerStudentKobo;

  // Check settlement idempotency first so retries never double-update ledgers or aggregates.
  const existingSettlement = await ctx.db
    .query("settlementLedgers")
    .withIndex("by_school_and_ref", (q) =>
      q.eq("schoolId", args.schoolId).eq("transactionRef", args.transactionRef),
    )
    .first();

  if (existingSettlement) {
    return {
      duplicateSaasCreditKobo: existingSettlement.duplicateSaasCreditKobo ?? 0,
      appliedSaasFeeKobo:
        existingSettlement.appliedSaasFeeKobo ??
        Math.max(
          0,
          (existingSettlement.meloSaasFeeKobo ?? 0) -
            (existingSettlement.duplicateSaasCreditKobo ?? 0),
        ),
      settlementId: existingSettlement._id,
    };
  }

  let appliedSaasFeeKobo = 0;
  let duplicateSaasCreditKobo = 0;
  let settledCountDelta = 0;
  let partialCountDelta = 0;
  let persistedPeriodAllocations:
    | Array<{
        billingPeriodKey: string;
        sessionId: Id<"academicSessions">;
        termId?: Id<"academicTerms">;
        cadence: BillingCadence;
        targetKobo: number;
        schoolAmountKobo: number;
        meloSaasFeeKobo: number;
        appliedSaasFeeKobo: number;
        duplicateSaasCreditKobo: number;
      }>
    | undefined;
  const periodAggregateDeltas = new Map<
    string,
    {
      cadence: BillingCadence;
      targetKobo: number;
      appliedSaas: number;
      duplicateSaas: number;
      settledDelta: number;
      partialDelta: number;
    }
  >();

  if (
    args.routingMode === "mode_b_split" &&
    args.transactionKind === "school_fee" &&
    args.studentId &&
    args.periodAllocations &&
    args.periodAllocations.length > 0
  ) {
    persistedPeriodAllocations = [];
    for (const entry of args.periodAllocations) {
      const result = await applySinglePeriodSaasLedgerUpdate(ctx, {
        schoolId: args.schoolId,
        studentId: args.studentId,
        billingPeriodKey: entry.billingPeriodKey,
        providerMode,
        sessionId: entry.sessionId,
        termId: entry.termId,
        cadence: entry.cadence,
        targetKobo: entry.targetKobo,
        meloSaasFeeKobo: entry.meloSaasFeeKobo,
        transactionRef: args.transactionRef,
        now: args.now,
      });
      appliedSaasFeeKobo += result.appliedSaasFeeKobo;
      duplicateSaasCreditKobo += result.duplicateSaasCreditKobo;
      persistedPeriodAllocations.push({
        billingPeriodKey: entry.billingPeriodKey,
        sessionId: entry.sessionId,
        ...(entry.termId ? { termId: entry.termId } : {}),
        cadence: entry.cadence,
        targetKobo: entry.targetKobo,
        schoolAmountKobo: entry.schoolAmountKobo,
        meloSaasFeeKobo: entry.meloSaasFeeKobo,
        appliedSaasFeeKobo: result.appliedSaasFeeKobo,
        duplicateSaasCreditKobo: result.duplicateSaasCreditKobo,
      });
      const existingDelta = periodAggregateDeltas.get(entry.billingPeriodKey);
      if (existingDelta) {
        existingDelta.appliedSaas += result.appliedSaasFeeKobo;
        existingDelta.duplicateSaas += result.duplicateSaasCreditKobo;
        existingDelta.settledDelta += result.settledCountDelta;
        existingDelta.partialDelta += result.partialCountDelta;
      } else {
        periodAggregateDeltas.set(entry.billingPeriodKey, {
          cadence: entry.cadence,
          targetKobo: entry.targetKobo,
          appliedSaas: result.appliedSaasFeeKobo,
          duplicateSaas: result.duplicateSaasCreditKobo,
          settledDelta: result.settledCountDelta,
          partialDelta: result.partialCountDelta,
        });
      }
    }
  } else if (
    args.routingMode === "mode_b_split" &&
    args.transactionKind === "school_fee" &&
    args.studentId &&
    args.sessionId &&
    args.billingPeriodKey &&
    args.meloSaasFeeKobo > 0
  ) {
    const result = await applySinglePeriodSaasLedgerUpdate(ctx, {
      schoolId: args.schoolId,
      studentId: args.studentId,
      billingPeriodKey: args.billingPeriodKey,
      providerMode,
      sessionId: args.sessionId,
      termId: args.termId,
      cadence: settlementCadence,
      targetKobo: settlementRate,
      meloSaasFeeKobo: args.meloSaasFeeKobo,
      transactionRef: args.transactionRef,
      now: args.now,
    });
    appliedSaasFeeKobo = result.appliedSaasFeeKobo;
    duplicateSaasCreditKobo = result.duplicateSaasCreditKobo;
    settledCountDelta = result.settledCountDelta;
    partialCountDelta = result.partialCountDelta;
  }

  const hasActualFee =
    args.actualPaystackFeeKobo !== undefined && args.actualPaystackFeeKobo !== null;
  const effectivePaystackFeeKobo = hasActualFee
    ? args.actualPaystackFeeKobo!
    : args.estimatedPaystackFeeKobo;
  // Compute variance ONLY for Mode B splits where both an estimate and provider-reported actual exist.
  const feeVarianceKobo =
    args.routingMode === "mode_b_split" && hasActualFee
      ? args.actualPaystackFeeKobo! - args.estimatedPaystackFeeKobo
      : undefined;
  // Preserve signed Melo net proceeds (negative when provider fee exceeds set-aside).
  const platformFeeKobo =
    args.routingMode === "mode_b_split"
      ? args.grossAmountKobo - effectivePaystackFeeKobo - args.schoolAmountKobo
      : 0;
  const recordedNetPayoutKobo =
    args.routingMode === "mode_b_split"
      ? args.schoolAmountKobo
      : args.grossAmountKobo - effectivePaystackFeeKobo;

  // Resolve the effective billing period BEFORE inserting the settlement so admissions and
  // non-invoice settlements persist their exact period and never bleed across future rollovers.
  const aggregatePeriodKey =
    args.billingPeriodKey ??
    (await resolveActiveBillingPeriod(ctx, args.schoolId, routing.billingCadence)).billingPeriodKey ??
    undefined;

  const settlementId = await ctx.db.insert("settlementLedgers", {
    schoolId: args.schoolId,
    transactionRef: args.transactionRef,
    providerMode,
    routingMode: args.routingMode,
    grossAmountKobo: args.grossAmountKobo,
    paystackFeeKobo: effectivePaystackFeeKobo,
    platformFeeKobo,
    netPayoutKobo: recordedNetPayoutKobo,
    meloSaasFeeKobo: args.meloSaasFeeKobo,
    appliedSaasFeeKobo,
    meloConvenienceFeeKobo: args.meloConvenienceFeeKobo,
    estimatedPaystackFeeKobo: args.estimatedPaystackFeeKobo,
    ...(hasActualFee ? { actualPaystackFeeKobo: args.actualPaystackFeeKobo! } : {}),
    ...(feeVarianceKobo !== undefined ? { feeVarianceKobo } : {}),
    billingPeriodKey: aggregatePeriodKey,
    studentId: args.studentId,
    transactionKind: args.transactionKind,
    duplicateSaasCreditKobo: duplicateSaasCreditKobo > 0 ? duplicateSaasCreditKobo : undefined,
    ...(persistedPeriodAllocations ? { periodAllocations: persistedPeriodAllocations } : {}),
    currency: args.currency,
    clearingCycle: "unavailable",
    destinationAccount: args.destinationAccount,
    status: "pending_clearing",
    createdAt: args.now,
  });

  if (periodAggregateDeltas.size > 0) {
    if (aggregatePeriodKey) {
      const primary = periodAggregateDeltas.get(aggregatePeriodKey);
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: aggregatePeriodKey,
        providerMode,
        cadence: primary?.cadence ?? settlementCadence,
        saasFeePerStudentKobo: primary?.targetKobo ?? settlementRate,
        now: args.now,
        autoCollectedSplitsDelta: primary?.appliedSaas ?? 0,
        overcollectedCreditDelta: primary?.duplicateSaas ?? 0,
        settledStudentCountDelta: primary?.settledDelta ?? 0,
        partiallySettledStudentCountDelta: primary?.partialDelta ?? 0,
        convenienceMarginDelta: args.meloConvenienceFeeKobo,
        paystackFeeVarianceDelta: feeVarianceKobo ?? 0,
      });
    }
    for (const [periodKey, delta] of periodAggregateDeltas.entries()) {
      if (periodKey === aggregatePeriodKey) continue;
      if (
        delta.appliedSaas === 0 &&
        delta.duplicateSaas === 0 &&
        delta.settledDelta === 0 &&
        delta.partialDelta === 0
      ) {
        continue;
      }
      await upsertPeriodAggregateDelta(ctx, {
        schoolId: args.schoolId,
        billingPeriodKey: periodKey,
        providerMode,
        cadence: delta.cadence,
        saasFeePerStudentKobo: delta.targetKobo,
        now: args.now,
        autoCollectedSplitsDelta: delta.appliedSaas,
        overcollectedCreditDelta: delta.duplicateSaas,
        settledStudentCountDelta: delta.settledDelta,
        partiallySettledStudentCountDelta: delta.partialDelta,
        convenienceMarginDelta: 0,
        paystackFeeVarianceDelta: 0,
      });
    }
  } else if (aggregatePeriodKey) {
    await upsertPeriodAggregateDelta(ctx, {
      schoolId: args.schoolId,
      billingPeriodKey: aggregatePeriodKey,
      providerMode,
      cadence: settlementCadence,
      saasFeePerStudentKobo: settlementRate,
      now: args.now,
      autoCollectedSplitsDelta: appliedSaasFeeKobo,
      overcollectedCreditDelta: duplicateSaasCreditKobo,
      settledStudentCountDelta: settledCountDelta,
      partiallySettledStudentCountDelta: partialCountDelta,
      convenienceMarginDelta: args.meloConvenienceFeeKobo,
      paystackFeeVarianceDelta: feeVarianceKobo ?? 0,
    });
  }

  return { duplicateSaasCreditKobo, appliedSaasFeeKobo, settlementId };
}

/**
 * Handles verified `refund.processed` and merchant-accepted `charge.dispute.resolve` events:
 * 1. If the original settlement has not arrived yet (out-of-order webhook), persists the reversal
 *    in `pendingSettlementReversals` so delayed `charge.success` applies it atomically.
 * 2. Appends an idempotent negative `settlementLegs` entry (`refund` | `dispute`).
 * 3. Reopens the invoice for the refunded school share through the invoice ledger writer.
 * 4. On full reversal, reverses only this settlement's exact `appliedSaasFeeKobo` from `collectedViaSplitKobo`
 *    and `duplicateSaasCreditKobo` from `overcollectedKobo`, and updates `schoolReceivablesPeriodAggregates`.
 */
export async function applyVerifiedRefundOrDisputeToSplitLedger(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    transactionRef: string;
    providerMode?: ProviderMode;
    routingMode?: RoutingMode;
    currency?: string;
    allowLegacyModeA?: boolean;
    kind: "refund" | "dispute";
    refundedAmountKobo: number;
    evidenceReference: string;
    now: number;
  },
): Promise<"reconciled" | "legacy_reconciled" | "pending" | "ignored"> {
  const providerMode: ProviderMode = args.providerMode ?? "test";
  const absRefunded = Math.abs(args.refundedAmountKobo);
  if (!Number.isSafeInteger(absRefunded) || absRefunded <= 0) return "ignored";

  const settlement = await ctx.db
    .query("settlementLedgers")
    .withIndex("by_school_and_ref", (q) =>
      q.eq("schoolId", args.schoolId).eq("transactionRef", args.transactionRef),
    )
    .first();

  if (!settlement) {
    // Older Mode A payments can have an invoice ledger entry without a settlement snapshot.
    const entry = args.allowLegacyModeA && args.routingMode !== "mode_b_split"
      ? await ledgerBySettlement(ctx, args.schoolId, "paystack", args.transactionRef)
      : null;
    if (entry?.kind === "payment" && entry.paymentId) {
      const receipt = await ctx.db.get("billingPayments", entry.paymentId);
      if (!receipt || receipt.routingMode === "mode_b_split" || (entry.providerMode ?? "test") !== providerMode ||
          (args.currency !== undefined && entry.currency !== args.currency)) return "ignored";
      const idempotencyKey = `gateway:refund:${providerMode}:${args.evidenceReference}`;
      if (await ledgerByKey(ctx, args.schoolId, idempotencyKey) || await paymentReversal(ctx, entry.paymentId)) {
        return "legacy_reconciled";
      }
      const { refunded } = await paymentRefundTotals(ctx, entry);
      const cumulativeRefundMinor = refunded + Math.min(absRefunded, entry.amountMinor - refunded);
      await postLedgerEntry(ctx, {
        schoolId: args.schoolId,
        actor: { role: "paystack" },
        reason: `Verified Paystack ${args.kind}`,
        externalReference: args.evidenceReference,
        reversesEntryId: entry._id,
        idempotencyKey,
        request: JSON.stringify([entry._id, args.evidenceReference, cumulativeRefundMinor]),
        ...(cumulativeRefundMinor === entry.amountMinor
          ? { kind: "reversal" as const }
          : { kind: "payment_refund" as const, cumulativeRefundMinor }),
      });
      return "legacy_reconciled";
    }

    // Out-of-order refund/dispute before charge.success: persist idempotently for deferred reconciliation.
    const existingPending = await ctx.db
      .query("pendingSettlementReversals")
      .withIndex("by_school_and_evidence", (q) =>
        q.eq("schoolId", args.schoolId).eq("evidenceReference", args.evidenceReference),
      )
      .filter((q) => q.eq(q.field("providerMode"), providerMode))
      .first();
    if (existingPending && existingPending.transactionRef !== args.transactionRef) return "ignored";
    if (!existingPending) {
      await ctx.db.insert("pendingSettlementReversals", {
        schoolId: args.schoolId,
        transactionRef: args.transactionRef,
        providerMode,
        kind: args.kind,
        refundedAmountKobo: absRefunded,
        currency: args.currency,
        routingMode: args.routingMode,
        evidenceReference: args.evidenceReference,
        status: "pending",
        createdAt: args.now,
      });
    }
    return "pending";
  }
  const isSchoolFee = settlement.transactionKind === "school_fee" || settlement.transactionKind === undefined;
  const entry = isSchoolFee ? await ledgerBySettlement(ctx, args.schoolId, "paystack", args.transactionRef) : null;
  if ((settlement.providerMode ?? entry?.providerMode ?? "test") !== providerMode ||
      (args.routingMode !== undefined && settlement.routingMode !== args.routingMode) ||
      (args.currency !== undefined && settlement.currency !== args.currency)) return "ignored";

  const alreadyRecorded = await ctx.db.query("settlementLegs")
    .withIndex("by_settlementId", (q) => q.eq("settlementId", settlement._id))
    .filter((q) => q.eq(q.field("evidenceReference"), args.evidenceReference))
    .first();
  if (alreadyRecorded) return "reconciled";

  const gross = settlement.grossAmountKobo;
  let previousRefundedKobo = settlement.refundedGrossKobo ?? 0;
  if (settlement.refundedGrossKobo === undefined) {
    // Older settlement rows only have the append-only legs. Initialize the total from them once.
    const history = await ctx.db.query("settlementLegs")
      .withIndex("by_settlementId", (q) => q.eq("settlementId", settlement._id))
      .take(1_001);
    if (history.length > 1_000) throw new ConvexError("Settlement refund history requires review");
    for (const leg of history) {
      if (leg.kind === "refund" || leg.kind === "dispute") {
        previousRefundedKobo += Math.min(Math.abs(leg.amountMinor), Math.max(0, gross - previousRefundedKobo));
      }
    }
  }
  const cumulativeRefundedKobo = previousRefundedKobo + Math.min(absRefunded, Math.max(0, gross - previousRefundedKobo));
  const isFullReversal = cumulativeRefundedKobo >= gross;
  const signedAmount = -absRefunded;
  await ctx.db.insert("settlementLegs", {
    schoolId: args.schoolId,
    settlementId: settlement._id,
    kind: args.kind,
    amountMinor: signedAmount,
    evidenceReference: args.evidenceReference,
    createdAt: args.now,
  });

  await ctx.db.patch(settlement._id, {
    refundedGrossKobo: cumulativeRefundedKobo,
    ...(args.kind === "dispute" ? { status: "held_dispute" } : {}),
  });

  if (isSchoolFee) {
    const schoolPayment = settlement.routingMode === "mode_b_split" ? settlement.netPayoutKobo : gross;
    if (entry?.kind === "payment" && entry.paymentId && (entry.providerMode ?? "test") === providerMode &&
        entry.amountMinor === schoolPayment && entry.currency === settlement.currency &&
        !(await paymentReversal(ctx, entry.paymentId))) {
      const reversal = {
        schoolId: args.schoolId,
        actor: { role: "paystack" },
        reason: `Verified Paystack ${args.kind}`,
        externalReference: args.evidenceReference,
        reversesEntryId: entry._id,
        idempotencyKey: `gateway:refund:${providerMode}:${args.evidenceReference}`,
        request: JSON.stringify([entry._id, args.evidenceReference, cumulativeRefundedKobo]),
      };
      if (isFullReversal) {
        await postLedgerEntry(ctx, { ...reversal, kind: "reversal" });
      } else {
        // Round the cumulative school share, not each refund, so rounding cannot accumulate.
        const cumulativeRefundMinor = Number(
          (BigInt(cumulativeRefundedKobo) * BigInt(entry.amountMinor) + BigInt(gross) / BigInt(2)) / BigInt(gross),
        );
        if (cumulativeRefundMinor > 0) {
          await postLedgerEntry(ctx, { ...reversal, kind: "payment_refund", cumulativeRefundMinor });
        }
      }
    }
  }

  if (isFullReversal && !settlement.saasReopenedAt) {
    const settlementMode: ProviderMode = settlement.providerMode ?? providerMode;
    const routing = await resolveEffectiveSchoolRouting(ctx, args.schoolId);

    if (settlement.periodAllocations && settlement.periodAllocations.length > 0 && settlement.studentId) {
      for (const entry of settlement.periodAllocations) {
        const duplicateToReverse = entry.duplicateSaasCreditKobo ?? 0;
        const appliedToReverse =
          entry.appliedSaasFeeKobo !== undefined
            ? entry.appliedSaasFeeKobo
            : Math.max(0, entry.meloSaasFeeKobo - duplicateToReverse);
        await reverseSinglePeriodSaasLedgerUpdate(ctx, {
          schoolId: args.schoolId,
          studentId: settlement.studentId,
          billingPeriodKey: entry.billingPeriodKey,
          providerMode: settlementMode,
          cadence: entry.cadence,
          targetKobo: entry.targetKobo,
          appliedToReverse,
          duplicateToReverse,
          now: args.now,
        });
      }
      await ctx.db.patch(settlement._id, { saasReopenedAt: args.now });
    } else {
      const duplicateToReverse = settlement.duplicateSaasCreditKobo ?? 0;
      const appliedToReverse =
        settlement.appliedSaasFeeKobo !== undefined
          ? settlement.appliedSaasFeeKobo
          : Math.max(0, (settlement.meloSaasFeeKobo ?? 0) - duplicateToReverse);

      if (
        (appliedToReverse > 0 || duplicateToReverse > 0) &&
        settlement.studentId &&
        settlement.billingPeriodKey
      ) {
        await reverseSinglePeriodSaasLedgerUpdate(ctx, {
          schoolId: args.schoolId,
          studentId: settlement.studentId,
          billingPeriodKey: settlement.billingPeriodKey,
          providerMode: settlementMode,
          cadence: routing.billingCadence,
          targetKobo: routing.saasFeePerStudentKobo,
          appliedToReverse,
          duplicateToReverse,
          now: args.now,
        });
      }
      await ctx.db.patch(settlement._id, { saasReopenedAt: args.now });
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

  return "reconciled";
}

/** Drains verified refunds/disputes once the charge has posted or a transfer has been matched. */
export async function applyPendingSettlementReversalsForRef(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    transactionRef: string;
    providerMode: ProviderMode;
    now: number;
  },
): Promise<void> {
  const pending = await ctx.db
    .query("pendingSettlementReversals")
    .withIndex("by_school_and_ref", (q) =>
      q.eq("schoolId", args.schoolId).eq("transactionRef", args.transactionRef),
    )
    .filter((q) => q.and(q.eq(q.field("status"), "pending"), q.eq(q.field("providerMode"), args.providerMode)))
    .take(50);

  for (const row of pending) {
    const result = await applyVerifiedRefundOrDisputeToSplitLedger(ctx, {
      schoolId: args.schoolId,
      transactionRef: args.transactionRef,
      providerMode: args.providerMode,
      routingMode: row.routingMode,
      currency: row.currency,
      allowLegacyModeA: true,
      kind: row.kind,
      refundedAmountKobo: row.refundedAmountKobo,
      evidenceReference: row.evidenceReference,
      now: args.now,
    });
    if (result === "reconciled" || result === "legacy_reconciled") {
      await ctx.db.patch(row._id, { status: "applied", appliedAt: args.now });
    }
  }
}
