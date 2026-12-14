import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { financeAdjustment } from "../schema/v2Finance";
import { financeActor, financeInvoice, financePage, requireUniqueBatch, runFinanceBatch } from "./billingFinanceAccess";
import { requireCapability } from "./academic/rbac";
import { canReverseLedgerKind, findCompatibleReceipt, financeKey, financeReason, fullLedgerReversal, invoiceVersion, ledgerByKey, ledgerBySettlement, paymentRefundTotals, paystackTransfersForReference, postLedgerEntry, requireActiveSponsorProfile, requirePositiveMinor, splitRefundDeltas } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const scope = { schoolId: v.id("schools") };
const creditArgs = { ...scope, amountMinor: v.number(), reference: v.string(), reason: v.string(),
  evidenceAssetId: v.optional(v.id("schoolAssets")), sponsorProfileId: v.optional(v.id("sponsorProfiles")), paymentMethod: v.optional(v.union(v.literal("cash"), v.literal("bank_transfer"))) };
const allocationArgs = { ...scope, sponsorCreditId: v.id("sponsorCredits"), targets: v.array(financeAdjustment) };
const reversalArgs = { ...scope, entryId: v.id("ledgerEntries") };

async function checkSponsorEvidence(ctx: QueryCtx, schoolId: Id<"schools">, id?: Id<"schoolAssets">) {
  if (!id) return;
  await requireCapability(ctx, schoolId, "assets.download.standard");
  const asset = await ctx.db.get("schoolAssets", id);
  if (!asset || asset.schoolId !== schoolId || asset.isTrashed || asset.archivedAt !== undefined ||
    asset.validationStatus !== "valid" || asset.scanStatus !== "clean") {
    throw new ConvexError("Choose a verified document from this school's files.");
  }
}

export const previewSponsorCredit = query({
  args: creditArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    requirePositiveMinor(args.amountMinor);
    financeReason(args.reason);
    await checkSponsorEvidence(ctx, args.schoolId, args.evidenceAssetId);
    if (args.sponsorProfileId) await requireActiveSponsorProfile(ctx, args.schoolId, args.sponsorProfileId);
    const reference = financeKey(args.reference);
    const existing = await ledgerBySettlement(ctx, args.schoolId, "manual", reference) ||
      await ledgerBySettlement(ctx, args.schoolId, "paystack", reference) ||
      (await paystackTransfersForReference(ctx, args.schoolId, reference)).length ||
      await findCompatibleReceipt(ctx, args.schoolId, "manual", reference) ||
      await findCompatibleReceipt(ctx, args.schoolId, "paystack", reference);
    return { amountMinor: args.amountMinor, currency: "NGN" as const, sponsorProfileId: args.sponsorProfileId, conflict: existing ? "This reference has already been recorded" : null };
  },
});

export const recordSponsorCredit = mutation({
  args: { ...creditArgs, idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const externalReference = financeKey(args.reference);
    const reason = financeReason(args.reason);
    const idempotencyKey = `sponsor:${financeKey(args.idempotencyKey)}`;
    if (!await ledgerByKey(ctx, args.schoolId, idempotencyKey)) await checkSponsorEvidence(ctx, args.schoolId, args.evidenceAssetId);
    const id = await postLedgerEntry(ctx, {
      kind: "sponsor_credit", schoolId: args.schoolId, actor, reason, amountMinor: args.amountMinor,
      externalReference, externalSettlementRef: externalReference, evidenceAssetId: args.evidenceAssetId,
      sponsorPaymentMethod: args.paymentMethod, sponsorProfileId: args.sponsorProfileId, idempotencyKey,
      request: JSON.stringify([args.amountMinor, externalReference, reason, args.evidenceAssetId,
        ...(args.paymentMethod ? [args.paymentMethod] : []),
        ...(args.sponsorProfileId ? [{ sponsorProfileId: args.sponsorProfileId }] : [])]),
    });
    const credit = await ctx.db.query("sponsorCredits").withIndex("by_entry_id", q => q.eq("entryId", id)).unique();
    if (!credit) throw new ConvexError("Sponsor credit not found");
    return credit._id;
  },
});

export const listSponsorCredits = query({
  args: { ...scope, paginationOpts: paginationOptsValidator, availableOnly: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.reports.view");
    const credits = args.availableOnly
      ? ctx.db.query("sponsorCredits").withIndex("by_school_and_remaining_minor", q => q.eq("schoolId", args.schoolId).gt("remainingMinor", 0))
      : ctx.db.query("sponsorCredits").withIndex("by_school", q => q.eq("schoolId", args.schoolId));
    const page = await credits.order("desc").paginate(financePage(args.paginationOpts));
    return { ...page, page: await Promise.all(page.page.map(async credit => {
      const receipt = await ctx.db.get("ledgerEntries", credit.entryId);
      return { ...credit, receipt, reversed: receipt ? (await fullLedgerReversal(ctx, receipt)) !== null : false };
    })) };
  },
});

export const getSponsorCredit = query({
  args: { ...scope, credit: v.union(v.object({ id: v.id("sponsorCredits") }), v.object({ reference: v.string() })) },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.reports.view");
    const credit = "id" in args.credit ? await ctx.db.get("sponsorCredits", args.credit.id) : null;
    const receipt = "reference" in args.credit ? await ledgerBySettlement(ctx, args.schoolId, "manual", financeKey(args.credit.reference))
      : credit?.schoolId === args.schoolId ? await ctx.db.get("ledgerEntries", credit.entryId) : null;
    if (!receipt || receipt.schoolId !== args.schoolId || receipt.kind !== "sponsor_credit") return null;
    const found = credit ?? await ctx.db.query("sponsorCredits").withIndex("by_entry_id", q => q.eq("entryId", receipt._id)).unique();
    return found?.schoolId === args.schoolId ? { ...found, receipt, reversed: (await fullLedgerReversal(ctx, receipt)) !== null } : null;
  },
});

export const listSponsorAllocations = query({
  args: { ...scope, sponsorCreditId: v.id("sponsorCredits"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.reports.view");
    const credit = await ctx.db.get("sponsorCredits", args.sponsorCreditId);
    if (!credit || credit.schoolId !== args.schoolId) throw new ConvexError("Sponsor credit not found");
    // Use bounded school pages while the existing ledger has no active credit-specific index.
    const page = await ctx.db.query("ledgerEntries").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
      .filter(q => q.and(q.eq(q.field("sponsorCreditId"), args.sponsorCreditId), q.eq(q.field("kind"), "sponsor_allocation")))
      .order("desc").paginate(financePage(args.paginationOpts));
    return { ...page, page: await Promise.all(page.page.map(async entry => ({
      entryId: entry._id, invoiceId: entry.invoiceId ?? null,
      amountMinor: entry.amountMinor, receiptNumber: entry.receiptNumber ?? null,
      reversed: (await fullLedgerReversal(ctx, entry)) !== null,
    }))) };
  },
});

async function previewAllocation(ctx: QueryCtx, args: {
  schoolId: Id<"schools">; sponsorCreditId: Id<"sponsorCredits">; targets: { invoiceId: Id<"studentInvoices">; amountMinor: number }[];
}) {
  requireUniqueBatch(args.targets.map(target => target.invoiceId));
  const credit = await ctx.db.get("sponsorCredits", args.sponsorCreditId);
  if (!credit || credit.schoolId !== args.schoolId) throw new ConvexError("Sponsor credit not found");
  let totalMinor = 0;
  const rows = await Promise.all(args.targets.map(async target => {
    requirePositiveMinor(target.amountMinor);
    totalMinor += target.amountMinor;
    const invoice = await financeInvoice(ctx, args.schoolId, target.invoiceId);
    const beforeMinor = nairaToMinor(invoice.balanceDue);
    const conflict = invoice.status === "cancelled" || invoice.status === "draft" ? "Invoice is not open"
      : invoice.manualOutstandingFee ? "This bill requires an oldest-first payment review."
      : invoice.currency !== "NGN" ? "Invoice currency does not match the credit"
      : target.amountMinor > beforeMinor ? "Allocation exceeds the unpaid balance" : null;
    return { invoice, amountMinor: target.amountMinor, beforeMinor, conflict };
  }));
  requirePositiveMinor(totalMinor);
  const version = JSON.stringify([credit.remainingMinor, rows.map(row => invoiceVersion(row.invoice))]);
  return { rows, totalMinor, version, remainingMinor: credit.remainingMinor, conflict: totalMinor > credit.remainingMinor ? "Allocation exceeds the available credit" : null };
}

export const previewSponsorAllocation = query({
  args: allocationArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const { rows, ...summary } = await previewAllocation(ctx, args);
    return { ...summary, rows: rows.map(({ invoice, ...row }) => ({ invoiceId: invoice._id, studentId: invoice.studentId, ...row })) };
  },
});

export const allocateSponsorCredit = mutation({
  args: { ...allocationArgs, reason: v.string(), idempotencyKey: v.string(), reviewedVersion: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const idempotencyKey = `allocation:${financeKey(args.idempotencyKey)}`;
    const reason = financeReason(args.reason);
    const request = JSON.stringify([args.sponsorCreditId, args.targets, reason, ...(args.reviewedVersion ? [args.reviewedVersion] : [])]);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      const preview = await previewAllocation(ctx, args);
      if (args.reviewedVersion !== undefined && preview.version !== args.reviewedVersion) {
        throw new ConvexError("The invoice or available credit changed. Review the allocation again.");
      }
      if (preview.conflict || preview.rows.some(row => row.conflict)) throw new ConvexError("Resolve the allocation conflicts before posting");
      const entryIds = [];
      for (const { invoice, amountMinor } of preview.rows) {
        entryIds.push(await postLedgerEntry(ctx, {
          schoolId: args.schoolId, actor, reason, invoice, amountMinor, kind: "sponsor_allocation",
          sponsorCreditId: args.sponsorCreditId, idempotencyKey: `${idempotencyKey}:${invoice._id}`, request,
        }));
      }
      return entryIds;
    });
  },
});

async function reversalTarget(ctx: QueryCtx, { schoolId, entryId }: { schoolId: Id<"schools">; entryId: Id<"ledgerEntries"> },
  capabilities: readonly string[]) {
  const entry = await ctx.db.get("ledgerEntries", entryId);
  const sibling = entry?.kind === "discount" && (!entry.reduction || entry.reduction.input.calculation.mode === "sibling");
  if (!entry || entry.schoolId !== schoolId || (sibling && !capabilities.includes("finance.reports.view"))) {
    throw new ConvexError("Ledger entry not found");
  }
  if (!canReverseLedgerKind(entry.kind)) throw new ConvexError("This entry cannot be reversed");
  return entry;
}

export const previewLedgerReversal = query({
  args: reversalArgs,
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const entry = await reversalTarget(ctx, args, actor.effectiveCapabilities);
    const reversal = await fullLedgerReversal(ctx, entry);
    const invoice = entry.invoiceId ? await financeInvoice(ctx, args.schoolId, entry.invoiceId) : null;
    const effect = entry.effect;
    const { refunded, unapplied } = await paymentRefundTotals(ctx, entry);
    if (entry.allocationSplit) {
      const deltas = reversal ? [] : splitRefundDeltas(entry, refunded, 0) ?? [];
      return { entry, alreadyReversed: reversal !== null, invoiceBalanceChangeMinor: null,
        invoiceBalanceChanges: deltas.map(row => ({ invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, changeMinor: -row.amountMinor })) };
    }
    const changeMinor = effect
      ? effect.paidMinor - Math.max(0, refunded - unapplied) + effect.waiverMinor + effect.discountMinor - effect.subtotalMinor
      : 0;
    const credit = entry.kind === "sponsor_credit"
      ? await ctx.db.query("sponsorCredits").withIndex("by_entry_id", q => q.eq("entryId", entry._id)).unique() : null;
    const summary = { kind: entry.kind, currency: entry.currency };
    if (entry.kind !== "sponsor_credit" && entry.kind !== "sponsor_allocation") {
      return { entry: summary, alreadyReversed: reversal !== null, invoiceBalanceChangeMinor: invoice ? changeMinor : 0 };
    }
    return { entry: { ...summary, amountMinor: entry.amountMinor }, alreadyReversed: reversal !== null, invoiceBalanceChangeMinor: invoice ? changeMinor : 0,
      blockedReason: entry.kind === "sponsor_credit" && !reversal && credit?.remainingMinor !== entry.amountMinor
        ? "Reverse the allocations before reversing this deposit." : null };
  },
});

export const reverseLedgerEntry = mutation({
  args: { ...reversalArgs, idempotencyKey: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    await reversalTarget(ctx, args, actor.effectiveCapabilities);
    const reason = financeReason(args.reason);
    return postLedgerEntry(ctx, {
      kind: "reversal", schoolId: args.schoolId, actor, reason, reversesEntryId: args.entryId,
      idempotencyKey: `reverse:${financeKey(args.idempotencyKey)}`, request: JSON.stringify([args.entryId, reason]),
    });
  },
});
