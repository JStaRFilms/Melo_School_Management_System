import { ConvexError, v } from "convex/values";
import { internalMutation, query, type MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { isGroupPlatformOperator } from "./groups";
import { requireCapability } from "./rbac";
import { effectiveAllowance } from "./usageEntitlements";

/**
 * Deterministic Usage Metering & Quota Threshold Protection Engine (H8 / MX-13)
 *
 * Invariants:
 * 1. Two-Phase Reservation Pattern: Pre-flight reservation prevents overdrafts
 *    on heavy batch operations (OCR, AI extraction).
 * 2. Strict Threshold Enforcement:
 *    - >= 75%: Warning notice
 *    - >= 90%: Urgent warning banner
 *    - >= 100% or Shortfall: Hard-stop execution denial.
 * 3. Zero Raw Payload Leakage: usageEvents strictly logs pseudonymized accounting metadata;
 *    zero raw prompt texts or document bodies are ever stored in billing tables.
 */

export type MeterType = "ai_tokens" | "ocr_pages" | "storage_bytes";

export type ThresholdAlertLevel =
  | "normal"
  | "notice_75"
  | "warning_90"
  | "hard_stop";

export interface QuotaReservationResult {
  allowed: boolean;
  status: Doc<"usageQuotaReservations">["status"];
  reservationId: string;
  shortfall?: number;
  thresholdAlert: ThresholdAlertLevel;
  allocatedUnits: number;
  consumedUnits: number;
  reservedUnits: number;
  availableUnits: number;
  currentUtilizationPercent: number;
}

/**
 * Calculates the threshold alert tier based on utilization percentage.
 */
export function calculateThresholdAlert(
  utilizationPercent: number,
  thresholds: { warning: number; critical: number; stop: number } = { warning: 75, critical: 90, stop: 100 }
): ThresholdAlertLevel {
  if (utilizationPercent >= thresholds.stop) return "hard_stop";
  if (utilizationPercent >= thresholds.critical) return "warning_90";
  if (utilizationPercent >= thresholds.warning) return "notice_75";
  return "normal";
}

function reservationResult(reservation: Doc<"usageQuotaReservations">): QuotaReservationResult {
  return {
    allowed: reservation.allowed,
    status: reservation.status,
    reservationId: reservation.idempotencyKey,
    shortfall: reservation.shortfall,
    thresholdAlert: reservation.allowed ? calculateThresholdAlert(reservation.utilizationPercent) : "hard_stop",
    allocatedUnits: reservation.allocatedUnits,
    consumedUnits: reservation.consumedUnits,
    reservedUnits: reservation.reservedUnits,
    availableUnits: reservation.availableUnits,
    currentUtilizationPercent: reservation.utilizationPercent,
  };
}

/**
 * Allocates or tops up usage quota for a school meter.
 */
export const allocateQuota = internalMutation({
  args: {
    schoolId: v.id("schools"),
    meterType: v.union(
      v.literal("ai_tokens"),
      v.literal("ocr_pages"),
      v.literal("storage_bytes")
    ),
    allocatedUnits: v.number(),
    resetCadence: v.optional(
      v.union(
        v.literal("monthly"),
        v.literal("termly"),
        v.literal("prepaid_pack")
      )
    ),
    warningThresholdPercent: v.optional(v.number()),
    criticalThresholdPercent: v.optional(v.number()),
    hardStopThresholdPercent: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!Number.isSafeInteger(args.allocatedUnits) || args.allocatedUnits <= 0) {
      throw new ConvexError("Allocated units must be greater than zero");
    }

    const warning = args.warningThresholdPercent ?? 75;
    const critical = args.criticalThresholdPercent ?? 90;
    const stop = args.hardStopThresholdPercent ?? 100;
    if (warning !== 75 || critical !== 90 || stop !== 100) {
      throw new ConvexError("Custom thresholds require versioned plan entitlement support; only 75/90/100 is supported");
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("usageMeterAllocations")
      .withIndex("by_school_and_meter", (q) =>
        q.eq("schoolId", args.schoolId).eq("meterType", args.meterType)
      )
      .first();

    if (existing) {
      if (!Number.isSafeInteger(existing.allocatedUnits + args.allocatedUnits)) {
        throw new ConvexError("Allocation exceeds safe integer range");
      }
      await ctx.db.patch(existing._id, {
        allocatedUnits: existing.allocatedUnits + args.allocatedUnits,
        warningThresholdPercent:
          args.warningThresholdPercent ?? existing.warningThresholdPercent ?? 75,
        criticalThresholdPercent:
          args.criticalThresholdPercent ?? existing.criticalThresholdPercent ?? 90,
        hardStopThresholdPercent:
          args.hardStopThresholdPercent ?? existing.hardStopThresholdPercent ?? 100,
        updatedAt: now,
      });
      return await ctx.db.get(existing._id);
    } else {
      const id = await ctx.db.insert("usageMeterAllocations", {
        schoolId: args.schoolId,
        meterType: args.meterType,
        allocatedUnits: args.allocatedUnits,
        consumedUnits: 0,
        activeStorageBytes: 0,
        trashStorageBytes: 0,
        tempStorageBytes: 0,
        reservedUnits: 0,
        warningThresholdPercent: args.warningThresholdPercent ?? 75,
        criticalThresholdPercent: args.criticalThresholdPercent ?? 90,
        hardStopThresholdPercent: args.hardStopThresholdPercent ?? 100,
        resetCadence: args.resetCadence ?? "termly",
        lastResetAt: now,
        updatedAt: now,
      });
      return await ctx.db.get(id);
    }
  },
});

/**
 * Pre-flight quota reservation before executing expensive AI/OCR/storage tasks.
 * Validates available quota.
 * Returns { allowed: false, shortfall, thresholdAlert: "hard_stop" } if balance exceeded.
 * Atomically increments reservedUnits if quota is sufficient.
 */
export async function reserveUsageQuotaHelper(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    meterType: MeterType;
    unitsRequested: number;
    idempotencyKey: string;
    operationName: string;
  },
): Promise<QuotaReservationResult> {
  if (!Number.isSafeInteger(args.unitsRequested) || args.unitsRequested <= 0) throw new ConvexError("Units requested must be a positive safe integer");
  if (!args.idempotencyKey.trim() || args.idempotencyKey.length > 128 || !args.operationName.trim() || args.operationName.length > 128) {
    throw new ConvexError("Bounded operation and idempotency identifiers are required");
  }

  const existing = await ctx.db
    .query("usageQuotaReservations")
    .withIndex("by_school_and_meter_and_idempotency_key", (q) =>
      q.eq("schoolId", args.schoolId).eq("meterType", args.meterType).eq("idempotencyKey", args.idempotencyKey)
    )
    .unique();
  if (existing) {
    if (existing.unitsReserved !== args.unitsRequested || existing.operationName !== args.operationName) {
      throw new ConvexError("Idempotency key is already bound to a different usage reservation");
    }
    return reservationResult(existing);
  }

  const now = Date.now();
  const allocation = await ctx.db
    .query("usageMeterAllocations")
    .withIndex("by_school_and_meter", (q) =>
      q.eq("schoolId", args.schoolId).eq("meterType", args.meterType)
    )
    .first();
  const allocatedUnits = allocation?.allocatedUnits ?? 0;
  const consumedUnits = allocation?.consumedUnits ?? 0;
  const currentReservedUnits = allocation?.reservedUnits ?? 0;
  const availableUnits = Math.max(0, allocatedUnits - consumedUnits - currentReservedUnits);
  const allowed = args.unitsRequested <= availableUnits;
  const reservedUnits = allowed ? currentReservedUnits + args.unitsRequested : currentReservedUnits;
  const utilizationPercent = allocatedUnits === 0
    ? 100
    : Math.min(100, Math.round(((consumedUnits + reservedUnits) / allocatedUnits) * 100));
  const shortfall = allowed ? undefined : args.unitsRequested - availableUnits;

  if (allowed && allocation) {
    await ctx.db.patch(allocation._id, { reservedUnits, updatedAt: now });
  }
  const reservationDoc = {
    schoolId: args.schoolId,
    meterType: args.meterType,
    idempotencyKey: args.idempotencyKey,
    operationName: args.operationName,
    unitsReserved: args.unitsRequested,
    status: (allowed ? "reserved" : "rejected") as Doc<"usageQuotaReservations">["status"],
    allowed,
    shortfall,
    allocatedUnits,
    consumedUnits,
    reservedUnits,
    availableUnits: allowed ? availableUnits - args.unitsRequested : availableUnits,
    utilizationPercent,
    createdAt: now,
    updatedAt: now,
  };
  const reservationId = await ctx.db.insert("usageQuotaReservations", reservationDoc);
  return reservationResult({ ...reservationDoc, _id: reservationId, _creationTime: now });
}

export const reserveUsageQuota = internalMutation({
  args: {
    schoolId: v.id("schools"),
    meterType: v.union(
      v.literal("ai_tokens"),
      v.literal("ocr_pages"),
      v.literal("storage_bytes")
    ),
    unitsRequested: v.number(),
    idempotencyKey: v.string(),
    operationName: v.string(),
  },
  handler: async (ctx, args): Promise<QuotaReservationResult> => {
    return await reserveUsageQuotaHelper(ctx, args);
  },
});

export async function commitUsageQuotaHelper(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    meterType: MeterType;
    idempotencyKey: string;
    operationName: string;
    description: string;
    actualUnits: number;
    measurementMetadata: {
      source: string;
      measuredAt: number;
      reference?: string;
    };
    actorUserId?: Id<"users">;
    actorPersonId?: Id<"persons">;
  },
) {
  if (!Number.isSafeInteger(args.actualUnits) || args.actualUnits < 0) {
    throw new ConvexError("Actual usage must be a non-negative safe integer");
  }
  const reservation = await ctx.db.query("usageQuotaReservations")
    .withIndex("by_school_and_meter_and_idempotency_key", (q) => q.eq("schoolId", args.schoolId).eq("meterType", args.meterType).eq("idempotencyKey", args.idempotencyKey))
    .unique();
  if (!reservation || !reservation.allowed) throw new ConvexError("Usage reservation was not accepted");
  if (reservation.operationName !== args.operationName) throw new ConvexError("Reservation operation does not match");
  if (args.actualUnits > reservation.unitsReserved) throw new ConvexError("Actual usage exceeds the validated reservation");
  if (reservation.status === "committed") {
    if (reservation.actualUnits !== args.actualUnits) throw new ConvexError("Committed actual usage does not match this idempotency key");
    return { success: true, totalConsumed: reservation.consumedUnits, reservedUnits: reservation.reservedUnits, remainingUnits: reservation.availableUnits, allocatedUnits: reservation.allocatedUnits, utilizationPercent: reservation.utilizationPercent };
  }
  if (reservation.status !== "reserved") throw new ConvexError("Only reserved usage can be committed");

  const allocation = await ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", (q) => q.eq("schoolId", args.schoolId).eq("meterType", args.meterType)).first();
  if (!allocation || allocation.reservedUnits < reservation.unitsReserved) throw new ConvexError("Usage reservation is no longer available");
  const now = Date.now();
  // Settle the exact measured amount and release the entire held amount in the
  // same transaction; the unused portion never becomes consumed quota.
  const reservedUnits = allocation.reservedUnits - reservation.unitsReserved;
  const consumedUnits = allocation.consumedUnits + args.actualUnits;
  const availableUnits = Math.max(0, allocation.allocatedUnits - consumedUnits - reservedUnits);
  const utilizationPercent = allocation.allocatedUnits === 0 ? 100 : Math.min(100, Math.round(((consumedUnits + reservedUnits) / allocation.allocatedUnits) * 100));
  const activeStorageBytes = args.meterType === "storage_bytes"
    ? (allocation.activeStorageBytes ?? 0) + args.actualUnits
    : allocation.activeStorageBytes;
  await Promise.all([
    ctx.db.patch(allocation._id, {
      reservedUnits,
      consumedUnits,
      ...(activeStorageBytes !== undefined ? { activeStorageBytes } : {}),
      updatedAt: now,
    }),
    ctx.db.insert("usageEvents", { schoolId: args.schoolId, meterType: args.meterType, unitsDelta: args.actualUnits, reservationId: args.idempotencyKey, measurementMetadata: args.measurementMetadata, actorUserId: args.actorUserId, actorPersonId: args.actorPersonId, operationName: args.operationName, description: args.description, timestamp: now }),
    ctx.db.patch(reservation._id, { status: "committed", actualUnits: args.actualUnits, measurementMetadata: args.measurementMetadata, consumedUnits, reservedUnits, availableUnits, utilizationPercent, committedAt: now, updatedAt: now }),
  ]);
  return { success: true, totalConsumed: consumedUnits, reservedUnits, remainingUnits: availableUnits, allocatedUnits: allocation.allocatedUnits, utilizationPercent };
}

/**
 * Commits reserved units upon successful completion of operation.
 * Decrements reservedUnits, increments consumedUnits, and records pseudonymized usage event.
 * Invariant: ZERO raw document/prompt payloads in billing tables!
 */
export const commitUsageQuota = internalMutation({
  args: {
    schoolId: v.id("schools"),
    meterType: v.union(v.literal("ai_tokens"), v.literal("ocr_pages"), v.literal("storage_bytes")),
    idempotencyKey: v.string(),
    operationName: v.string(),
    description: v.string(),
    actualUnits: v.number(),
    measurementMetadata: v.object({
      source: v.string(),
      measuredAt: v.number(),
      reference: v.optional(v.string()),
    }),
    actorUserId: v.optional(v.id("users")),
    actorPersonId: v.optional(v.id("persons")),
  },
  handler: async (ctx, args) => {
    return await commitUsageQuotaHelper(ctx, args);
  },
});

export async function releaseUsageQuotaHelper(
  ctx: MutationCtx,
  args: {
    schoolId: Id<"schools">;
    meterType: MeterType;
    idempotencyKey: string;
  },
) {
  const reservation = await ctx.db.query("usageQuotaReservations")
    .withIndex("by_school_and_meter_and_idempotency_key", (q) => q.eq("schoolId", args.schoolId).eq("meterType", args.meterType).eq("idempotencyKey", args.idempotencyKey))
    .unique();
  if (!reservation || !reservation.allowed) throw new ConvexError("Usage reservation was not accepted");
  if (reservation.status === "released") return { success: true, reservedUnits: reservation.reservedUnits, remainingUnits: reservation.availableUnits, allocatedUnits: reservation.allocatedUnits };

  const allocation = await ctx.db.query("usageMeterAllocations").withIndex("by_school_and_meter", (q) => q.eq("schoolId", args.schoolId).eq("meterType", args.meterType)).first();
  if (!allocation) throw new ConvexError("Usage allocation is no longer available");
  const now = Date.now();

  if (reservation.status === "committed" && args.meterType === "storage_bytes") {
    const actualUnits = reservation.actualUnits ?? 0;
    const activeStorageBytes = allocation.activeStorageBytes ?? 0;
    if (allocation.consumedUnits < actualUnits || activeStorageBytes < actualUnits) {
      throw new ConvexError("Committed storage usage cannot be safely reversed");
    }
    const consumedUnits = allocation.consumedUnits - actualUnits;
    const nextActiveStorageBytes = activeStorageBytes - actualUnits;
    const availableUnits = Math.max(0, allocation.allocatedUnits - consumedUnits - allocation.reservedUnits);
    const utilizationPercent = allocation.allocatedUnits === 0
      ? 100
      : Math.min(100, Math.round(((consumedUnits + allocation.reservedUnits) / allocation.allocatedUnits) * 100));
    await Promise.all([
      ctx.db.patch(allocation._id, {
        consumedUnits,
        activeStorageBytes: nextActiveStorageBytes,
        updatedAt: now,
      }),
      ctx.db.insert("usageEvents", {
        schoolId: args.schoolId,
        meterType: args.meterType,
        unitsDelta: -actualUnits,
        reservationId: args.idempotencyKey,
        measurementMetadata: {
          source: "committed_storage_rollback",
          measuredAt: now,
        },
        operationName: reservation.operationName,
        description: "Reversed storage usage after upload cleanup",
        timestamp: now,
      }),
      ctx.db.patch(reservation._id, {
        status: "released",
        consumedUnits,
        reservedUnits: allocation.reservedUnits,
        availableUnits,
        utilizationPercent,
        releasedAt: now,
        updatedAt: now,
      }),
    ]);
    return { success: true, reservedUnits: allocation.reservedUnits, remainingUnits: availableUnits, allocatedUnits: allocation.allocatedUnits };
  }

  if (reservation.status !== "reserved") throw new ConvexError("Only reserved usage can be released");
  if (allocation.reservedUnits < reservation.unitsReserved) throw new ConvexError("Usage reservation is no longer available");
  const reservedUnits = allocation.reservedUnits - reservation.unitsReserved;
  const availableUnits = Math.max(0, allocation.allocatedUnits - allocation.consumedUnits - reservedUnits);
  await Promise.all([
    ctx.db.patch(allocation._id, { reservedUnits, updatedAt: now }),
    ctx.db.patch(reservation._id, { status: "released", reservedUnits, availableUnits, utilizationPercent: Math.min(100, Math.round(((allocation.consumedUnits + reservedUnits) / allocation.allocatedUnits) * 100)), releasedAt: now, updatedAt: now }),
  ]);
  return { success: true, reservedUnits, remainingUnits: availableUnits, allocatedUnits: allocation.allocatedUnits };
}

/**
 * Releases reserved units if an operation fails or is aborted.
 */
export const releaseUsageQuota = internalMutation({
  args: {
    schoolId: v.id("schools"),
    meterType: v.union(v.literal("ai_tokens"), v.literal("ocr_pages"), v.literal("storage_bytes")),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    return await releaseUsageQuotaHelper(ctx, args);
  },
});

/**
 * Returns current consumption, allocation, and alerts at 75%, 90%, 100%.
 */
export const getUsageStatus = query({
  args: {
    schoolId: v.id("schools"),
    meterType: v.optional(
      v.union(
        v.literal("ai_tokens"),
        v.literal("ocr_pages"),
        v.literal("storage_bytes")
      )
    ),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, "finance.reports.view");
    let allocations: Doc<"usageMeterAllocations">[] = [];

    if (args.meterType) {
      const matches = await ctx.db
        .query("usageMeterAllocations")
        .withIndex("by_school_and_meter", (q) =>
          q.eq("schoolId", args.schoolId).eq("meterType", args.meterType!)
        )
        .take(2);
      if (matches.length > 1) throw new ConvexError("Duplicate usage allocations require reconciliation");
      if (matches[0]) allocations.push(matches[0]);
    } else {
      allocations = await ctx.db
        .query("usageMeterAllocations")
        .withIndex("by_school_and_meter", (q) => q.eq("schoolId", args.schoolId))
        .take(4);
      const meterTypes = new Set(allocations.map((allocation) => allocation.meterType));
      if (allocations.length > 3 || meterTypes.size !== allocations.length)
        throw new ConvexError("Duplicate usage allocations require reconciliation");
    }

    const results = await Promise.all(allocations.map(async (alloc) => {
      const cycle = alloc.cycleId ? await ctx.db.get(alloc.cycleId) : null;
      const effective = cycle ? await effectiveAllowance(ctx, cycle, alloc.meterType) : null;
      const allocatedUnits = effective?.allocatedUnits ?? alloc.allocatedUnits;
      const warning = cycle?.entitlement.warningPercent ?? alloc.warningThresholdPercent ?? 75;
      const critical = cycle?.entitlement.criticalPercent ?? alloc.criticalThresholdPercent ?? 90;
      const activeUsed = alloc.consumedUnits + alloc.reservedUnits;
      const availableUnits = Math.max(
        0,
        allocatedUnits - alloc.consumedUnits - alloc.reservedUnits
      );
      const rawUtilizationPercent =
        allocatedUnits > 0 ? (activeUsed / allocatedUnits) * 100 : 100;
      const utilizationPercent = Math.min(100, Math.round(rawUtilizationPercent));
      const isHardStopped = availableUnits === 0;
      const thresholdAlert = isHardStopped
        ? "hard_stop"
        : calculateThresholdAlert(rawUtilizationPercent, {
            warning,
            critical,
            stop: Number.POSITIVE_INFINITY,
          });

      return {
        meterType: alloc.meterType,
        allocatedUnits,
        baseUnits: effective?.baseUnits ?? null,
        graceUnits: effective?.graceUnits ?? null,
        topUpUnits: effective?.topUpUnits ?? null,
        exceptionUnits: effective?.exceptionUnits ?? null,
        poolUnits: effective?.poolUnits ?? null,
        consumedUnits: alloc.consumedUnits,
        activeStorageBytes: alloc.activeStorageBytes ?? null,
        trashStorageBytes: alloc.trashStorageBytes ?? null,
        tempStorageBytes: alloc.tempStorageBytes ?? null,
        reservedUnits: alloc.reservedUnits,
        availableUnits,
        utilizationPercent,
        thresholdAlert,
        isHardStopped,
        isCritical90: !isHardStopped && rawUtilizationPercent >= critical,
        isWarning75:
          rawUtilizationPercent >= warning && rawUtilizationPercent < critical,
        resetCadence: alloc.resetCadence,
        lastResetAt: alloc.lastResetAt,
      };
    }));

    return results;
  },
});

/**
 * Lists pseudonymized usage events for billing transparency.
 */
export const listUsageEvents = query({
  args: {
    schoolId: v.id("schools"),
    meterType: v.optional(
      v.union(
        v.literal("ai_tokens"),
        v.literal("ocr_pages"),
        v.literal("storage_bytes")
      )
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, args.schoolId, "finance.reports.view");
    if (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || args.limit < 1)) throw new ConvexError("Limit must be a positive integer");
    const limit = Math.min(args.limit ?? 50, 100);

    let queryBuilder = ctx.db
      .query("usageEvents")
      .withIndex("by_school_and_timestamp", (q) => q.eq("schoolId", args.schoolId));

    if (args.meterType) {
      queryBuilder = ctx.db
        .query("usageEvents")
        .withIndex("by_school_and_meter", (q) =>
          q.eq("schoolId", args.schoolId).eq("meterType", args.meterType!)
        );
    }

    return await queryBuilder.order("desc").take(limit);
  },
});

/** Trusted adapter seam only; this does not charge customers or prove a provider is connected. */
export const recordProviderCost = internalMutation({
  args: {
    schoolId: v.id("schools"), operationId: v.string(), evidenceId: v.string(),
    provider: v.string(), model: v.string(),
    outcome: v.union(v.literal("succeeded"), v.literal("failed"), v.literal("unknown")),
    currency: v.string(), costMinor: v.number(),
    inputTokens: v.optional(v.number()), outputTokens: v.optional(v.number()),
    pages: v.optional(v.number()), bytes: v.optional(v.number()), measuredAt: v.number(),
  },
  handler: async (ctx, args) => {
    const evidenceId = args.evidenceId.trim();
    const provider = args.provider.trim();
    for (const value of [args.operationId, evidenceId, provider, args.model]) {
      if (!value.trim() || value.length > 128) throw new ConvexError("Bounded accounting identifiers required");
    }
    if (!/^[A-Z]{3}$/.test(args.currency)) throw new ConvexError("Explicit uppercase currency required");
    for (const value of [args.costMinor, args.inputTokens, args.outputTokens, args.pages, args.bytes, args.measuredAt]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new ConvexError("Cost and dimensions must be non-negative safe integers");
    }
    if (!(await ctx.db.get(args.schoolId))) throw new ConvexError("School not found");
    const normalized = { ...args, evidenceId, provider };
    const existing = await ctx.db.query("usageProviderCosts")
      .withIndex("by_provider_and_evidenceId", q => q.eq("provider", provider).eq("evidenceId", evidenceId)).unique();
    if (existing) {
      const keys: Array<keyof typeof normalized> = ["schoolId", "operationId", "evidenceId", "provider", "model", "outcome", "currency", "costMinor", "inputTokens", "outputTokens", "pages", "bytes", "measuredAt"];
      if (keys.some(key => existing[key] !== normalized[key])) {
        throw new ConvexError("Conflicting provider evidence retry");
      }
      return existing._id;
    }
    return await ctx.db.insert("usageProviderCosts", normalized);
  },
});

export const getPlatformUsageCosts = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    if (!(await isGroupPlatformOperator(ctx))) throw new ConvexError("Forbidden: active Platform authority required");
    const rows = await ctx.db.query("usageProviderCosts")
      .withIndex("by_school_and_measuredAt", q => q.eq("schoolId", args.schoolId))
      .order("desc").take(101);
    return {
      truncated: rows.length > 100,
      providerExecutionAvailable: false,
      rows: rows.slice(0, 100).map(({ evidenceId: _evidence, ...row }) => row),
    };
  },
});
