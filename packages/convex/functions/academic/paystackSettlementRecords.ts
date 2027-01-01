import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx, type MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { recordAuditEventHelper } from "./audit";
import { resolveGroupPlatformOperator } from "./groups";
import { isSubaccount, settlementEvidence, type SettlementEvidence } from "./paystackSettlementEvidence";

export const settlementScope = {
  schoolId: v.id("schools"),
  from: v.string(),
  to: v.string(),
  status: v.optional(v.union(v.literal("success"), v.literal("failed"))),
};

async function requireOperator(ctx: QueryCtx | MutationCtx) {
  const operator = await resolveGroupPlatformOperator(ctx);
  if (!operator?.isActive) throw new ConvexError("An active Platform administrator is required.");
  return operator;
}

const runKey = { schoolId: settlementScope.schoolId, idempotencyKey: v.string() };
async function findRun(ctx: QueryCtx | MutationCtx, schoolId: Id<"schools">, idempotencyKey: string) {
  return ctx.db.query("paystackSettlementSyncRuns").withIndex("by_school_and_idempotency_key", q =>
    q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
}

function replay(run: Doc<"paystackSettlementSyncRuns"> | null, request: string) {
  if (!run) return null;
  if (run.request !== request) throw new ConvexError("This sync key was already used for a different request.");
  return { matched: run.matched, updated: run.updated };
}

export const checkRun = internalQuery({
  args: { ...runKey, request: v.string() },
  handler: async (ctx, args) => {
    await requireOperator(ctx);
    return replay(await findRun(ctx, args.schoolId, args.idempotencyKey), args.request);
  },
});

export const listSubaccounts = internalQuery({
  args: { schoolId: settlementScope.schoolId, manual: v.boolean() },
  handler: async (ctx, args) => {
    if (args.manual) await requireOperator(ctx);
    if (!(await ctx.db.get(args.schoolId))) throw new ConvexError("School not found.");
    const [banks, rows] = await Promise.all([
      ctx.db.query("schoolBankAccounts").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).take(50),
      // Recent immutable destinations still work after an account is switched or relinked.
      ctx.db.query("settlementLedgers").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).order("desc").take(1_000),
    ]);
    const codes = new Set<string>();
    for (const bank of banks) {
      if (bank.paystackLiveSubaccountCode && isSubaccount(bank.paystackLiveSubaccountCode)) codes.add(bank.paystackLiveSubaccountCode);
    }
    for (const row of rows) {
      if (row.providerMode === "live" && row.routingMode === "mode_b_split" && row.destinationAccount && isSubaccount(row.destinationAccount)) {
        codes.add(row.destinationAccount);
      }
    }
    if (codes.size > 10) throw new ConvexError("This school has too many payout accounts to sync automatically.");
    return [...codes].sort();
  },
});

const MAX_LEDGER_ROWS_PER_REF = 20;

async function findMatches(ctx: QueryCtx | MutationCtx, schoolId: Id<"schools">, evidence: SettlementEvidence[], observedAt: number) {
  const byRef = new Map<string, SettlementEvidence[]>();
  for (const item of evidence) {
    const existing = byRef.get(item.transactionRef);
    if (existing) existing.push(item);
    else byRef.set(item.transactionRef, [item]);
  }
  const entries = [...byRef.entries()];
  const FIND_MATCHES_CHUNK = 25;
  const matches = [];
  for (let i = 0; i < entries.length; i += FIND_MATCHES_CHUNK) {
    const chunk = entries.slice(i, i + FIND_MATCHES_CHUNK);
    const chunkMatches = await Promise.all(chunk.map(async ([ref, items]) => {
      // Match the subaccount and currency among a bounded set of raw rows; fail closed only past the bound.
      const rows = await ctx.db.query("settlementLedgers").withIndex("by_school_and_ref", q =>
        q.eq("schoolId", schoolId).eq("transactionRef", ref)).take(MAX_LEDGER_ROWS_PER_REF + 1);
      if (rows.length > MAX_LEDGER_ROWS_PER_REF) return null;
      const candidates = rows.filter(row => row.providerMode === "live" && row.routingMode === "mode_b_split" &&
        items.some(item => item.subaccount === row.destinationAccount && item.currency === row.currency));
      if (candidates.length !== 1) return null;
      const [row] = candidates;
      const matching = items.filter(item => item.subaccount === row.destinationAccount && item.currency === row.currency);
      // Do not infer which batch won when Paystack reports multiple batches for one payment.
      const [item] = matching;
      if (matching.some(other => other.batchReference !== item.batchReference || other.status !== item.status ||
        other.payoutDate !== item.payoutDate)) return null;
      if ((row.providerSettlementObservedAt ?? 0) > observedAt ||
        (row.providerSettlementReference && row.providerSettlementReference !== item.batchReference &&
          (row.settledAt ?? row.estimatedSettlementDate ?? 0) >= item.payoutDate) ||
        (row.status === "settled" && row.providerSettlementReference !== item.batchReference && item.status !== "settled")) return null;
      if ((row.refundedGrossKobo ?? 0) > 0 || (row.status === "held_dispute" && !row.providerSettlementObservedAt)) return null;
      const legs = await ctx.db.query("settlementLegs").withIndex("by_settlementId", q => q.eq("settlementId", row._id)).take(101);
      if (legs.length === 101 || legs.some(leg => leg.kind === "refund" || leg.kind === "dispute")) return null;
      const willUpdate = row.status !== item.status || row.providerSettlementReference !== item.batchReference ||
        row.providerClearingCycle !== CLEARING_CYCLE || row.clearingCycle !== "provider_reported" ||
        row.settledAt !== (item.status === "settled" ? item.payoutDate : undefined) ||
        row.estimatedSettlementDate !== (item.status === "settled" ? undefined : item.payoutDate);
      return { ...item, id: row._id, previousStatus: row.status, previousBatch: row.providerSettlementReference ?? null, willUpdate };
    }));
    for (const match of chunkMatches) if (match) matches.push(match);
  }
  return matches.sort((a, b) => a.id.localeCompare(b.id));
}

const CLEARING_CYCLE = "Paystack settlement batch";
const matchArgs = { schoolId: settlementScope.schoolId, evidence: v.array(settlementEvidence), observedAt: v.number() };

export type SettlementMatch = Awaited<ReturnType<typeof findMatches>>[number];
async function fingerprint(matches: SettlementMatch[]) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(matches)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export const previewMatches = internalQuery({
  args: matchArgs,
  handler: async (ctx, args) => {
    await requireOperator(ctx);
    const matches = await findMatches(ctx, args.schoolId, args.evidence, args.observedAt);
    return { matches, previewFingerprint: await fingerprint(matches) };
  },
});

export const applyEvidence = internalMutation({
  args: { ...matchArgs, ...runKey, request: v.string(), previewFingerprint: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const operator = args.previewFingerprint ? await requireOperator(ctx) : null;
    const existing = replay(await findRun(ctx, args.schoolId, args.idempotencyKey), args.request);
    if (existing) return existing;
    const matches = await findMatches(ctx, args.schoolId, args.evidence, args.observedAt);
    if (args.previewFingerprint && args.previewFingerprint !== await fingerprint(matches)) {
      throw new ConvexError("Settlement records changed after the preview. Preview again before syncing.");
    }
    const groupLink = await ctx.db
      .query("schoolGroupBranches")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .unique();
    const audit = {
      schoolId: args.schoolId,
      groupId: groupLink?.groupId ?? null,
      actorKind: operator ? "platform_admin" as const : "system" as const,
      actorPlatformAdminId: operator ? operator._id : null,
      actorEmailSnapshot: operator?.email ?? "billing-system@melo.internal",
      module: "commercial",
      outcome: "success" as const,
    };
    const changes = matches.filter(match => match.willUpdate);
    const result = { matched: matches.length, updated: changes.length };
    const runId = await ctx.db.insert("paystackSettlementSyncRuns", {
      schoolId: args.schoolId, idempotencyKey: args.idempotencyKey, request: args.request, ...result, createdAt: Date.now(),
    });
    const APPLY_CHUNK_SIZE = 50;
    for (let i = 0; i < matches.length; i += APPLY_CHUNK_SIZE) {
      const chunk = matches.slice(i, i + APPLY_CHUNK_SIZE);
      await Promise.all(
        chunk.map(async (match) => {
          if (!match.willUpdate) {
            // A newer confirmation must also make an older in-flight response stale.
            await ctx.db.patch(match.id, { providerSettlementObservedAt: args.observedAt });
            return;
          }
          await Promise.all([
            ctx.db.patch(match.id, {
              status: match.status,
              clearingCycle: "provider_reported",
              providerSettlementReference: match.batchReference,
              providerClearingCycle: CLEARING_CYCLE,
              settledAt: match.status === "settled" ? match.payoutDate : undefined,
              estimatedSettlementDate: match.status === "settled" ? undefined : match.payoutDate,
              providerSettlementObservedAt: args.observedAt,
            }),
            recordAuditEventHelper(ctx, { ...audit, correlationId: runId, action: "settlement.batch_evidence_applied",
              targetType: "settlementLedger", targetId: match.id, beforeSummary: match.previousStatus, afterSummary: match.status,
              safeSummary: "Applied verified Paystack batch evidence." }),
          ]);
        }),
      );
    }
    await recordAuditEventHelper(ctx, { ...audit, correlationId: runId, action: "settlement.sync_completed",
      targetType: "paystackSettlementSyncRun", targetId: runId, safeSummary: `Matched ${result.matched}; updated ${result.updated}.` });
    return result;
  },
});

export const auditSyncFailure = internalMutation({
  args: { schoolId: settlementScope.schoolId, manual: v.boolean() },
  handler: async (ctx, args) => {
    const operator = args.manual ? await resolveGroupPlatformOperator(ctx) : null;
    if (args.manual && !operator?.isActive) return;
    if (!(await ctx.db.get(args.schoolId))) return;
    await recordAuditEventHelper(ctx, { schoolId: args.schoolId, actorKind: operator ? "platform_admin" : "system",
      actorEmailSnapshot: operator?.email ?? "billing-system@melo.internal", module: "commercial", action: "settlement.sync_failed",
      targetType: "school", targetId: args.schoolId, outcome: "failed", safeSummary: "Paystack settlement sync did not apply any changes." });
  },
});
