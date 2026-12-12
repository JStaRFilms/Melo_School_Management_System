import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { financeInvoice } from "./billingFinanceAccess";
import { financeOperationByKey, invoiceVersion, requirePositiveMinor } from "./billingLedger";
import { nairaToMinor } from "./billingShared";
import { checkedCategories, checkedRate, currentInvoiceReductionPolicy, eligiblePercentageBase, siblingMatch, siblingPolicyForInvoice, siblingPostingKey, type ReductionInput } from "./invoiceReductionRules";

export async function quoteInvoiceReduction(ctx: QueryCtx, schoolId: Id<"schools">, input: ReductionInput) {
  const invoice = await financeInvoice(ctx, schoolId, input.invoiceId);
  const policy = await currentInvoiceReductionPolicy(ctx, schoolId);
  const beforeMinor = nairaToMinor(invoice.balanceDue);
  const mode = input.calculation.mode;
  let conflict: string | null = beforeMinor <= 0 || invoice.status === "cancelled" || invoice.status === "draft" ? "This invoice has no unpaid issued fees." : null;
  let amountMinor = 0;
  let baseMinor: number | null = null;
  let rateBps: number | undefined;
  let eligibleCategories;
  let householdId: string | undefined;
  let householdCount: number | undefined;
  let policyRevision: number | undefined;
  let tierMinimum: number | undefined;
  if (input.calculation.mode === "fixed") {
    amountMinor = input.calculation.amountMinor;
    requirePositiveMinor(amountMinor);
  } else {
    if (input.calculation.mode === "sibling") {
      if (input.kind !== "discount") throw new ConvexError("The sibling rule applies only to discounts.");
      const ruleVersion = await siblingPolicyForInvoice(ctx, invoice);
      const rule = ruleVersion?.sibling;
      if (!rule || !ruleVersion) conflict ??= "No sibling discount rule was in effect when this invoice was issued.";
      else {
        const match = await siblingMatch(ctx, invoice);
        householdId = match.familyId;
        householdCount = match.count;
        conflict ??= match.conflict;
        if (await financeOperationByKey(ctx, schoolId, siblingPostingKey(invoice._id))) conflict ??= "A sibling discount was already applied to this invoice.";
        const tier = rule.tiers.findLast(candidate => candidate.minimumChildren <= match.count);
        if (!tier) conflict ??= "This household does not meet the school's sibling discount rule.";
        eligibleCategories = rule.categories;
        rateBps = tier?.rateBps;
        tierMinimum = tier?.minimumChildren;
        policyRevision = ruleVersion.revision;
      }
    } else {
      eligibleCategories = checkedCategories(input.calculation.categories);
      rateBps = checkedRate(input.calculation.rateBps);
    }
    if (eligibleCategories && rateBps !== undefined) {
      baseMinor = eligiblePercentageBase(invoice, eligibleCategories);
      if (baseMinor === null) conflict ??= "The remaining amount for the selected fees can't be verified. Use a fixed waiver or student discount instead.";
      else {
        // Round half up in integer kobo without multiplying a large JavaScript number.
        amountMinor = Number((BigInt(baseMinor) * BigInt(rateBps) + BigInt(5000)) / BigInt(10_000));
        if (amountMinor < 1) conflict ??= "These fees do not have a payable reduction amount.";
      }
    }
  }
  if (amountMinor > beforeMinor) conflict ??= "Amount exceeds the unpaid balance.";
  const version = invoiceVersion(invoice);
  const fingerprint = JSON.stringify([schoolId, invoice._id, version, input.kind, mode, amountMinor, baseMinor, rateBps, eligibleCategories, policyRevision, householdId, householdCount]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  const reviewedVersion = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const snapshot = { input, reviewedVersion, baseMinor: baseMinor ?? undefined, rateBps, policyRevision };
  const row = { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, studentId: invoice.studentId, currency: invoice.currency,
    amountMinor, beforeMinor, afterMinor: conflict ? beforeMinor : beforeMinor - amountMinor, version, conflict };
  return { row, snapshot, policy, eligibleCategories, tierMinimum, householdCount };
}
