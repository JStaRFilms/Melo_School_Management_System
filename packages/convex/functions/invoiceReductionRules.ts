import { ConvexError } from "convex/values";
import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { invoiceReductionInput, reductionFeeCategory, siblingReductionRule } from "../schema/v2Finance";
import { isMembershipProprietor } from "./academic/rbac";
import { nairaToMinor } from "./billingShared";

export type ReductionInput = Infer<typeof invoiceReductionInput>;
type FeeCategory = Infer<typeof reductionFeeCategory>;
const categories: FeeCategory[] = ["tuition", "boarding", "transport", "exam", "activity", "other"];
export const directReductionPermission = "finance.waivers.apply_direct";
export const reductionSetupPermission = "finance.waivers.configure";
export const siblingPostingKey = (invoiceId: Id<"studentInvoices">) => `sibling-reduction:${invoiceId}`;

export const currentInvoiceReductionPolicy = (ctx: QueryCtx, schoolId: Id<"schools">) => ctx.db.query("invoiceReductionPolicies")
  .withIndex("by_school", q => q.eq("schoolId", schoolId)).order("desc").first();

export async function canManageInvoiceReductions(ctx: QueryCtx, schoolId: Id<"schools">, actor: {
  membershipId?: Id<"branchMemberships">; effectiveCapabilities: string[];
}, permission: typeof directReductionPermission | typeof reductionSetupPermission) {
  if (!actor.membershipId || !actor.effectiveCapabilities.includes(permission)) return false;
  const membership = await ctx.db.get("branchMemberships", actor.membershipId);
  return membership?.schoolId === schoolId && await isMembershipProprietor(ctx, membership);
}

export function checkedCategories(values: FeeCategory[]) {
  if (values.length < 1 || values.length > categories.length || new Set(values).size !== values.length) {
    throw new ConvexError("Choose one or more different school fee categories.");
  }
  return categories.filter(category => values.includes(category));
}

export function checkedRate(rateBps: number) {
  if (!Number.isSafeInteger(rateBps) || rateBps < 1 || rateBps > 10_000) throw new ConvexError("Enter a percentage greater than 0 and no higher than 100, with up to two decimals.");
  return rateBps;
}

export function checkedSiblingRule(rule: Infer<typeof siblingReductionRule>) {
  if (!rule.tiers.length || rule.tiers.length > 4 || new Set(rule.tiers.map(tier => tier.minimumChildren)).size !== rule.tiers.length) {
    throw new ConvexError("Set one rate per threshold: 2, 3, 4 or 5 or more enrolled children.");
  }
  if (!Number.isSafeInteger(rule.effectiveAt) || rule.effectiveAt <= 0) throw new ConvexError("Set when the sibling rule takes effect.");
  return { tiers: rule.tiers.map(tier => ({ minimumChildren: tier.minimumChildren, rateBps: checkedRate(tier.rateBps) }))
    .sort((a, b) => a.minimumChildren - b.minimumChildren), categories: checkedCategories(rule.categories), effectiveAt: rule.effectiveAt, scope: rule.scope };
}

export const latestSiblingPolicy = (ctx: QueryCtx, schoolId: Id<"schools">) => ctx.db.query("invoiceReductionPolicies")
  .withIndex("by_school_and_sibling_effective_at", q => q.eq("schoolId", schoolId).gt("sibling.effectiveAt", undefined)).order("desc").first();

export const siblingPolicyForInvoice = (ctx: QueryCtx, invoice: Doc<"studentInvoices">) => ctx.db.query("invoiceReductionPolicies")
  .withIndex("by_school_and_sibling_effective_at", q => q.eq("schoolId", invoice.schoolId)
    .gt("sibling.effectiveAt", undefined).lte("sibling.effectiveAt", invoice.issuedAt)).order("desc").first();

export function eligiblePercentageBase(invoice: Doc<"studentInvoices">, eligible: FeeCategory[]) {
  const beforeMinor = nairaToMinor(invoice.balanceDue);
  // Invoices store school charges. Melo and provider charges are on checkout, not these lines.
  const lines = invoice.lineItems.filter(item => (!item.isOptional || item.isSelected !== false) && item.amount !== 0);
  if (eligible.length === categories.length) return beforeMinor;
  const selectedMinor = lines.map(item => nairaToMinor(item.amount));
  const subtotal = nairaToMinor(invoice.subtotal);
  if (!lines.length || selectedMinor.some(amount => amount < 0) || selectedMinor.reduce((a, b) => a + b, 0) !== subtotal) return null;
  if (lines.every(item => eligible.includes(item.category))) return beforeMinor;
  if (subtotal !== beforeMinor || invoice.amountPaid || invoice.waiverAmount || invoice.discountAmount || invoice.lastPaymentId || (invoice.ledgerVersion ?? 0) > 1) return null;
  return lines.reduce((sum, item, index) => sum + (eligible.includes(item.category) ? selectedMinor[index] : 0), 0);
}

export async function siblingMatch(ctx: QueryCtx, invoice: Doc<"studentInvoices">) {
  const student = await ctx.db.get("students", invoice.studentId);
  const active = student?.schoolId === invoice.schoolId && !student.isArchived && (!student.enrollmentStatus || student.enrollmentStatus === "active");
  if (!active) return { familyId: undefined, count: 0, conflict: "The student is not currently enrolled in this school." };
  const familyId = student.familyId;
  if (!familyId || (await ctx.db.get("families", familyId))?.schoolId !== invoice.schoolId) {
    return { familyId: undefined, count: 0, conflict: "This student is not linked to a household in this school." };
  }
  const matches = await ctx.db.query("students").withIndex("by_family", q => q.eq("familyId", familyId))
    .filter(q => q.and(q.eq(q.field("schoolId"), invoice.schoolId), q.neq(q.field("_id"), student._id), q.neq(q.field("isArchived"), true),
      q.or(q.eq(q.field("enrollmentStatus"), undefined), q.eq(q.field("enrollmentStatus"), "active"))))
    .take(4);
  return { familyId, count: matches.length + 1, conflict: null };
}
