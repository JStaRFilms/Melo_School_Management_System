import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { createPaymentAndAllocation, loadBillingPaymentAttemptByReference } from "./billing";
import { financeActor, financeInvoice, financePage } from "./billingFinanceAccess";
import { reviewOldestFirstPayment } from "./billingOutstandingFees";
import {
  findCompatibleReceipt, financeAudit, financeKey, financeReason, hasPaystackReceiptInOtherMode, ledgerBySettlement,
  paymentLedgerEntry, paymentReversal, postLedgerEntry, reconcileInvoiceOpening, unmatchedBySettlement,
} from "./billingLedger";
import { activeBillingProviderMode, matchesReviewedPeriodAllocations, nairaToMinor, oldestFirstAttemptScope } from "./billingShared";
import { oldestFirstPaymentsEnabled } from "./foundation/billingGate";
import {
  applyPendingSettlementReversalsForRef,
  applyVerifiedSplitLedgerEffects,
} from "./academic/splitBilling";

const scope = { schoolId: v.id("schools") };
const matchArgs = { ...scope, transferId: v.id("unmatchedBillingTransfers"), invoiceId: v.id("studentInvoices"),
  replaceEntryId: v.optional(v.id("ledgerEntries")) };

export const listUnmatchedTransfers = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    return ctx.db.query("unmatchedBillingTransfers").withIndex("by_school_and_resolution", q =>
      q.eq("schoolId", args.schoolId).eq("resolution", undefined)).order("desc").paginate(financePage(args.paginationOpts));
  },
});

async function previewMatch(ctx: QueryCtx, args: {
  schoolId: Id<"schools">; transferId: Id<"unmatchedBillingTransfers">; invoiceId: Id<"studentInvoices">;
  replaceEntryId?: Id<"ledgerEntries">;
}) {
  const transfer = await ctx.db.get("unmatchedBillingTransfers", args.transferId);
  if (!transfer || transfer.schoolId !== args.schoolId) throw new ConvexError("Transfer not found");
  const invoice = await financeInvoice(ctx, args.schoolId, args.invoiceId);
  const entry = await ledgerBySettlement(ctx, args.schoolId, transfer.provider, transfer.externalSettlementRef);
  const sponsor = transfer.provider === "paystack" && !entry
    ? await ledgerBySettlement(ctx, args.schoolId, "manual", transfer.externalSettlementRef) : null;
  const payment = entry ? entry.paymentId ? await ctx.db.get("billingPayments", entry.paymentId) : null
    : await findCompatibleReceipt(ctx, args.schoolId, transfer.provider, transfer.externalSettlementRef);
  const reversed = payment?.fundingSource ? await paymentReversal(ctx, payment._id) : null;
  const creditMinor =
    transfer.splitBreakdown?.routingMode === "mode_b_split"
      ? transfer.splitBreakdown.schoolAmountKobo
      : transfer.amountMinor;
  const compatible = payment && !reversed && payment.invoiceId === invoice._id &&
    (payment.fundingSource ?? "family") === "family" && creditMinor === nairaToMinor(payment.amountReceived) &&
    (payment.status === "successful" || payment.status === "reconciled");
  const correctable = payment && !compatible && payment.reconciliationStatus === "unreconciled" &&
    payment.paymentMethod === "bank_transfer" ? entry ?? await paymentLedgerEntry(ctx, payment._id) : null;
  let conflict: string | null = null;
  if (transfer.resolution) conflict = "Transfer has already been matched";
  else if (transfer.modeBMismatchReason) {
    conflict =
      "Mode B payment amount or metadata did not match checkout quote; manual split verification required before matching";
  } else if (
    transfer.splitBreakdown?.routingMode === "mode_b_split" &&
    transfer.splitBreakdown.studentId &&
    invoice.studentId !== transfer.splitBreakdown.studentId
  ) {
    conflict = "Mode B split transfer can only be matched to an invoice for the original checkout student";
  } else if (
    transfer.splitBreakdown?.routingMode === "mode_b_split" &&
    transfer.splitBreakdown.billingPeriodKey &&
    transfer.splitBreakdown.billingPeriodKey !== `term:${invoice.termId}` &&
    transfer.splitBreakdown.billingPeriodKey !== `session:${invoice.sessionId}`
  ) {
    conflict = "Mode B split transfer can only be matched to an invoice in the original checkout billing period";
  } else if (transfer.provider === "paystack" && (!transfer.providerMode ||
      transfer.providerMode !== await activeBillingProviderMode(ctx, args.schoolId))) {
    conflict = "This transfer is for a different Paystack mode";
  } else if (invoice.currency !== transfer.currency) conflict = "Transfer and invoice currencies do not match";
  else if (invoice.status === "cancelled" || invoice.status === "draft") conflict = "Invoice is not open";
  else if ((entry?.providerMode && transfer.providerMode !== entry.providerMode) ||
      (!entry && payment && transfer.provider === "paystack" && transfer.providerMode &&
        await hasPaystackReceiptInOtherMode(ctx, payment, transfer.externalSettlementRef, transfer.providerMode))) {
    conflict = "This reference was recorded in a different Paystack mode";
  }
  else if (sponsor?.kind === "sponsor_credit") conflict = "Transfer is already recorded as sponsor credit";
  else if ((payment && !compatible && (!correctable || args.replaceEntryId !== correctable._id)) ||
      (args.replaceEntryId !== undefined && args.replaceEntryId !== correctable?._id)) {
    conflict = "Transfer conflicts with an existing receipt";
  }
  const beforeMinor = nairaToMinor(invoice.balanceDue);
  const reopenedMinor = !reversed && correctable?.invoiceId === invoice._id ? correctable.effect?.paidMinor ?? 0 : 0;
  const appliedMinor = conflict ? 0 : compatible ? nairaToMinor(payment.amountApplied)
    : Math.min(creditMinor, beforeMinor + reopenedMinor);
  const attempt = await loadBillingPaymentAttemptByReference(ctx, args.schoolId, transfer.externalSettlementRef);
  let oldestFirst: Awaited<ReturnType<typeof reviewOldestFirstPayment>> | undefined;
  if (!conflict && invoice.manualOutstandingFee && !attempt?.oldestFirstReview) conflict = "Use the original reviewed fee checkout for this payment";
  if (attempt?.oldestFirstReview && !conflict) {
    const evidence = await ctx.db.get("paymentGatewayEvents", transfer.gatewayEventId);
    if (!evidence?.signatureValid || evidence.verificationStatus !== "verified" || evidence.schoolId !== args.schoolId ||
        evidence.reference !== transfer.externalSettlementRef || evidence.provider !== transfer.provider || evidence.providerMode !== transfer.providerMode ||
        args.replaceEntryId || payment || attempt.invoiceId !== invoice._id || attempt.currency !== transfer.currency ||
        attempt.oldestFirstReview.studentId !== invoice.studentId || attempt.oldestFirstReview.sessionId !== invoice.sessionId ||
        attempt.oldestFirstReview.termId !== invoice.termId || attempt.provider !== transfer.provider ||
        attempt.providerMode !== transfer.providerMode || attempt.grossAmountKobo !== transfer.amountMinor ||
        attempt.oldestFirstReview.amountMinor !== creditMinor || (attempt.routingMode === "mode_b_split" &&
          (transfer.splitBreakdown?.routingMode !== "mode_b_split" || transfer.splitBreakdown.billingPeriodKey !== attempt.billingPeriodKey))) {
      conflict = "The verified payment does not match the original fee checkout";
    } else {
      try {
        const candidate = await reviewOldestFirstPayment(ctx, { ...oldestFirstAttemptScope(attempt), verifiedRecovery: true });
        if (!matchesReviewedPeriodAllocations(candidate.rows, attempt.oldestFirstReview.periodAllocations)) {
          conflict = "The original payment cannot be allocated to the current unpaid fees";
        } else {
          oldestFirst = candidate;
        }
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
        conflict = "The original payment cannot be allocated to the current unpaid fees";
      }
    }
  }
  return { transfer, invoice, conflict, correctable, reversed, beforeMinor, creditMinor, attempt, oldestFirst,
    afterMinor: conflict || compatible ? beforeMinor : oldestFirst
      ? oldestFirst.rows.find(row => row.invoiceId === invoice._id)?.afterMinor ?? beforeMinor
      : beforeMinor + reopenedMinor - appliedMinor,
    appliedMinor: conflict ? 0 : oldestFirst ? creditMinor : appliedMinor,
    unappliedMinor: conflict ? creditMinor : oldestFirst ? 0 : creditMinor - appliedMinor };
}

export const lookupOldestFirstRecovery = query({
  args: { schoolId: v.id("schools"), reference: v.string() },
  handler: async (ctx, { schoolId, reference: raw }) => {
    await financeActor(ctx, schoolId, "finance.payments.record_manual");
    const reference = raw.trim();
    if (!reference || reference.length > 200) return null;
    const mode = await activeBillingProviderMode(ctx, schoolId);
    const attempt = await loadBillingPaymentAttemptByReference(ctx, schoolId, reference);
    if (!attempt?.oldestFirstReview || attempt.provider !== "paystack" || attempt.providerMode !== mode) return null;
    const transfer = await unmatchedBySettlement(ctx, schoolId, "paystack", mode, reference);
    const evidence = transfer && await ctx.db.get("paymentGatewayEvents", transfer.gatewayEventId);
    if (!transfer || transfer.resolution || !evidence?.signatureValid || evidence.verificationStatus !== "verified" ||
        evidence.schoolId !== schoolId || evidence.reference !== reference || evidence.provider !== "paystack" || evidence.providerMode !== mode) return null;
    const invoiceId = attempt.invoiceId;
    const { conflict, oldestFirst } = await previewMatch(ctx, { schoolId, invoiceId, transferId: transfer._id });
    return { reference, invoiceId, transferId: transfer._id, receivedMinor: transfer.amountMinor, currency: transfer.currency,
      conflict, oldestFirst, canApply: oldestFirstPaymentsEnabled() && !conflict && !!oldestFirst };
  },
});

export const previewUnmatchedTransfer = query({
  args: matchArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    const { transfer, invoice, conflict, correctable, beforeMinor, afterMinor, appliedMinor, unappliedMinor, creditMinor, oldestFirst } = await previewMatch(ctx, args);
    return { transferId: transfer._id, invoiceId: invoice._id, amountMinor: creditMinor, currency: transfer.currency,
      beforeMinor, afterMinor, appliedMinor, unappliedMinor, conflict, replaceableEntryId: correctable?._id ?? null, oldestFirst };
  },
});

export const matchUnmatchedTransfer = mutation({
  args: { ...matchArgs, idempotencyKey: v.string(), reason: v.string(), reviewedVersion: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.payments.record_manual");
    if (args.replaceEntryId) await financeActor(ctx, args.schoolId, "finance.waivers.approve");
    const reason = financeReason(args.reason);
    const idempotencyKey = `match:${args.transferId}:${financeKey(args.idempotencyKey)}`;
    const { transfer, invoice, conflict, correctable, reversed, creditMinor, oldestFirst, attempt } = await previewMatch(ctx, args);
    if (transfer.resolution) {
      const payment = await ctx.db.get("billingPayments", transfer.resolution.paymentId);
      if (transfer.resolution.idempotencyKey === idempotencyKey && transfer.resolution.reason === reason &&
          transfer.resolution.replaceEntryId === args.replaceEntryId && transfer.resolution.reviewedVersion === args.reviewedVersion &&
          payment?.invoiceId === invoice._id) return payment._id;
      throw new ConvexError("Transfer has already been matched");
    }
    if (conflict) throw new ConvexError(conflict);
    if (attempt?.checkoutOrigin === "family_portal" && oldestFirst && !oldestFirstPaymentsEnabled()) {
      throw new ConvexError("Applying reviewed payments is not available yet");
    }
    if (oldestFirst?.reviewedVersion !== args.reviewedVersion) throw new ConvexError("Review the current fee split before matching the payment");
    if (correctable && !reversed) {
      await postLedgerEntry(ctx, {
        kind: "reversal", schoolId: args.schoolId, actor, reason, reversesEntryId: correctable._id,
        idempotencyKey: `${idempotencyKey}:reverse`, request: JSON.stringify([correctable._id, reason]),
      });
    }
    const split = transfer.splitBreakdown;
    const isModeBSplit = split?.routingMode === "mode_b_split";
    const { payment } = await createPaymentAndAllocation(ctx, {
      invoice, provider: transfer.provider, providerMode: transfer.providerMode, reference: transfer.externalSettlementRef,
      amountMinor: creditMinor, idempotencyKey, paymentMethod: oldestFirst ? "online" : "bank_transfer",
      receivedAt: transfer.receivedAt, actor, notes: reason, reconciled: true, supersedesEntryId: args.replaceEntryId,
      ...(oldestFirst && attempt ? { oldestFirstAttemptId: attempt._id,
        reviewRecovery: { transferId: transfer._id, reviewedVersion: oldestFirst.reviewedVersion } } : {}),
      ...(isModeBSplit && split
        ? {
            splitPaymentMetadata: {
              routingMode: "mode_b_split" as const,
              grossAmountKobo: split.grossAmountKobo,
              portalServiceFeeKobo:
                split.meloSaasFeeKobo +
                split.meloConvenienceFeeKobo +
                split.estimatedPaystackFeeKobo,
              meloSaasFeeKobo: split.meloSaasFeeKobo,
              meloConvenienceFeeKobo: split.meloConvenienceFeeKobo,
              ...(split.actualPaystackFeeKobo !== undefined
                ? { paystackFeeKobo: split.actualPaystackFeeKobo }
                : {}),
            },
          }
        : {}),
    });
    const now = Date.now();
    if (isModeBSplit && split) {
      await applyVerifiedSplitLedgerEffects(ctx, {
        schoolId: args.schoolId,
        studentId: split.studentId ?? invoice.studentId,
        sessionId: split.sessionId ?? invoice.sessionId,
        termId: split.termId ?? invoice.termId,
        transactionRef: transfer.externalSettlementRef,
        providerMode: transfer.providerMode ?? "test",
        routingMode: "mode_b_split",
        transactionKind: "school_fee",
        billingPeriodKey: split.billingPeriodKey,
        reviewedSaasTargetKobo: attempt?.oldestFirstReview?.meloSaasTargetKobo,
        periodAllocations: split.periodAllocations ?? attempt?.oldestFirstReview?.periodAllocations,
        grossAmountKobo: split.grossAmountKobo,
        schoolAmountKobo: split.schoolAmountKobo,
        meloSaasFeeKobo: split.meloSaasFeeKobo,
        meloConvenienceFeeKobo: split.meloConvenienceFeeKobo,
        estimatedPaystackFeeKobo: split.estimatedPaystackFeeKobo,
        actualPaystackFeeKobo: split.actualPaystackFeeKobo ?? null,
        destinationAccount: split.destinationAccount,
        currency: invoice.currency,
        now,
      });
    } else if (transfer.provider === "paystack") {
      await applyVerifiedSplitLedgerEffects(ctx, {
        schoolId: args.schoolId,
        studentId: invoice.studentId,
        sessionId: invoice.sessionId,
        termId: invoice.termId,
        transactionRef: transfer.externalSettlementRef,
        providerMode: transfer.providerMode ?? "test",
        routingMode: "mode_a_direct",
        transactionKind: "school_fee",
        billingPeriodKey: oldestFirst ? attempt?.billingPeriodKey : undefined,
        grossAmountKobo: transfer.amountMinor,
        schoolAmountKobo: transfer.amountMinor,
        meloSaasFeeKobo: 0,
        meloConvenienceFeeKobo: 0,
        estimatedPaystackFeeKobo: 0,
        actualPaystackFeeKobo: transfer.actualPaystackFeeKobo ?? null,
        currency: invoice.currency,
        now,
      });
    }
    if (transfer.provider === "paystack") {
      await applyPendingSettlementReversalsForRef(ctx, {
        schoolId: args.schoolId,
        transactionRef: transfer.externalSettlementRef,
        providerMode: transfer.providerMode ?? "test",
        now,
      });
    }
    await ctx.db.patch("unmatchedBillingTransfers", transfer._id, {
      resolution: { paymentId: payment._id, idempotencyKey, reason, replaceEntryId: args.replaceEntryId, reviewedVersion: args.reviewedVersion },
    });
    const message = "Verified payment matched to invoice";
    await ctx.db.patch("paymentGatewayEvents", transfer.gatewayEventId, {
      invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, paymentId: payment._id,
      processedAt: now, updatedAt: now, verificationMessage: message,
    });
    if (attempt && attempt.provider === transfer.provider && (attempt.providerMode ?? "test") === (transfer.providerMode ?? "test")) {
      const sameInvoice = attempt.invoiceId === invoice._id;
      await ctx.db.patch("billingPaymentAttempts", attempt._id, {
        paymentId: sameInvoice ? payment._id : null,
        gatewayEventId: sameInvoice ? transfer.gatewayEventId : null,
        status: sameInvoice ? "verified" : "manual_attention_needed",
        reconciliationSource: "admin_poll", lastCheckedAt: now, resolvedAt: now, updatedAt: now,
        resolutionMessage: sameInvoice ? message : "This payment was not applied to the checkout invoice",
      });
    }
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
  const page = await ctx.db.query("studentInvoices").withIndex("by_school", q => q.eq("schoolId", args.schoolId))
    .paginate(financePage(args.paginationOpts));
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
