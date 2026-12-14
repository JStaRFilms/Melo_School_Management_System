import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

export const DIRECT_REFUND_LEG_LIMIT = 2_000;

export async function readDirectRefundEvidence(
  ctx: QueryCtx,
  settlement: Doc<"settlementLedgers">,
  budget: { remaining: number } = { remaining: DIRECT_REFUND_LEG_LIMIT },
) {
  const seen = new Map<string, Pick<Doc<"settlementLegs">, "kind" | "amountMinor">>();
  let legCount = 0;
  let duplicateLegCount = 0;
  let refundedKobo = 0;
  let lastReversalAt = 0;
  let complete = true;
  let conflictingEvidence = false;
  // Stream the active settlement index. The staged evidence index is not readable yet.
  for await (const leg of ctx.db.query("settlementLegs").withIndex("by_settlementId", (q) =>
    q.eq("settlementId", settlement._id))) {
    if (budget.remaining === 0) { complete = false; break; }
    budget.remaining--;
    legCount++;
    if (leg.schoolId !== settlement.schoolId) conflictingEvidence = true;
    const prior = seen.get(leg.evidenceReference);
    if (prior) {
      duplicateLegCount++;
      if (prior.kind !== leg.kind || prior.amountMinor !== leg.amountMinor) conflictingEvidence = true;
      continue;
    }
    seen.set(leg.evidenceReference, { kind: leg.kind, amountMinor: leg.amountMinor });
    if (leg.kind === "adjustment") continue;
    if (!Number.isSafeInteger(leg.amountMinor) || leg.amountMinor >= 0 || !leg.evidenceReference.trim()) {
      conflictingEvidence = true;
      continue;
    }
    refundedKobo += Math.min(-leg.amountMinor, Math.max(0, settlement.grossAmountKobo - refundedKobo));
    lastReversalAt = Math.max(lastReversalAt, leg.createdAt);
  }
  return { seen, legCount, duplicateLegCount, refundedKobo, lastReversalAt, complete, conflictingEvidence };
}

export async function findDirectMeloSettlement(ctx: QueryCtx, schoolId: Id<"schools">, reference: string) {
  const rows = await ctx.db.query("settlementLedgers").withIndex("by_school_and_ref", (q) =>
    q.eq("schoolId", schoolId).eq("transactionRef", reference)).take(2);
  return { settlement: rows[0], ambiguous: rows.length > 1 };
}

export function matchesDirectMeloSettlement(settlement: Doc<"settlementLedgers">, payment: Doc<"platformSchoolPayments">) {
  return settlement.transactionKind === "saas_direct" && settlement.grossAmountKobo === payment.amountKobo &&
    settlement.currency === payment.currency && settlement.billingPeriodKey === payment.billingPeriodKey &&
    (settlement.providerMode ?? "test") === (payment.providerMode ?? "test");
}
