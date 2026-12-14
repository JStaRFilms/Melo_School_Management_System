import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { financeOperationByKey, invoiceVersion } from "./billingLedger";
import { nairaToMinor } from "./billingShared";
import { eligiblePercentageBase, siblingMatch, siblingPolicyForInvoice, siblingPostingKey } from "./invoiceReductionRules";

const scopeConflict = "The complete set of eligible invoices can't be reviewed. Check the household, unpaid fees and rule version before trying again.";
const maxHouseholdRecords = 25;
const maxInvoices = 50;
const compareInvoice = (a: Doc<"studentInvoices">, b: Doc<"studentInvoices">) => a.issuedAt - b.issuedAt || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
const payable = (invoice: Doc<"studentInvoices">) => invoice.balanceDue > 0 && !["draft", "cancelled"].includes(invoice.status);
const enrolled = (student: Doc<"students">) => !student.isArchived && (!student.enrollmentStatus || student.enrollmentStatus === "active");
const sameScope = (invoice: Doc<"studentInvoices">, anchor: Doc<"studentInvoices">) => invoice.schoolId === anchor.schoolId &&
  invoice.sessionId === anchor.sessionId && invoice.termId === anchor.termId && invoice.currency === anchor.currency;

export const percentMinor = (baseMinor: number, rateBps: number) => Number((BigInt(baseMinor) * BigInt(rateBps) + BigInt(5000)) / BigInt(10000));

export function distributeFamilyReduction(bases: number[], totalMinor: number) {
  const denominator = bases.reduce((sum, base) => sum + BigInt(base), BigInt(0));
  if (!denominator) return bases.map(() => 0);
  const parts = bases.map((base, index) => {
    const numerator = BigInt(totalMinor) * BigInt(base);
    return { index, amount: Number(numerator / denominator), remainder: numerator % denominator };
  });
  const amounts = parts.map(part => part.amount);
  const spare = totalMinor - amounts.reduce((sum, amount) => sum + amount, 0);
  // Callers supply oldest issuance then stable ID order.
  parts.sort((left, right) => left.remainder > right.remainder ? -1 : left.remainder < right.remainder ? 1 : left.index - right.index);
  for (const part of parts.slice(0, spare)) amounts[part.index]++;
  return amounts;
}

async function childIdentity(ctx: QueryCtx, student: Doc<"students">) {
  const user = await ctx.db.get("users", student.userId);
  if (!user || user.schoolId !== student.schoolId) return null;
  const links = await ctx.db.query("branchMemberships").withIndex("by_legacy_user", q => q.eq("legacyUserId", user._id)).take(2);
  const reverse = links[0];
  if (links.length > 1 || (reverse && (reverse.schoolId !== student.schoolId || (user.personId && reverse.personId !== user.personId)))) return null;
  const personId = user.personId ?? reverse?.personId;
  if (!personId) return user._id;
  const [person, memberships] = await Promise.all([
    ctx.db.get("persons", personId),
    ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", student.schoolId)).take(2),
  ]);
  if (!person || person.identityReconciliationState === "reconciliation_required" || memberships.length > 1) return null;
  return personId;
}

export async function siblingReductionQuote(ctx: QueryCtx, anchor: Doc<"studentInvoices">, selectedInvoiceIds?: Id<"studentInvoices">[]) {
  const policy = await siblingPolicyForInvoice(ctx, anchor);
  const rule = policy?.sibling;
  const scope = rule?.scope ?? "student";
  const blocked = (conflict: string) => ({ scope, conflict, rows: [], candidates: [] });
  if (!rule || !policy) return blocked("No sibling discount rule was in effect when this invoice was issued.");
  const match = await siblingMatch(ctx, anchor);
  if (match.conflict || !match.familyId) return blocked(match.conflict ?? scopeConflict);
  if (selectedInvoiceIds && (scope === "family" || selectedInvoiceIds.length < 1 || selectedInvoiceIds.length > maxInvoices ||
    new Set(selectedInvoiceIds).size !== selectedInvoiceIds.length)) return blocked(scopeConflict);

  const household = await ctx.db.query("students").withIndex("by_family", q => q.eq("familyId", match.familyId)).take(maxHouseholdRecords + 1);
  if (household.length > maxHouseholdRecords || household.some(student => student.schoolId !== anchor.schoolId)) return blocked(scopeConflict);
  const active = household.filter(enrolled);
  const identities = await Promise.all(active.map(student => childIdentity(ctx, student)));
  if (identities.includes(null) || new Set(identities).size !== active.length) return blocked(scopeConflict);
  const tier = rule.tiers.findLast(candidate => candidate.minimumChildren <= active.length);
  if (!tier) return blocked("This household does not meet the school's sibling discount rule.");

  const batches = await Promise.all(active.map(student => ctx.db.query("studentInvoices")
    .withIndex("by_student", q => q.eq("studentId", student._id)).order("desc").take(maxInvoices + 1)));
  if (batches.some(batch => batch.length > maxInvoices || batch.some(invoice => invoice.schoolId !== anchor.schoolId))) return blocked(scopeConflict);
  const invoices = batches.flat().filter(invoice => sameScope(invoice, anchor)).sort(compareInvoice);
  if (invoices.length > maxInvoices) return blocked(scopeConflict);
  const previouslyApplied = await Promise.all(invoices.map(invoice => financeOperationByKey(ctx, anchor.schoolId, siblingPostingKey(invoice._id))));
  if (scope === "family" && previouslyApplied.some(Boolean)) return blocked("A sibling discount was already applied to an invoice in this review.");

  const candidates = [];
  for (let at = 0; at < invoices.length; at++) {
    const invoice = invoices[at];
    if (!payable(invoice) || previouslyApplied[at]) continue;
    const version = await siblingPolicyForInvoice(ctx, invoice);
    if (scope === "family" && version?.revision !== policy.revision) return blocked(scopeConflict);
    const candidateBase = eligiblePercentageBase(invoice, version?.sibling?.categories ?? rule.categories);
    if (candidateBase === 0) continue;
    if (version?.revision !== policy.revision || candidateBase === null) {
      if (scope === "family" || (selectedInvoiceIds ?? [anchor._id]).includes(invoice._id)) return blocked(scopeConflict);
      continue;
    }
    candidates.push({ invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, studentId: invoice.studentId,
      baseMinor: candidateBase, beforeMinor: nairaToMinor(invoice.balanceDue), currency: invoice.currency, version: invoiceVersion(invoice) });
  }
  const selected = scope === "family" ? candidates : candidates.filter(row => (selectedInvoiceIds ?? [anchor._id]).includes(row.invoiceId));
  if (scope === "student" && selected.length !== (selectedInvoiceIds?.length ?? 1)) {
    if (selectedInvoiceIds) return blocked(scopeConflict);
    return { ...blocked(previouslyApplied[invoices.findIndex(invoice => invoice._id === anchor._id)] ? "A sibling discount was already applied to this invoice." : "This invoice has no eligible unpaid fees."),
      candidates: candidates.map(({ invoiceId, invoiceNumber }) => ({ invoiceId, invoiceNumber })) };
  }
  const baseMinor = selected.reduce((sum, row) => sum + row.baseMinor, 0);
  if (!baseMinor || !Number.isSafeInteger(baseMinor)) return blocked(scopeConflict);
  const shares = scope === "family" ? distributeFamilyReduction(selected.map(row => row.baseMinor), percentMinor(baseMinor, tier.rateBps))
    : selected.map(row => percentMinor(row.baseMinor, tier.rateBps));
  if (!shares.some(amount => amount > 0)) return blocked("The discount rounds to less than one kobo.");
  const rows = selected.map((row, index) => ({ ...row, amountMinor: shares[index], afterMinor: row.beforeMinor - shares[index], conflict: null }));
  return { scope, conflict: null, rows, candidates: candidates.map(({ invoiceId, invoiceNumber }) => ({ invoiceId, invoiceNumber })),
    baseMinor, rateBps: tier.rateBps, policyRevision: policy.revision, tierMinimum: tier.minimumChildren,
    householdCount: active.length, householdVersion: [match.familyId, active.map((student, index) => [student._id, identities[index]]).sort()], categories: rule.categories };
}
