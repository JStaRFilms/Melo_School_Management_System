import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { financeInvoice } from "./billingFinanceAccess";
import { invoiceVersion, requirePositiveMinor } from "./billingLedger";
import { nairaToMinor } from "./billingShared";
import { checkedCategories, checkedRate, currentInvoiceReductionPolicy, eligiblePercentageBase, type ReductionInput } from "./invoiceReductionRules";
import { percentMinor, siblingReductionQuote } from "./siblingReductionQuote";

async function reviewDigest(value: unknown) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function quoteInvoiceReduction(ctx: QueryCtx, schoolId: Id<"schools">, input: ReductionInput) {
  const invoice = await financeInvoice(ctx, schoolId, input.invoiceId);
  const policy = await currentInvoiceReductionPolicy(ctx, schoolId);
  const beforeMinor = nairaToMinor(invoice.balanceDue);
  const version = invoiceVersion(invoice);
  const row = { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, studentId: invoice.studentId, currency: invoice.currency, beforeMinor, version };
  if (input.calculation.mode === "sibling") {
    if (input.kind !== "discount") throw new ConvexError("The sibling rule applies only to discounts.");
    const quote = await siblingReductionQuote(ctx, invoice, input.calculation.selectedInvoiceIds);
    const shares = quote.rows.map(({ invoiceId, baseMinor, amountMinor }) => ({ invoiceId, baseMinor, amountMinor }));
    const reviewedVersion = await reviewDigest([schoolId, input, quote.policyRevision, quote.householdVersion,
      quote.rows.map(({ invoiceId, baseMinor, amountMinor, version }) => [invoiceId, baseMinor, amountMinor, version])]);
    const amountMinor = shares.reduce((sum, share) => sum + share.amountMinor, 0);
    return { row: { ...row, amountMinor, afterMinor: quote.rows.length === 1 ? quote.rows[0].afterMinor : beforeMinor, conflict: quote.conflict },
      rows: quote.rows, policy, eligibleCategories: quote.categories, tierMinimum: quote.tierMinimum, householdCount: quote.householdCount,
      siblingScope: quote.scope, candidates: quote.candidates,
      snapshot: { input, reviewedVersion, shares, baseMinor: quote.baseMinor, rateBps: quote.rateBps, policyRevision: quote.policyRevision } };
  }
  let conflict: string | null = beforeMinor <= 0 || invoice.status === "cancelled" || invoice.status === "draft" ? "This invoice has no unpaid issued fees." : null;
  let amountMinor = 0;
  let baseMinor: number | undefined;
  let rateBps: number | undefined;
  let eligibleCategories;
  if (input.calculation.mode === "fixed") {
    amountMinor = input.calculation.amountMinor;
    requirePositiveMinor(amountMinor);
  } else {
    eligibleCategories = checkedCategories(input.calculation.categories);
    rateBps = checkedRate(input.calculation.rateBps);
    baseMinor = eligiblePercentageBase(invoice, eligibleCategories) ?? undefined;
    if (baseMinor === undefined) conflict ??= "The remaining amount for the selected fees can't be verified. Use a fixed waiver or student discount instead.";
    else {
      amountMinor = percentMinor(baseMinor, rateBps);
      if (amountMinor < 1) conflict ??= "These fees do not have a payable reduction amount.";
    }
  }
  if (amountMinor > beforeMinor) conflict ??= "Amount exceeds the unpaid balance.";
  const reviewedVersion = await reviewDigest([schoolId, invoice._id, version, input.kind, input.calculation.mode, amountMinor, baseMinor, rateBps, eligibleCategories]);
  const pricedRow = { ...row, amountMinor, afterMinor: conflict ? beforeMinor : beforeMinor - amountMinor, conflict };
  return { row: pricedRow, rows: [pricedRow], policy, eligibleCategories, tierMinimum: undefined, householdCount: undefined,
    siblingScope: undefined, candidates: [], snapshot: { input, reviewedVersion, baseMinor, rateBps, policyRevision: undefined } };
}
