import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { financeAdjustment } from "../schema/v2Finance";
import { financeActor, financeInvoice, financePage, requireUniqueBatch, runFinanceBatch } from "./billingFinanceAccess";
import { canReverseLedgerKind, findCompatibleReceipt, financeKey, financeReason, fullLedgerReversal, ledgerBySettlement, paymentRefundTotals, paystackTransfersForReference, postLedgerEntry, requirePositiveMinor, splitRefundDeltas } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const scope = { schoolId: v.id("schools") };
const creditArgs = { ...scope, amountMinor: v.number(), reference: v.string(), reason: v.string(), evidenceAssetId: v.optional(v.id("schoolAssets")) };
const allocationArgs = { ...scope, sponsorCreditId: v.id("sponsorCredits"), targets: v.array(financeAdjustment) };
const reversalArgs = { ...scope, entryId: v.id("ledgerEntries") };

export const previewSponsorCredit = query({
  args: creditArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    requirePositiveMinor(args.amountMinor);
    financeReason(args.reason);
    const reference = financeKey(args.reference);
    const existing = await ledgerBySettlement(ctx, args.schoolId, "manual", reference) ||
      await ledgerBySettlement(ctx, args.schoolId, "paystack", reference) ||
      (await paystackTransfersForReference(ctx, args.schoolId, reference)).length ||
      await findCompatibleReceipt(ctx, args.schoolId, "manual", reference) ||
      await findCompatibleReceipt(ctx, args.schoolId, "paystack", reference);
    return { amountMinor: args.amountMinor, currency: "NGN" as const, conflict: existing ? "This reference has already been recorded" : null };
  },
});

export const recordSponsorCredit = mutation({
  args: { ...creditArgs, idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const externalReference = financeKey(args.reference);
    const reason = financeReason(args.reason);
    const id = await postLedgerEntry(ctx, {
      kind: "sponsor_credit", schoolId: args.schoolId, actor, reason, amountMinor: args.amountMinor,
      externalReference, externalSettlementRef: externalReference, evidenceAssetId: args.evidenceAssetId,
      idempotencyKey: `sponsor:${financeKey(args.idempotencyKey)}`,
      request: JSON.stringify([args.amountMinor, externalReference, reason, args.evidenceAssetId]),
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
    return { ...page, page: await Promise.all(page.page.map(async credit => ({ ...credit, receipt: await ctx.db.get("ledgerEntries", credit.entryId) }))) };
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
      : invoice.currency !== "NGN" ? "Invoice currency does not match the credit"
      : target.amountMinor > beforeMinor ? "Allocation exceeds the unpaid balance" : null;
    return { invoice, amountMinor: target.amountMinor, beforeMinor, conflict };
  }));
  requirePositiveMinor(totalMinor);
  return { rows, totalMinor, remainingMinor: credit.remainingMinor, conflict: totalMinor > credit.remainingMinor ? "Allocation exceeds the available credit" : null };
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
  args: { ...allocationArgs, reason: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const idempotencyKey = `allocation:${financeKey(args.idempotencyKey)}`;
    const reason = financeReason(args.reason);
    const request = JSON.stringify([args.sponsorCreditId, args.targets, reason]);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      const preview = await previewAllocation(ctx, args);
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
    return { entry: { kind: entry.kind, currency: entry.currency }, alreadyReversed: reversal !== null,
      invoiceBalanceChangeMinor: invoice ? changeMinor : 0 };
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
