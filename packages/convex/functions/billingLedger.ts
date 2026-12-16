import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordAuditEventHelper } from "./academic/audit";
import { buildBillingPeriodKey } from "./foundation/splitPricing";
import { requireCapability } from "./academic/rbac";
import { canManageInvoiceReductions, currentInvoiceReductionPolicy, directReductionPermission, siblingPostingKey } from "./invoiceReductionRules";
import {
  computeBillingInvoiceTotal, deriveBillingInvoiceStatus, matchesReviewedPeriodAllocations, minorToNaira, nairaToMinor, normalizeBillingText, oldestFirstAttemptScope,
} from "./billingShared";

type Invoice = Doc<"studentInvoices">;
type Entry = Doc<"ledgerEntries">;
type Effect = NonNullable<Entry["effect"]>;
type Actor = { userId?: Id<"users">; role: string; personId?: Id<"persons">; membershipId?: Id<"branchMemberships"> };
export type SplitPaymentMetadata = Required<Pick<Doc<"billingPayments">,
  "routingMode" | "grossAmountKobo" | "portalServiceFeeKobo" | "meloSaasFeeKobo" | "meloConvenienceFeeKobo"
>> & Pick<Doc<"billingPayments">, "paystackFeeKobo">;
type Receipt = Pick<Doc<"billingPayments">, "paymentMethod" | "reconciliationStatus" | "receivedAt" | "payerName" | "payerEmail"> & {
  reference: string;
  splitPaymentMetadata?: SplitPaymentMetadata;
};

type Command = {
  schoolId: Id<"schools">;
  idempotencyKey: string;
  request: string;
  actor: Actor;
  reason: string;
  externalReference?: string;
  evidenceAssetId?: Id<"schoolAssets">;
} & (
  | { kind: "opening_balance" | "cancel"; invoice: Invoice }
  | { kind: "charge"; invoice: Invoice; amountMinor: number }
  | { kind: "adjustment"; invoice: Invoice; amountMinor: number; lineItems: Invoice["lineItems"] }
  | ({ kind: "waiver" | "discount"; invoice: Invoice; amountMinor: number } & (
    { approvalRequestId: Id<"approvalRequests"> } |
    { direct: { policyRevision: number; invoiceVersion: string; reduction: NonNullable<Entry["reduction"]> } }
  ))
  | { kind: "payment"; invoice: Invoice; amountMinor: number; fundingSource: "family" | "grant" | "loan";
      provider: NonNullable<Entry["provider"]>; providerMode?: Entry["providerMode"];
      externalSettlementRef: string; receipt: Receipt; allowUnapplied: boolean;
      supersedesEntryId?: Id<"ledgerEntries">; oldestFirstAttemptId?: Id<"billingPaymentAttempts">;
      reviewRecovery?: { transferId: Id<"unmatchedBillingTransfers">; reviewedVersion: string } }
  | { kind: "sponsor_credit"; amountMinor: number; externalSettlementRef: string;
      sponsorPaymentMethod?: Entry["sponsorPaymentMethod"]; sponsorProfileId?: Id<"sponsorProfiles"> }
  | { kind: "sponsor_allocation"; invoice: Invoice; amountMinor: number; sponsorCreditId: Id<"sponsorCredits"> }
  | { kind: "reversal"; reversesEntryId: Id<"ledgerEntries"> }
  | { kind: "payment_refund"; reversesEntryId: Id<"ledgerEntries">; cumulativeRefundMinor: number }
);

const emptyEffect: Effect = { subtotalMinor: 0, paidMinor: 0, waiverMinor: 0, discountMinor: 0 };
export const emptyCollectionFunding = { family: 0, sponsor: 0, grant: 0, loan: 0 };

function invoiceAmounts(invoice: Invoice): Effect {
  return {
    subtotalMinor: nairaToMinor(invoice.subtotal), paidMinor: nairaToMinor(invoice.amountPaid),
    waiverMinor: nairaToMinor(invoice.waiverAmount), discountMinor: nairaToMinor(invoice.discountAmount),
  };
}

export function financeKey(value: string) {
  const key = value.trim();
  if (!key || key.length > 200) throw new ConvexError("Enter a valid request reference");
  return key;
}

export const optionalInvoiceSelectionArgs = {
  invoiceId: v.id("studentInvoices"), lineItemId: v.string(), isSelected: v.boolean(),
};

export async function updateOptionalInvoiceSelection(ctx: MutationCtx, invoice: Invoice,
  { lineItemId, isSelected }: { lineItemId: string; isSelected: boolean }, actor: Actor) {
  if (invoice.revokedAt != null || !["issued", "overdue", "partially_paid"].includes(invoice.status)) {
    throw new ConvexError("Add-ons can only be changed on open bills.");
  }
  const item = invoice.lineItems.find(row => row.id === lineItemId && row.isOptional);
  if (!item) throw new ConvexError("Optional add-on not found on this bill.");
  if (item.amount < 0) throw new ConvexError("Negative invoice items cannot be changed. Request approval for discounts separately.");
  if ((item.isSelected !== false) === isSelected) return;

  const lineItems = invoice.lineItems.map(row => row === item ? { ...row, isSelected } : row);
  const { subtotal } = computeBillingInvoiceTotal({ lineItems });
  const subtotalMinor = nairaToMinor(subtotal);
  const { paidMinor, waiverMinor, discountMinor } = invoiceAmounts(invoice);
  if (subtotalMinor - waiverMinor - discountMinor < paidMinor) {
    throw new ConvexError(paidMinor > 0 ? "Removing this add-on would make the bill less than the amount already paid."
      : "Removing this add-on would make the bill less than its discounts and waivers.");
  }

  // An oldest-first attempt can be stored against a different bill, even in an earlier session.
  const related = await ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", invoice.studentId)).take(101);
  const paymentPending = () => new ConvexError("A payment may still be in progress. Check its status before changing add-ons.");
  if (related.length > 100) throw paymentPending();
  const pendingPayment = await ctx.db.query("billingPayments").withIndex("by_invoice", q => q.eq("invoiceId", invoice._id))
    .filter(q => q.eq(q.field("status"), "pending")).first();
  if (pendingPayment) throw paymentPending();
  for (const bill of related) {
    if (bill.schoolId !== invoice.schoolId || bill.currency !== invoice.currency) continue;
    const pending = await ctx.db.query("billingPaymentAttempts").withIndex("by_school_and_invoice", q =>
      q.eq("schoolId", invoice.schoolId).eq("invoiceId", bill._id)).filter(q => q.and(
        q.or(q.eq(q.field("paymentId"), null), q.eq(q.field("paymentId"), undefined)),
        ...(bill._id === invoice._id ? [] : [q.neq(q.field("oldestFirstReview"), undefined)]),
      )).first();
    if (pending) throw paymentPending();
  }

  await postLedgerEntry(ctx, {
    kind: "adjustment", invoice, schoolId: invoice.schoolId,
    idempotencyKey: `items:${invoice._id}:${invoice.ledgerVersion ?? "legacy"}`,
    request: JSON.stringify([lineItemId, isSelected]), amountMinor: subtotalMinor - nairaToMinor(invoice.subtotal),
    lineItems, actor, reason: isSelected ? "Selected an optional invoice item" : "Removed an optional invoice item",
  });
}

export async function matchesPortalCheckoutPeriod(ctx: QueryCtx, attempt: Doc<"billingPaymentAttempts">, invoice: Invoice) {
  const period = attempt.checkoutPeriod;
  if (!period || attempt.checkoutOrigin !== "family_portal" || attempt.invoiceId !== invoice._id || attempt.schoolId !== invoice.schoolId ||
      period.sessionId !== invoice.sessionId || period.termId !== invoice.termId ||
      attempt.billingPeriodKey !== buildBillingPeriodKey(period)) return false;
  const [session, term] = await Promise.all([
    ctx.db.get("academicSessions", period.sessionId), ctx.db.get("academicTerms", period.termId),
  ]);
  return session?.schoolId === invoice.schoolId && term?.schoolId === invoice.schoolId && term.sessionId === session._id;
}

export function invoiceVersion(invoice: Invoice) {
  return JSON.stringify([invoice.ledgerVersion, invoice.updatedAt, invoice.status, invoice.currency,
    invoice.subtotal, invoice.totalAmount, invoice.amountPaid, invoice.balanceDue, invoice.waiverAmount, invoice.discountAmount]);
}

export function financeReason(value: string) {
  const reason = value.trim();
  if (!reason || reason.length > 500) throw new ConvexError("Enter a reason of 1 to 500 characters");
  return reason;
}

export function requirePositiveMinor(amountMinor: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new ConvexError("Enter a positive amount in whole kobo");
  }
}

export function ledgerByKey(ctx: QueryCtx, schoolId: Id<"schools">, idempotencyKey: string) {
  return ctx.db.query("ledgerEntries").withIndex("by_school_and_idempotency_key", q =>
    q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
}

export function financeOperationByKey(ctx: QueryCtx, schoolId: Id<"schools">, idempotencyKey: string) {
  return ctx.db.query("financeOperations").withIndex("by_school_and_idempotency_key", q =>
    q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
}

export async function ledgerBySettlement(ctx: QueryCtx, schoolId: Id<"schools">, provider: NonNullable<Entry["provider"]>, reference: string) {
  const original = await ctx.db.query("ledgerEntries").withIndex("by_school_and_provider_and_external_settlement_ref", q =>
    q.eq("schoolId", schoolId).eq("provider", provider).eq("externalSettlementRef", reference)).unique();
  if (!original) return null;
  return await settlementReplacement(ctx, original._id) ?? original;
}

function settlementReplacement(ctx: QueryCtx, originalId: Id<"ledgerEntries">) {
  return ctx.db.query("ledgerEntries").withIndex("by_supersedes_entry_id", q =>
    q.eq("supersedesEntryId", originalId)).unique();
}

export function paymentReversal(ctx: QueryCtx, paymentId: Id<"billingPayments">) {
  return ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q =>
    q.eq("paymentId", paymentId).eq("kind", "reversal")).unique();
}

export function fullLedgerReversal(ctx: QueryCtx, original: Entry) {
  return original.paymentId
    ? paymentReversal(ctx, original.paymentId)
    : ctx.db.query("ledgerEntries").withIndex("by_reverses_entry_id", q =>
      q.eq("reversesEntryId", original._id)).unique();
}

export async function paymentRefundTotals(ctx: QueryCtx, original: Entry) {
  const { paymentId } = original;
  const latest = original.kind === "payment" && paymentId
    ? await ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q =>
      q.eq("paymentId", paymentId).eq("kind", "payment_refund")).order("desc").first()
    : null;
  const refunded = latest?.cumulativeRefundMinor ?? 0;
  // Refund any unapplied portion before reopening the invoice.
  const unapplied = Math.max(0, original.amountMinor - (original.effect?.paidMinor ?? 0));
  return { refunded, unapplied };
}

export function paymentLedgerEntry(ctx: QueryCtx, paymentId: Id<"billingPayments">) {
  return ctx.db.query("ledgerEntries").withIndex("by_payment_id_and_kind", q =>
    q.eq("paymentId", paymentId).eq("kind", "payment")).unique();
}

export function unmatchedBySettlement(ctx: QueryCtx, schoolId: Id<"schools">, provider: NonNullable<Entry["provider"]>,
  providerMode: Doc<"unmatchedBillingTransfers">["providerMode"], reference: string) {
  return ctx.db.query("unmatchedBillingTransfers").withIndex("by_school_provider_mode_and_ref", q =>
    q.eq("schoolId", schoolId).eq("provider", provider).eq("providerMode", providerMode).eq("externalSettlementRef", reference)).unique();
}

export async function paystackTransfersForReference(ctx: QueryCtx, schoolId: Id<"schools">, reference: string) {
  const transfers = await Promise.all((["test", "live", undefined] as const).map(mode =>
    unmatchedBySettlement(ctx, schoolId, "paystack", mode, reference)));
  return transfers.filter(transfer => transfer !== null);
}

export async function financeAudit(ctx: MutationCtx, schoolId: Id<"schools">, actor: Actor,
  action: string, targetType: string, targetId: string, correlationId: string) {
  await recordAuditEventHelper(ctx, {
    schoolId, actorKind: actor.userId ? "user" : "system", actorPersonId: actor.personId,
    actorMembershipId: actor.membershipId, actorEmailSnapshot: actor.userId
      ? (await ctx.db.get("users", actor.userId))?.email ?? "finance" : actor.role,
    module: "finance", action, targetType, targetId, correlationId, outcome: "success",
    safeSummary: `Finance: ${action.replaceAll("_", " ")}`, retentionClass: "permanent_statutory",
  });
}

export async function findCompatibleReceipt(ctx: QueryCtx, schoolId: Id<"schools">, provider: NonNullable<Entry["provider"]>, reference: string) {
  const [byReference, byGatewayReference] = await Promise.all([
    ctx.db.query("billingPayments").withIndex("by_reference", q => q.eq("reference", reference))
      .filter(q => q.eq(q.field("schoolId"), schoolId)).take(2),
    ctx.db.query("billingPayments").withIndex("by_gateway_reference", q => q.eq("gatewayReference", reference))
      .filter(q => q.eq(q.field("schoolId"), schoolId)).take(2),
  ]);
  const matches = [...new Map([...byReference, ...byGatewayReference].map(row => [row._id, row])).values()]
    .filter(row => (row.fundingSource === undefined && (row.provider ?? "manual") === provider) ||
      (provider === "paystack" && (row.provider ?? "manual") === "manual" && row.paymentMethod === "bank_transfer"));
  if (matches.length > 1) throw new ConvexError("Multiple old receipts share this reference. Review them before posting.");
  return matches[0];
}

export async function hasPaystackReceiptInOtherMode(ctx: QueryCtx, payment: Doc<"billingPayments">, reference: string,
  mode: NonNullable<Entry["providerMode"]>) {
  // Reusing a compatible manual or V1 receipt creates no Paystack ledger entry.
  // The verified event linked to that immutable receipt retains its merchant mode.
  return (await ctx.db.query("paymentGatewayEvents").withIndex("by_reference", q => q.eq("reference", reference))
    .filter(q => q.and(q.eq(q.field("schoolId"), payment.schoolId), q.eq(q.field("provider"), "paystack"),
      q.eq(q.field("providerMode"), mode === "test" ? "live" : "test"), q.eq(q.field("paymentId"), payment._id),
      q.eq(q.field("signatureValid"), true), q.eq(q.field("verificationStatus"), "verified")))
    .first()) !== null;
}

export async function receiptStatus(ctx: QueryCtx, payment: Doc<"billingPayments">) {
  const reversal = payment.fundingSource ? await paymentReversal(ctx, payment._id) : null;
  return reversal ? "reversed" as const : payment.status;
}

export async function getInvoiceReceipt(ctx: QueryCtx, invoice: Invoice, paymentId: Id<"billingPayments">) {
  const [updatedInvoice, payment] = await Promise.all([
    ctx.db.get("studentInvoices", invoice._id), ctx.db.get("billingPayments", paymentId),
  ]);
  if (!updatedInvoice || !payment) throw new ConvexError("Payment receipt not found");
  return { invoice: updatedInvoice, payment };
}

async function insertReceipt(ctx: MutationCtx, invoice: Invoice, receipt: Receipt,
  opts: { amountMinor: number; paidMinor: number; fundingSource: Entry["fundingSource"]; provider: NonNullable<Entry["provider"]>;
    externalSettlementRef?: string; actor: Actor; reason: string; now: number; allocationSplit?: Entry["allocationSplit"] }) {
  const { amountMinor, paidMinor, fundingSource, provider, actor, reason, now } = opts;
  const paymentId = await ctx.db.insert("billingPayments", {
    schoolId: invoice.schoolId, invoiceId: invoice._id, reference: receipt.reference,
    gatewayReference: provider === "manual" ? undefined : opts.externalSettlementRef,
    provider, paymentMethod: receipt.paymentMethod, fundingSource,
    amountReceived: minorToNaira(amountMinor), amountApplied: minorToNaira(paidMinor), allocationSplit: opts.allocationSplit,
    unappliedAmount: minorToNaira(amountMinor - paidMinor),
    applicationStatus: !paidMinor ? "unapplied" : paidMinor < amountMinor ? "partial" : "applied",
    status: "successful", payerName: normalizeBillingText(receipt.payerName),
    payerEmail: normalizeBillingText(receipt.payerEmail), receivedAt: receipt.receivedAt,
    recordedBy: actor.userId ?? null, reconciliationStatus: receipt.reconciliationStatus,
    reconciledBy: null, notes: reason, createdAt: now, updatedAt: now,
    ...receipt.splitPaymentMetadata,
  });
  for (const allocation of opts.allocationSplit ?? (paidMinor ? [{ invoiceId: invoice._id, amountMinor: paidMinor }] : [])) {
    await ctx.db.insert("paymentAllocations", {
      schoolId: invoice.schoolId, invoiceId: allocation.invoiceId, paymentId,
      amountApplied: minorToNaira(allocation.amountMinor), createdAt: now, createdBy: actor.userId ?? null,
    });
  }
  return paymentId;
}

async function applyInvoiceEffect(ctx: MutationCtx, invoice: Invoice, effect: Effect, fundingSource: Entry["fundingSource"],
  now: number, patch: Partial<Invoice>) {
  if (invoice.status === "cancelled") throw new ConvexError("This invoice has been cancelled");
  const before = invoiceAmounts(invoice);
  const subtotalMinor = before.subtotalMinor + effect.subtotalMinor;
  const paidMinor = before.paidMinor + effect.paidMinor;
  const waiverMinor = before.waiverMinor + effect.waiverMinor;
  const discountMinor = before.discountMinor + effect.discountMinor;
  const totalMinor = subtotalMinor - waiverMinor - discountMinor;
  if ([subtotalMinor, paidMinor, waiverMinor, discountMinor, totalMinor - paidMinor].some(n => n < 0)) {
    throw new ConvexError("This change would make the invoice totals invalid");
  }
  const totalAmount = minorToNaira(totalMinor);
  const amountPaid = minorToNaira(paidMinor);
  const collectionFundingMinor = { ...(invoice.collectionFundingMinor ?? emptyCollectionFunding) };
  if (fundingSource !== "waiver") collectionFundingMinor[fundingSource] += effect.paidMinor;
  // A fee-plan bill with only unchecked add-ons isn't waived; there is nothing to pay yet.
  const awaitingFirstSelection = invoice.origin === "fee_plan" && subtotalMinor === 0 &&
    (invoice.status === "issued" || invoice.status === "overdue") &&
    (patch.lineItems ?? invoice.lineItems).some(item => item.isOptional && item.isSelected === false && item.amount > 0);
  await ctx.db.patch("studentInvoices", invoice._id, {
    subtotal: minorToNaira(subtotalMinor), amountPaid, totalAmount,
    waiverAmount: minorToNaira(waiverMinor), discountAmount: minorToNaira(discountMinor),
    balanceDue: minorToNaira(totalMinor - paidMinor), collectionFundingMinor,
    ledgerVersion: (invoice.ledgerVersion ?? 0) + 1, updatedAt: now,
    status: awaitingFirstSelection ? "issued" : deriveBillingInvoiceStatus({ totalAmount, amountPaid, dueDate: invoice.dueDate, now }),
    ...patch,
  });
}

export function splitRefundDeltas(original: Entry, refundedMinor: number, remainingMinor: number) {
  let beforeRefund = original.amountMinor - refundedMinor;
  let afterRefund = remainingMinor;
  return original.allocationSplit?.flatMap(row => {
    const before = Math.min(row.amountMinor, beforeRefund);
    const after = Math.min(row.amountMinor, afterRefund);
    beforeRefund -= before;
    afterRefund -= after;
    return after === before ? [] : [{ invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, amountMinor: after - before }];
  });
}

export function canReverseLedgerKind(kind: Entry["kind"]) {
  return kind !== "opening_balance" && kind !== "reversal" && kind !== "payment_refund" && kind !== "adjustment";
}

export async function requireActiveSponsorProfile(ctx: QueryCtx, schoolId: Id<"schools">, id: Id<"sponsorProfiles">) {
  const profile = await ctx.db.get("sponsorProfiles", id);
  if (!profile || profile.schoolId !== schoolId || profile.status !== "active") {
    throw new ConvexError("Choose an active sponsor from this school.");
  }
  return profile;
}

/** The only settlement and invoice-balance writer. Calls participate in the caller's mutation. */
export async function postLedgerEntry(ctx: MutationCtx, command: Command): Promise<Id<"ledgerEntries">> {
  const { schoolId, idempotencyKey, request, actor, reason, externalReference, evidenceAssetId } = command;
  const alias = await financeOperationByKey(ctx, schoolId, idempotencyKey);
  if (alias) {
    if (alias.request !== request || !alias.entryIds[0]) throw new ConvexError("This request reference has already been used for different details");
    return alias.entryIds[0];
  }
  const replay = await ledgerByKey(ctx, schoolId, idempotencyKey);
  if (replay) {
    if (replay.request !== request) throw new ConvexError("This request reference has already been used for different details");
    return replay._id;
  }
  const now = Date.now();
  const original = "reversesEntryId" in command
    ? await ctx.db.get("ledgerEntries", command.reversesEntryId) : null;
  if ("reversesEntryId" in command) {
    if (!original || original.schoolId !== schoolId || !canReverseLedgerKind(original.kind) ||
        (command.kind === "payment_refund" && (original.kind !== "payment" || original.provider !== "paystack"))) {
      throw new ConvexError("This entry cannot be reversed");
    }
    if (await fullLedgerReversal(ctx, original)) throw new ConvexError("This entry has already been reversed");
  }
  let cumulativeRefundMinor: number | undefined;
  const invoiceId = "invoice" in command ? command.invoice._id : original?.invoiceId;
  const invoice = invoiceId ? await ctx.db.get("studentInvoices", invoiceId) : null;
  if (invoiceId && (!invoice || invoice.schoolId !== schoolId)) throw new ConvexError("Invoice not found");
  if (evidenceAssetId && (await ctx.db.get("schoolAssets", evidenceAssetId))?.schoolId !== schoolId) {
    throw new ConvexError("Payment evidence not found");
  }
  if (command.kind === "opening_balance" && (!invoice || invoice.ledgerVersion !== undefined)) {
    throw new ConvexError("Invoice already has a ledger balance");
  }
  const kind = command.kind === "cancel" ? "adjustment" : command.kind;
  let amountMinor = "amountMinor" in command ? command.amountMinor : 0;
  if ("amountMinor" in command && kind !== "adjustment" && !(kind === "charge" && amountMinor === 0)) {
    requirePositiveMinor(amountMinor);
  }
  const effect = { ...emptyEffect };
  let fundingSource: Entry["fundingSource"] = "family";
  let paymentId: Id<"billingPayments"> | undefined;
  let receiptNumber: string | undefined;
  let allocationSplit: Entry["allocationSplit"];
  const splitAttempt = command.kind === "payment" && command.oldestFirstAttemptId
    ? await ctx.db.get("billingPaymentAttempts", command.oldestFirstAttemptId) : null;
  if (command.kind === "payment" && command.oldestFirstAttemptId && (
    !invoice || !splitAttempt?.oldestFirstReview || splitAttempt.schoolId !== schoolId || splitAttempt.invoiceId !== invoiceId ||
    splitAttempt.currency !== invoice.currency || splitAttempt.provider !== "paystack" || command.provider !== "paystack" ||
    !splitAttempt.providerMode || splitAttempt.providerMode !== command.providerMode ||
    splitAttempt.reference !== command.externalSettlementRef || command.receipt.reference !== command.externalSettlementRef ||
    splitAttempt.oldestFirstReview.studentId !== invoice.studentId || splitAttempt.oldestFirstReview.sessionId !== invoice.sessionId ||
    splitAttempt.oldestFirstReview.termId !== invoice.termId || splitAttempt.oldestFirstReview.amountMinor !== amountMinor ||
    command.fundingSource !== "family" || command.supersedesEntryId
  )) throw new ConvexError("The payment does not match the reviewed checkout");
  if (invoice?.manualOutstandingFee && command.kind === "payment" && command.provider !== "manual" && !splitAttempt) {
    throw new ConvexError("Use the original reviewed fee checkout for this payment");
  }
  let approvedVersion = splitAttempt?.oldestFirstReview?.reviewedVersion;
  if (command.kind === "payment" && command.reviewRecovery) {
    const transfer = await ctx.db.get("unmatchedBillingTransfers", command.reviewRecovery.transferId);
    const event = transfer && await ctx.db.get("paymentGatewayEvents", transfer.gatewayEventId);
    if (!splitAttempt || !transfer || transfer.resolution || transfer.schoolId !== schoolId || transfer.provider !== command.provider ||
        transfer.providerMode !== command.providerMode || transfer.currency !== invoice?.currency || transfer.modeBMismatchReason ||
        transfer.externalSettlementRef !== command.externalSettlementRef || transfer.amountMinor !== splitAttempt.grossAmountKobo ||
        !event?.signatureValid || event.verificationStatus !== "verified" || event.schoolId !== schoolId ||
        event.provider !== transfer.provider || event.providerMode !== transfer.providerMode || event.reference !== transfer.externalSettlementRef) {
      throw new ConvexError("The original verified payment is not available for this review");
    }
    approvedVersion = command.reviewRecovery.reviewedVersion;
  }
  let closingInvoiceVersion: number | undefined;
  let reduction: Entry["reduction"];
  let provider: Entry["provider"];
  let externalSettlementRef: string | undefined;
  let sponsorCreditId = command.kind === "sponsor_allocation" ? command.sponsorCreditId : original?.sponsorCreditId;
  if (original?.kind === "sponsor_credit") {
    const credit = await ctx.db.query("sponsorCredits").withIndex("by_entry_id", q => q.eq("entryId", original._id)).unique();
    sponsorCreditId = credit?._id;
    if (!credit || credit.remainingMinor !== original.amountMinor) throw new ConvexError("Reverse the allocations before reversing this credit");
  }
  const credit = sponsorCreditId ? await ctx.db.get("sponsorCredits", sponsorCreditId) : null;
  if (sponsorCreditId && (!credit || credit.schoolId !== schoolId)) throw new ConvexError("Sponsor credit not found");

  if (command.kind === "payment" || command.kind === "sponsor_credit") {
    provider = command.kind === "payment" ? command.provider : "manual";
    externalSettlementRef = command.externalSettlementRef;
    const existing = await ledgerBySettlement(ctx, schoolId, provider, externalSettlementRef);
    if (command.kind === "sponsor_credit") {
      if (await ledgerBySettlement(ctx, schoolId, "paystack", externalSettlementRef) ||
          (await paystackTransfersForReference(ctx, schoolId, externalSettlementRef)).length ||
          await findCompatibleReceipt(ctx, schoolId, "manual", externalSettlementRef) ||
          await findCompatibleReceipt(ctx, schoolId, "paystack", externalSettlementRef)) {
        throw new ConvexError("This payment reference has already been recorded");
      }
    }
    const supersedesId = command.kind === "payment" ? command.supersedesEntryId : undefined;
    if (supersedesId) {
      const supersedes = await ctx.db.get("ledgerEntries", supersedesId);
      const receipt = supersedes?.paymentId ? await ctx.db.get("billingPayments", supersedes.paymentId) : null;
      if (!supersedes || supersedes.schoolId !== schoolId || supersedes.externalSettlementRef !== externalSettlementRef ||
          supersedes.kind !== "payment" || !receipt || receipt.paymentMethod !== "bank_transfer" ||
          receipt.reconciliationStatus !== "unreconciled" || !await paymentReversal(ctx, receipt._id) ||
          (existing && existing._id !== supersedesId) || await settlementReplacement(ctx, supersedesId)) {
        throw new ConvexError("The original bank transfer must be reversed before correcting it");
      }
      // The first entry keeps its immutable settlement key. A replacement for a different
      // provider namespace claims that new key; otherwise lookup follows the replacement.
      if (existing) externalSettlementRef = undefined;
    } else if (existing) {
      if (command.kind !== "payment" || existing.kind !== "payment" || existing.invoiceId !== invoiceId ||
          existing.amountMinor !== amountMinor || existing.fundingSource !== command.fundingSource || existing.providerMode !== command.providerMode ||
          existing.allocationReviewVersion !== approvedVersion) {
        throw new ConvexError("This settlement reference is already linked to different payment details");
      }
      await ctx.db.insert("financeOperations", { schoolId, idempotencyKey, request, entryIds: [existing._id] });
      return existing._id;
    }
  }

  if (invoice && invoice.ledgerVersion === undefined && command.kind !== "opening_balance" && !splitAttempt) {
    await reconcileInvoiceOpening(ctx, invoice, { role: "opening_balance" });
  }

  const cancel = command.kind === "cancel" || original?.kind === "charge";
  const balanceMinor = invoice ? nairaToMinor(invoice.balanceDue) : 0;
  if (command.kind === "opening_balance") {
    if (!invoice) throw new ConvexError("Invoice not found");
    Object.assign(effect, invoiceAmounts(invoice));
    amountMinor = balanceMinor;
    const expected = Math.max(0, Math.max(0, effect.subtotalMinor - effect.waiverMinor - effect.discountMinor) - effect.paidMinor);
    if (expected !== balanceMinor || Math.max(0, effect.subtotalMinor - effect.waiverMinor - effect.discountMinor) !== nairaToMinor(invoice.totalAmount)) {
      throw new ConvexError("The old invoice totals do not reconcile. Review them before posting.");
    }
  } else if (command.kind === "charge" || command.kind === "adjustment") {
    effect.subtotalMinor = amountMinor;
  } else if (command.kind === "waiver" || command.kind === "discount") {
    if (!invoice || invoice.status === "cancelled" || invoice.status === "draft") throw new ConvexError("Invoice is not open");
    if ("direct" in command) {
      const verified = await requireCapability(ctx, schoolId, directReductionPermission);
      const policy = await currentInvoiceReductionPolicy(ctx, schoolId);
      if (verified.isPlatformAdmin || !verified.userId || verified.userId !== actor.userId || !await canManageInvoiceReductions(ctx, schoolId, verified, directReductionPermission) ||
          !policy?.directEnabled || policy.revision !== command.direct.policyRevision || !policy.directCapMinor ||
          invoice.currency !== "NGN" || amountMinor > policy.directCapMinor || invoiceVersion(invoice) !== command.direct.invoiceVersion) {
        throw new ConvexError("This reduction needs a new review or independent approval.");
      }
      reduction = { ...command.direct.reduction, policyRevision: policy.revision };
    } else {
      const approval = await ctx.db.get("approvalRequests", command.approvalRequestId);
      if (!approval || approval.schoolId !== schoolId || approval.kind !== command.kind || approval.decision ||
          !actor.userId || actor.userId === approval.requestedBy ||
          (actor.personId && actor.personId === approval.requestedByPersonId) || reason !== approval.reason ||
          !approval.targets.some(target => target.invoiceId === invoice._id &&
            target.amountMinor === amountMinor && target.version === invoiceVersion(invoice))) {
        throw new ConvexError("Invoice details changed or this adjustment is not approved");
      }
      reduction = approval.reduction;
    }
    if (reduction?.input.calculation.mode === "sibling" && await financeOperationByKey(ctx, schoolId, siblingPostingKey(invoice._id))) {
      throw new ConvexError("A sibling discount was already applied to this invoice.");
    }
    fundingSource = "waiver";
    if (amountMinor > balanceMinor) throw new ConvexError("Relief cannot exceed the unpaid balance");
    if (command.kind === "waiver") effect.waiverMinor = amountMinor;
    else effect.discountMinor = amountMinor;
  } else if (command.kind === "sponsor_credit") {
    fundingSource = "sponsor";
  } else if (command.kind === "payment" || command.kind === "sponsor_allocation") {
    if (!invoice || (command.kind === "sponsor_allocation" && invoice.currency !== "NGN")) {
      throw new ConvexError("Invoice currency does not match the credit");
    }
    const gateway = command.kind === "payment" && command.allowUnapplied;
    const payable = invoice.status !== "cancelled" && invoice.status !== "draft";
    if (!payable && !gateway) throw new ConvexError("This invoice cannot receive a payment");
    if (splitAttempt?.oldestFirstReview) {
      if (await findCompatibleReceipt(ctx, schoolId, "paystack", splitAttempt.reference) ||
          (await ledgerBySettlement(ctx, schoolId, "manual", splitAttempt.reference))?.kind === "sponsor_credit") {
        throw new ConvexError("This payment reference has already been recorded");
      }
      const review = await ctx.runQuery(internal.functions.billingOutstandingFees.readOldestFirstReview, {
        ...oldestFirstAttemptScope(splitAttempt), verifiedRecovery: command.kind === "payment" && command.reviewRecovery ? true : undefined,
      });
      if (review.reviewedVersion !== approvedVersion ||
          !matchesReviewedPeriodAllocations(review.rows, splitAttempt.oldestFirstReview.periodAllocations)) {
        throw new ConvexError("The reviewed fee split changed");
      }
      allocationSplit = review.rows.filter(row => row.appliedMinor > 0).map(row => ({
        invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, amountMinor: row.appliedMinor, balanceAfterMinor: row.afterMinor,
      }));
      effect.paidMinor = amountMinor;
    } else {
      if (!gateway && amountMinor > balanceMinor) throw new ConvexError("Payment cannot exceed the invoice balance due");
      effect.paidMinor = payable ? Math.min(amountMinor, balanceMinor) : 0;
    }
    fundingSource = command.kind === "payment" ? command.fundingSource : "sponsor";
    if (credit && credit.remainingMinor < amountMinor) throw new ConvexError("This allocation exceeds the available sponsor credit");
    const deposit = credit && command.kind === "sponsor_allocation" ? await ctx.db.get("ledgerEntries", credit.entryId) : null;
    const receipt: Receipt = command.kind === "payment" ? command.receipt : {
      reference: `SPONSOR-${idempotencyKey}`, receivedAt: now, paymentMethod: deposit?.sponsorPaymentMethod ?? "bank_transfer", reconciliationStatus: "reconciled",
    };
    receiptNumber = receipt.reference;
    paymentId = await insertReceipt(ctx, invoice, receipt, {
      amountMinor, paidMinor: effect.paidMinor, fundingSource, provider: provider ?? "manual",
      externalSettlementRef: command.kind === "payment" ? command.externalSettlementRef : undefined, actor, reason, now, allocationSplit,
    });
  } else if (original) {
    paymentId = original.paymentId;
    fundingSource = original.fundingSource;
    const prior = original.effect ?? emptyEffect;
    const { refunded, unapplied } = await paymentRefundTotals(ctx, original);
    if (command.kind === "payment_refund") {
      requirePositiveMinor(command.cumulativeRefundMinor);
      if (command.cumulativeRefundMinor > original.amountMinor) throw new ConvexError("Refund exceeds the payment");
      if (command.cumulativeRefundMinor <= refunded) return original._id;
      cumulativeRefundMinor = command.cumulativeRefundMinor;
      amountMinor = refunded - cumulativeRefundMinor;
      effect.paidMinor = Math.max(0, refunded - unapplied) - Math.max(0, cumulativeRefundMinor - unapplied);
    } else {
      amountMinor = refunded - original.amountMinor;
      effect.subtotalMinor = -prior.subtotalMinor;
      effect.paidMinor = Math.max(0, refunded - unapplied) - prior.paidMinor;
      effect.waiverMinor = -prior.waiverMinor;
      effect.discountMinor = -prior.discountMinor;
    }
    // Refund the last allocation first. Previously refunded cents must not be reversed twice.
    allocationSplit = splitRefundDeltas(original, refunded, command.kind === "payment_refund" ? original.amountMinor - command.cumulativeRefundMinor : 0);
  }

  if (invoice && allocationSplit) {
    for (const allocation of allocationSplit) {
      const target = await ctx.db.get("studentInvoices", allocation.invoiceId);
      if (!target || target.schoolId !== schoolId || target.studentId !== invoice.studentId || target.currency !== invoice.currency) {
        throw new ConvexError("An allocation bill is outside this payment's scope");
      }
      if (target.ledgerVersion === undefined) await reconcileInvoiceOpening(ctx, target, { role: "opening_balance" });
      if (command.kind === "payment" && allocationSplit.length === 1 && target._id === invoice._id &&
          allocation.balanceAfterMinor === 0 && allocation.amountMinor === nairaToMinor(target.balanceDue) && allocation.amountMinor > 0 &&
          splitAttempt?.checkoutOrigin === "family_portal" && splitAttempt.gatewayReference === command.externalSettlementRef && !splitAttempt.paymentId &&
          command.receipt.paymentMethod === "online" && await matchesPortalCheckoutPeriod(ctx, splitAttempt, target)) {
        const opened = await ctx.db.get("studentInvoices", target._id);
        if (opened) closingInvoiceVersion = (opened.ledgerVersion ?? 0) + 1;
      }
      await applyInvoiceEffect(ctx, target, { ...emptyEffect, paidMinor: allocation.amountMinor }, fundingSource, now,
        allocation.amountMinor > 0 && paymentId && command.kind === "payment"
          ? { lastPaymentId: paymentId, lastPaymentAt: command.receipt.receivedAt } : {});
    }
  } else if (invoice && command.kind !== "opening_balance") {
    const before = invoiceAmounts(invoice);
    if (command.kind === "cancel") amountMinor = -balanceMinor;
    if (cancel && (before.paidMinor > 0 || (original?.kind === "charge" &&
      (before.subtotalMinor !== original.amountMinor || before.waiverMinor || before.discountMinor)))) {
      throw new ConvexError("Reverse payments and adjustments before cancelling this charge");
    }
    const hasEffect = Object.values(effect).some(amount => amount !== 0);
    if (hasEffect || cancel || command.kind === "adjustment" || command.kind === "charge") {
      if (command.kind === "payment" && provider === "paystack" && command.providerMode && fundingSource === "family" &&
          command.receipt.paymentMethod === "online" && effect.paidMinor === balanceMinor && balanceMinor > 0 &&
          before.subtotalMinor - before.waiverMinor - before.discountMinor === before.paidMinor + effect.paidMinor &&
          invoice.revokedAt == null && (invoice.status === "issued" || invoice.status === "partially_paid" || invoice.status === "overdue")) {
        const [attempt, duplicate] = await ctx.db.query("billingPaymentAttempts").withIndex("by_school_and_reference", q =>
          q.eq("schoolId", schoolId).eq("reference", command.externalSettlementRef)).take(2);
        if (!duplicate && attempt?.checkoutOrigin === "family_portal" && attempt.invoiceId === invoice._id &&
            attempt.provider === "paystack" && attempt.providerMode === command.providerMode && attempt.currency === invoice.currency &&
            attempt.gatewayReference === command.externalSettlementRef && !attempt.paymentId &&
            (attempt.schoolAmountKobo ?? nairaToMinor(attempt.amount)) === amountMinor &&
            await matchesPortalCheckoutPeriod(ctx, attempt, invoice)) closingInvoiceVersion = (invoice.ledgerVersion ?? 0) + 1;
      }
      await applyInvoiceEffect(ctx, invoice, effect, fundingSource, now, {
        ...(command.kind === "adjustment" ? { lineItems: command.lineItems } : {}),
        ...(cancel ? { status: "cancelled", revokedAt: now, revokedBy: actor.userId, revocationReason: reason } : {}),
        ...(effect.paidMinor > 0 && paymentId ? {
          lastPaymentId: paymentId, lastPaymentAt: command.kind === "payment" ? command.receipt.receivedAt : now,
        } : {}),
      });
      if (cancel && invoice.manualOutstandingFee) {
        const claim = await ctx.db.query("documentedArrearsReferences").withIndex("by_invoice", q =>
          q.eq("invoiceId", invoice._id)).unique();
        if (claim?.status === "active") {
          await ctx.db.patch("documentedArrearsReferences", claim._id, { status: "released", updatedAt: now });
        }
      }
    }
  }
  if (credit) {
    const remainingMinor = credit.remainingMinor + (original?.kind === "sponsor_credit" ? amountMinor : -effect.paidMinor);
    await ctx.db.patch("sponsorCredits", credit._id, { remainingMinor });
  }

  const profile = command.kind === "sponsor_credit" && command.sponsorProfileId
    ? await requireActiveSponsorProfile(ctx, schoolId, command.sponsorProfileId) : null;
  const entryId = await ctx.db.insert("ledgerEntries", {
    schoolId, studentId: invoice?.studentId, invoiceId, kind, currency: invoice?.currency ?? "NGN",
    amountMinor, fundingSource, idempotencyKey, request, provider, externalSettlementRef,
    providerMode: command.kind === "payment" ? command.providerMode : undefined,
    paymentId, receiptNumber, closingInvoiceVersion, allocationSplit, allocationReviewVersion: approvedVersion,
    reversesEntryId: original?._id, cumulativeRefundMinor, sponsorCreditId,
    supersedesEntryId: command.kind === "payment" ? command.supersedesEntryId : undefined,
    approvalRequestId: "approvalRequestId" in command ? command.approvalRequestId : undefined,
    reduction,
    actorUserId: actor.userId, actorRole: actor.role, reason, externalReference, evidenceAssetId,
    sponsorPaymentMethod: command.kind === "sponsor_credit" ? command.sponsorPaymentMethod : undefined,
    recordedAt: now, effect: invoice ? effect : undefined,
  });
  let linkedCreditId = credit?._id;
  if (command.kind === "opening_balance" && invoice) {
    await ctx.db.patch("studentInvoices", invoice._id, { ledgerVersion: 0 });
  } else if (command.kind === "sponsor_credit") {
    linkedCreditId = await ctx.db.insert("sponsorCredits", { schoolId, entryId, remainingMinor: amountMinor, sponsorProfileId: profile?._id });
    if (profile) {
      const totalCreditRecordedMinor = profile.totalCreditRecordedMinor + amountMinor;
      requirePositiveMinor(totalCreditRecordedMinor);
      await ctx.db.patch("sponsorProfiles", profile._id, { totalCreditRecordedMinor });
    }
  }
  // Index only references to original postings. Money and reversals remain in the ledger.
  const profileId = profile?._id ?? (command.kind === "sponsor_allocation" ? credit?.sponsorProfileId : undefined);
  if (profileId && linkedCreditId) {
    await ctx.db.insert("sponsorProfileLedgerEntries", { schoolId, sponsorProfileId: profileId, sponsorCreditId: linkedCreditId, entryId });
  }
  if (invoice && reduction?.input.calculation.mode === "sibling") {
    await ctx.db.insert("financeOperations", { schoolId, idempotencyKey: siblingPostingKey(invoice._id), request, entryIds: [entryId] });
  }
  await financeAudit(ctx, schoolId, actor, "direct" in command ? `direct_${kind}` : kind, "ledgerEntry", entryId, idempotencyKey);
  return entryId;
}

export function reconcileInvoiceOpening(ctx: MutationCtx, invoice: Invoice, actor: Actor) {
  return postLedgerEntry(ctx, {
    kind: "opening_balance", schoolId: invoice.schoolId, invoice,
    idempotencyKey: `opening:${invoice._id}`, request: String(invoice._id), actor,
    reason: "Opening balance from the existing invoice; historical receipts are unchanged",
  });
}
