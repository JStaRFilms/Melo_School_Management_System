import { ConvexError, type Infer } from "convex/values";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { billingEmailBinding, billingNoticeKind } from "../schema/v2BillingEmail";
import { resolveParentAudience } from "./academic/commsAudience";
import { normalizeDeliverableEmail } from "./academic/emailSender";
import { nairaToMinor } from "./billingShared";

export type BillingNoticeKind = Infer<typeof billingNoticeKind>;
type Binding = Infer<typeof billingEmailBinding>;
export const maxNoticeInvoices = 100;
export const maxNoticeRecipients = 150;

// Release only after guardians can manage their choices in Family Portal and the complete path is reviewed.
export const billingNoticeDeliveryEnabled: boolean = false;
export const isBillingNotice = (kind: string): kind is BillingNoticeKind => kind === "new_bill" || kind === "fee_reminder";

export function noticeInvoiceState(invoice: Doc<"studentInvoices">): "draft" | "cancelled" | "cleared" | "eligible" {
  if (invoice.status === "draft") return "draft";
  if (invoice.status === "cancelled" || invoice.revokedAt != null) return "cancelled";
  if (invoice.status === "paid" || nairaToMinor(invoice.balanceDue) <= 0) return "cleared";
  return "eligible";
}

async function guardianConsent(ctx: QueryCtx, kind: BillingNoticeKind, schoolId: Id<"schools">, id: Id<"users">, email: string) {
  const [user, preferences] = await Promise.all([
    ctx.db.get("users", id),
    ctx.db.query("guardianBillingEmailChoices").withIndex("by_school_and_guardian", q => q.eq("schoolId", schoolId).eq("guardianId", id)).take(2),
  ]);
  const choice = preferences.length === 1 ? preferences[0].choices[kind] : undefined;
  if (!user || user.schoolId !== schoolId || user.isArchived || user.role !== "parent" || !user.personId || !user.authTokenIdentifier ||
    normalizeDeliverableEmail(user.email) !== email || !choice?.enabled || choice.address !== email) return null;
  const personId = user.personId;
  const [person, memberships, identities] = await Promise.all([
    ctx.db.get("persons", personId),
    ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", schoolId)).take(2),
    ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", user.authTokenIdentifier)).take(2),
  ]);
  if (person?.status !== "active" || person.identityReconciliationState === "reconciliation_required" ||
    identities.length !== 1 || identities[0]._id !== personId || normalizeDeliverableEmail(person.email) !== email ||
    memberships.length !== 1 || memberships[0].status !== "active" || memberships[0].legacyUserId !== id) return null;
  return { personId, preferenceRevision: choice.revision };
}

export async function noticeAudience(ctx: QueryCtx, schoolId: Id<"schools">, kind: BillingNoticeKind, invoices: Doc<"studentInvoices">[]) {
  const byStudent = new Map<Id<"students">, Id<"studentInvoices">[]>();
  for (const invoice of invoices) byStudent.set(invoice.studentId, [...byStudent.get(invoice.studentId) ?? [], invoice._id]);
  const audience = await resolveParentAudience(ctx, schoolId, { kind: "students", studentIds: [...byStudent.keys()] });
  const byEmail = new Map<string, typeof audience.linkedRecipients>();
  for (const guardian of audience.linkedRecipients) byEmail.set(guardian.email, [...byEmail.get(guardian.email) ?? [], guardian]);
  if (byEmail.size > maxNoticeRecipients || audience.linkedRecipients.length > 450) {
    throw new ConvexError("This guardian audience is too large. Review fewer invoices.");
  }
  return Promise.all([...byEmail.entries()].sort(([a], [b]) => a.localeCompare(b)).map(async ([email, links]) => {
    const users = [...new Set(links.map(link => link.userId))].sort();
    const consents = await Promise.all(users.map(id => guardianConsent(ctx, kind, schoolId, id, email)));
    const byUser = new Map(users.map((id, i) => [id, consents[i]]));
    const bindings = links.flatMap(({ userId, familyId, studentId }) => {
      const consent = byUser.get(userId);
      if (!consent || !familyId) return [];
      return (byStudent.get(studentId) ?? []).map(invoiceId => ({ ...consent, invoiceId, guardianId: userId, familyId }));
    });
    return { email, users, bindings: consents.every(Boolean) ? bindings : [], recipient: links[0] };
  }));
}

export async function suppressIneligibleBillingDeliveries(ctx: MutationCtx,
  campaign: Doc<"commsCampaigns">, kind: BillingNoticeKind, deliveries: Doc<"commsDeliveries">[], now: number) {
  const school = await ctx.db.get("schools", campaign.schoolId);
  const features = resolveSchoolModuleFeatures(school?.features);
  const ids = campaign.billingNoticeInvoiceIds ?? [];
  const invoices = school?.status === "active" && features.billing && features.collectionsV2 && features.familyPortal && ids.length <= maxNoticeInvoices ? (await Promise.all(ids.map(id => ctx.db.get("studentInvoices", id))))
    .flatMap(invoice => invoice?.schoolId === campaign.schoolId && noticeInvoiceState(invoice) === "eligible" ? [invoice] : []) : [];
  let audience: Awaited<ReturnType<typeof noticeAudience>> = [];
  try { audience = await noticeAudience(ctx, campaign.schoolId, kind, invoices); }
  catch (error) { if (!(error instanceof ConvexError)) throw error; }
  const current = new Map(audience.map(row => [row.email, row]));
  const key = (binding: Binding) => JSON.stringify([binding.guardianId, binding.personId, binding.preferenceRevision, binding.invoiceId, binding.familyId]);
  const allowed: Doc<"commsDeliveries">[] = [];
  for (const delivery of deliveries) {
    const reviewed = delivery.billingEmailBindings ?? [];
    const row = current.get(delivery.recipientEmail);
    const priorKeys = new Set(reviewed.map(key));
    // Never let an opt-out on a shared mailbox be bypassed by choosing another guardian.
    const allChoicesCurrent = (await Promise.all([...new Set(reviewed.map(binding => binding.guardianId))].map(async id => {
      const currentChoice = await guardianConsent(ctx, kind, campaign.schoolId, id, delivery.recipientEmail);
      return currentChoice && reviewed.some(binding => binding.guardianId === id && binding.personId === currentChoice.personId &&
        binding.preferenceRevision === currentChoice.preferenceRevision);
    }))).every(Boolean);
    if (delivery.schoolId === campaign.schoolId && allChoicesCurrent && row?.bindings.length && row.bindings.every(binding => priorKeys.has(key(binding)))) {
      allowed.push(delivery);
    } else await ctx.db.patch("commsDeliveries", delivery._id, { state: "skipped", lastErrorCode: "billing_notice_no_longer_eligible", updatedAt: now });
  }
  return allowed;
}
