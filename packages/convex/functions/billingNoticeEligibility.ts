import { ConvexError, type Infer } from "convex/values";
import { resolveSchoolModuleFeatures } from "@school/shared/product-modules";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { billingNoticeKinds, type billingEmailBinding, type billingNoticeKind } from "../schema/v2BillingEmail";
import { resolveParentAudience } from "./academic/commsAudience";
import { normalizeDeliverableEmail } from "./academic/emailSender";
import { nairaToMinor } from "./billingShared";
import { invoiceVersion } from "./billingLedger";
import { matchesBillingNoticeMessage } from "./academic/commsTemplates";
import { getPortalRole } from "./academic/portalIdentity";
import { readEventContribution } from "./eventContributions";

export type BillingNoticeKind = Infer<typeof billingNoticeKind>;
type Binding = Infer<typeof billingEmailBinding>;
export const maxNoticeInvoices = 100;
export const maxNoticeRecipients = 150;

export const isContributionNotice = (kind: string) => kind === "required_contribution" || kind === "optional_contribution";
export const isBillingNotice = (kind: string): kind is BillingNoticeKind => billingNoticeKinds.some(candidate => candidate === kind);
// Event contribution notices remain preview-only until their separate send flow is approved.
export const billingNoticeTemplateReleased = (kind: string) => isBillingNotice(kind) && !isContributionNotice(kind);
export const billingNoticeUnavailable = "Billing emails are turned off or paused. Check Billing Settings before sending.";

export function readBillingEmailSettings(ctx: QueryCtx, schoolId: Id<"schools">) {
  return ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
}

export function billingEmailsPaused() {
  return process.env.MELO_BILLING_EMAILS_DISABLED === "true";
}

export async function billingNoticeDeliveryState(ctx: QueryCtx, schoolId: Id<"schools">) {
  const settings = await readBillingEmailSettings(ctx, schoolId);
  const billingEmailsEnabled = settings?.billingEmailsEnabled === true;
  const paused = billingEmailsPaused();
  return { billingEmailsEnabled, paused, deliveryEnabled: billingEmailsEnabled && !paused,
    revision: settings?.billingEmailsRevision ?? 0 };
}

export async function isBillingNoticeDeliveryEnabled(ctx: QueryCtx, schoolId: Id<"schools">) {
  return (await billingNoticeDeliveryState(ctx, schoolId)).deliveryEnabled;
}

export function noticeInvoiceVersion(invoice: Doc<"studentInvoices">) {
  return JSON.stringify([invoiceVersion(invoice), invoice.studentId, invoice.feePlanApplicationId, invoice.issuedAt, invoice.revokedAt, invoice.dueDate]);
}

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
  const category = kind === "bill_cancelled" ? "new_bill"
    : kind === "new_bill" || kind === "fee_reminder" ? kind : "school_contributions";
  if (!user || user.schoolId !== schoolId || user.isArchived || user.role === "student" || !user.personId || !user.authTokenIdentifier ||
    normalizeDeliverableEmail(user.email) !== email || preferences.length > 1) return null;
  const choice = preferences[0]?.choices[category];
  const personId = user.personId;
  const [person, memberships, identities] = await Promise.all([
    ctx.db.get("persons", personId),
    ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", schoolId)).take(2),
    ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", user.authTokenIdentifier)).take(2),
  ]);
  if (person?.status !== "active" || person.identityReconciliationState === "reconciliation_required" ||
    identities.length !== 1 || identities[0]._id !== personId || normalizeDeliverableEmail(person.email) !== email ||
    memberships.length !== 1 || memberships[0].status !== "active" || memberships[0].legacyUserId !== id) return null;
  try { if (await getPortalRole(ctx, user) !== "parent") return null; }
  catch (error) { if (error instanceof ConvexError) return null; throw error; }
  return { personId, preferenceRevision: choice?.revision ?? 0,
    enabled: guardianBillingEmailEnabled(category, choice, email), optedOut: choice?.enabled === false };
}

export function guardianBillingEmailEnabled(
  category: keyof Doc<"guardianBillingEmailChoices">["choices"],
  choice: { enabled: boolean; address: string } | undefined,
  confirmedAddress: string | undefined,
) {
  if (!confirmedAddress) return false;
  if (!choice) return category !== "school_contributions";
  // Choices to turn emails off survive address changes; re-enabling requires a confirmed address.
  return choice.enabled && choice.address === confirmedAddress;
}

export function noticeAudience(ctx: QueryCtx, schoolId: Id<"schools">, kind: BillingNoticeKind, invoices: Doc<"studentInvoices">[]) {
  return scopedNoticeAudience(ctx, schoolId, kind, invoices.map(invoice => ({ studentId: invoice.studentId, invoiceId: invoice._id })));
}

export async function scopedNoticeAudience(ctx: QueryCtx, schoolId: Id<"schools">, kind: BillingNoticeKind,
  targets: { studentId: Id<"students">; invoiceId?: Id<"studentInvoices"> }[]) {
  const byStudent = new Map<Id<"students">, typeof targets>();
  for (const target of targets) byStudent.set(target.studentId, [...byStudent.get(target.studentId) ?? [], target]);
  const audience = await resolveParentAudience(ctx, schoolId, { kind: "students", studentIds: [...byStudent.keys()] }, { billingGuardians: true });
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
      if (!consent?.enabled || !familyId) return [];
      return (byStudent.get(studentId) ?? []).map((target): Binding => ({ personId: consent.personId, preferenceRevision: consent.preferenceRevision,
        ...(target.invoiceId ? { invoiceId: target.invoiceId } : { studentId }), guardianId: userId, familyId }));
    });
    const optedOut = users.filter(id => byUser.get(id)?.optedOut);
    return { email, users, optedOut, bindings: consents.every(consent => consent?.enabled) ? bindings : [], recipient: links[0] };
  }));
}

export async function eligibleBillingDeliveries(ctx: QueryCtx,
  campaign: Doc<"commsCampaigns">, kind: BillingNoticeKind, deliveries: Doc<"commsDeliveries">[], now?: number) {
  if (!deliveries.length) return [];
  const snapshot = campaign.billingNoticeSnapshot;
  if (!snapshot || snapshot.invoices.length > maxNoticeInvoices) return [];
  const [school, delivery] = await Promise.all([
    ctx.db.get("schools", campaign.schoolId), billingNoticeDeliveryState(ctx, campaign.schoolId),
  ]);
  const features = resolveSchoolModuleFeatures(school?.features);
  if (school?.status !== "active" || !features.billing || !features.collectionsV2 || !features.familyPortal ||
    !delivery.deliveryEnabled || snapshot.settingsRevision !== delivery.revision ||
    !matchesBillingNoticeMessage(campaign, school, kind)) return [];
  const unchanged = new Set<Id<"studentInvoices"> | Id<"students">>();
  let targets: { studentId: Id<"students">; invoiceId?: Id<"studentInvoices"> }[];
  if (isContributionNotice(kind)) {
    if (!snapshot.contributionId || now === undefined) return [];
    const source = await readEventContribution(ctx, snapshot.contributionId, school._id, now);
    if (!source || source.kind !== kind) return [];
    if (source.kind === "required_contribution") {
      if (snapshot.invoices.length !== 1 || snapshot.invoices[0].invoiceId !== source.invoice._id ||
          snapshot.invoices[0].version !== noticeInvoiceVersion(source.invoice)) return [];
      targets = [{ studentId: source.invoice.studentId, invoiceId: source.invoice._id }];
      unchanged.add(source.invoice._id);
    } else {
      if (snapshot.invoices.length) return [];
      targets = source.studentIds.map(studentId => ({ studentId }));
      for (const studentId of source.studentIds) unchanged.add(studentId);
    }
  } else {
    if (!snapshot.invoices.length || snapshot.contributionId || !snapshot.termId || !snapshot.classId) return [];
    const [term, klass] = await Promise.all([ctx.db.get("academicTerms", snapshot.termId), ctx.db.get("classes", snapshot.classId)]);
    if (term?.schoolId !== school._id || term.sessionId !== snapshot.sessionId || klass?.schoolId !== school._id) return [];
    const records = await Promise.all(snapshot.invoices.map(({ invoiceId }) => ctx.db.get("studentInvoices", invoiceId)));
    targets = records.flatMap((invoice, i) => {
      if (!invoice || invoice.schoolId !== school._id || invoice.termId !== term._id ||
        invoice.sessionId !== snapshot.sessionId || invoice.classId !== klass._id) return [];
      if (noticeInvoiceState(invoice) === (kind === "bill_cancelled" ? "cancelled" : "eligible") &&
          noticeInvoiceVersion(invoice) === snapshot.invoices[i].version) unchanged.add(invoice._id);
      // Include all still-linked guardians in the reviewed scope when looking for mailbox conflicts.
      return [{ studentId: invoice.studentId, invoiceId: invoice._id }];
    });
  }
  let audience: Awaited<ReturnType<typeof scopedNoticeAudience>>;
  try { audience = await scopedNoticeAudience(ctx, campaign.schoolId, kind, targets); }
  catch (error) { if (error instanceof ConvexError) return []; throw error; }
  const current = new Map(audience.map(row => [row.email, row]));
  const key = (binding: Binding) => JSON.stringify([binding.guardianId, binding.personId, binding.preferenceRevision,
    binding.invoiceId, binding.studentId, binding.familyId]);
  const allowed: Doc<"commsDeliveries">[] = [];
  for (const delivery of deliveries) {
    const reviewed = delivery.billingEmailBindings ?? [];
    const row = current.get(delivery.recipientEmail);
    const priorKeys = new Set(reviewed.map(key));
    const priorGuardians = new Set(reviewed.map(binding => binding.guardianId));
    // Never let an opt-out on a shared mailbox be bypassed by choosing another guardian.
    const allChoicesCurrent = (await Promise.all([...priorGuardians].map(async id => {
      const currentChoice = await guardianConsent(ctx, kind, campaign.schoolId, id, delivery.recipientEmail);
      return currentChoice?.enabled && reviewed.some(binding => binding.guardianId === id && binding.personId === currentChoice.personId &&
        binding.preferenceRevision === currentChoice.preferenceRevision);
    }))).every(Boolean);
    if (delivery.schoolId === campaign.schoolId && allChoicesCurrent && row?.users.every(id => priorGuardians.has(id)) &&
      row.bindings.some(binding => {
        const target = binding.invoiceId ?? binding.studentId;
        return target && unchanged.has(target) && priorKeys.has(key(binding));
      })) {
      allowed.push(delivery);
    }
  }
  return allowed;
}

export async function suppressIneligibleBillingDeliveries(ctx: MutationCtx,
  campaign: Doc<"commsCampaigns">, kind: BillingNoticeKind, deliveries: Doc<"commsDeliveries">[], now: number) {
  const allowed = await eligibleBillingDeliveries(ctx, campaign, kind, deliveries, now);
  const ids = new Set(allowed.map(row => row._id));
  for (const delivery of deliveries) {
    if (!ids.has(delivery._id)) await ctx.db.patch("commsDeliveries", delivery._id,
      { state: "skipped", lastErrorCode: "billing_notice_no_longer_eligible", updatedAt: now });
  }
  return allowed;
}
