import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { createPaymentAndAllocation } from "./billing";
import { financeActor, financeInvoice } from "./billingFinanceAccess";
import { findCompatibleReceipt, financeAudit, financeKey, financeReason, ledgerBySettlement, receiptStatus, reconcileInvoiceOpening } from "./billingLedger";
import { nairaToMinor } from "./billingShared";

const scope = { schoolId: v.id("schools") };
const matchArgs = { ...scope, transferId: v.id("unmatchedBillingTransfers"), invoiceId: v.id("studentInvoices") };

export const listUnmatchedTransfers = query({
  args: scope,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return ctx.db.query("unmatchedBillingTransfers").withIndex("by_school_and_resolution", q =>
      q.eq("schoolId", args.schoolId).eq("resolution", undefined)).order("desc").take(100);
  },
});

async function previewMatch(ctx: QueryCtx, args: { schoolId: Id<"schools">; transferId: Id<"unmatchedBillingTransfers">; invoiceId: Id<"studentInvoices"> }) {
  const transfer = await ctx.db.get("unmatchedBillingTransfers", args.transferId);
  if (!transfer || transfer.schoolId !== args.schoolId) throw new ConvexError("Transfer not found");
  const invoice = await financeInvoice(ctx, args.schoolId, args.invoiceId);
  const entry = await ledgerBySettlement(ctx, args.schoolId, transfer.provider, transfer.externalSettlementRef);
  const payment = entry ? entry.paymentId ? await ctx.db.get("billingPayments", entry.paymentId) : null
    : await findCompatibleReceipt(ctx, args.schoolId, transfer.provider, transfer.externalSettlementRef);
  const conflict = transfer.resolution ? "Transfer has already been matched"
    : invoice.currency !== transfer.currency ? "Transfer and invoice currencies do not match"
    : payment ? payment.invoiceId !== invoice._id || transfer.amountMinor !== nairaToMinor(payment.amountReceived) ||
      await receiptStatus(ctx, payment) === "reversed" ? "Transfer conflicts with an existing receipt" : null
    : invoice.status === "cancelled" || invoice.status === "draft" ? "Invoice is not open"
    : transfer.amountMinor > nairaToMinor(invoice.balanceDue) ? "Transfer exceeds the unpaid balance" : null;
  return { transfer, invoice, conflict, existingPayment: payment ?? null };
}

export const previewUnmatchedTransfer = query({
  args: matchArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const { transfer, invoice, conflict, existingPayment } = await previewMatch(ctx, args);
    const beforeMinor = nairaToMinor(invoice.balanceDue);
    return { transferId: transfer._id, invoiceId: invoice._id, amountMinor: transfer.amountMinor, currency: transfer.currency,
      beforeMinor, afterMinor: conflict || existingPayment ? beforeMinor : beforeMinor - transfer.amountMinor, conflict };
  },
});

export const matchUnmatchedTransfer = mutation({
  args: { ...matchArgs, idempotencyKey: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const reason = financeReason(args.reason);
    const idempotencyKey = `match:${args.transferId}:${financeKey(args.idempotencyKey)}`;
    const { transfer, invoice, conflict } = await previewMatch(ctx, args);
    if (transfer.resolution) {
      const payment = await ctx.db.get("billingPayments", transfer.resolution.paymentId);
      if (transfer.resolution.idempotencyKey === idempotencyKey && transfer.resolution.reason === reason &&
          payment?.invoiceId === invoice._id) return payment._id;
      throw new ConvexError("Transfer has already been matched");
    }
    if (conflict) throw new ConvexError(conflict);
    const { payment } = await createPaymentAndAllocation(ctx, {
      invoice, provider: transfer.provider, reference: transfer.externalSettlementRef,
      amountMinor: transfer.amountMinor, idempotencyKey, paymentMethod: "bank_transfer",
      receivedAt: transfer.receivedAt, actor, notes: reason, reconciled: true,
    });
    await ctx.db.patch("unmatchedBillingTransfers", transfer._id, { resolution: { paymentId: payment._id, idempotencyKey, reason } });
    await ctx.db.patch("paymentGatewayEvents", transfer.gatewayEventId, {
      invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, paymentId: payment._id,
      processedAt: Date.now(), updatedAt: Date.now(), verificationMessage: "Verified payment matched to invoice",
    });
    await financeAudit(ctx, args.schoolId, actor, "matched_transfer", "unmatchedBillingTransfer", transfer._id, idempotencyKey);
    return payment._id;
  },
});

const backfill = { ...scope, paginationOpts: paginationOptsValidator };

function openingAmounts(invoice: Doc<"studentInvoices">) {
  const total = Math.max(0, nairaToMinor(invoice.subtotal) - nairaToMinor(invoice.waiverAmount) - nairaToMinor(invoice.discountAmount));
  return { invoiceId: invoice._id, amountMinor: nairaToMinor(invoice.balanceDue),
    reconciled: total === nairaToMinor(invoice.totalAmount) && Math.max(0, total - nairaToMinor(invoice.amountPaid)) === nairaToMinor(invoice.balanceDue) };
}

async function openingPage(ctx: QueryCtx, args: { schoolId: Id<"schools">; paginationOpts: { cursor: string | null; numItems: number } }) {
  const { cursor, numItems } = args.paginationOpts;
  if (!Number.isSafeInteger(numItems) || numItems < 1 || numItems > 50) throw new ConvexError("Select up to 50 invoices per page");
  const page = await ctx.db.query("studentInvoices").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
    .paginate({ cursor, numItems, maximumRowsRead: 50 });
  return { ...page, page: page.page.filter(invoice => invoice.ledgerVersion === undefined &&
    invoice.status !== "cancelled" && invoice.status !== "draft" && nairaToMinor(invoice.balanceDue) > 0) };
}

export const previewOpeningBalances = internalQuery({
  args: backfill,
  handler: async (ctx, args) => {
    const page = await openingPage(ctx, args);
    return { ...page, page: page.page.map(openingAmounts) };
  },
});

export const reconcileOpeningBalances = internalMutation({
  args: backfill,
  handler: async (ctx, args) => {
    const { page, continueCursor, isDone } = await openingPage(ctx, args);
    const conflicts = [];
    let posted = 0;
    for (const invoice of page) {
      if (!openingAmounts(invoice).reconciled) { conflicts.push(invoice._id); continue; }
      await reconcileInvoiceOpening(ctx, invoice, { role: "opening_balance" });
      posted++;
    }
    return { posted, conflicts, continueCursor, isDone };
  },
});
