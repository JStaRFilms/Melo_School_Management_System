import { ConvexError, v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { guardianBillingCategory } from "../schema/v2BillingEmail";
import { recordAuditEventHelper } from "./academic/audit";
import { normalizeDeliverableEmail } from "./academic/emailSender";
import { getPortalStudentAccess, resolvePortalMemberships } from "./academic/portalIdentity";
import { guardianBillingEmailEnabled, isBillingNoticeDeliveryEnabled } from "./billingNoticeEligibility";

const kinds = ["new_bill", "fee_reminder", "school_contributions"] as const;

async function guardianScope(ctx: QueryCtx) {
  const { canonicalPersonId, memberships } = await resolvePortalMemberships(ctx);
  const person = canonicalPersonId ? await ctx.db.get("persons", canonicalPersonId) : null;
  const candidates = memberships.filter(row => row.role === "parent" && row.membershipId !== null);
  const checked = person ? await Promise.all(candidates.map(async row => {
    const links = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
      q.eq("personId", person._id).eq("schoolId", row.user.schoolId)).take(2);
    return links.length === 1 && links[0]._id === row.membershipId ? row : null;
  })) : [];
  return { person, memberships: checked.flatMap(row => row ? [row] : []) };
}

async function readChoices(ctx: QueryCtx, schoolId: Id<"schools">) {
  const { person, memberships } = await guardianScope(ctx);
  const matches = memberships.filter(row => row.user.schoolId === schoolId);
  if (!person || matches.length !== 1) return null;
  const { user, membershipId } = matches[0];
  const address = normalizeDeliverableEmail(user.email);
  const confirmedAddress = address && address === normalizeDeliverableEmail(person.email) ? address : undefined;
  const rows = await ctx.db.query("guardianBillingEmailChoices").withIndex("by_school_and_guardian", q =>
    q.eq("schoolId", schoolId).eq("guardianId", user._id)).take(2);
  if (rows.length > 1) return null;
  return { row: rows[0], guardianId: user._id, personId: person._id, membershipId, address: confirmedAddress };
}

type ChoiceScope = NonNullable<Awaited<ReturnType<typeof readChoices>>>;

async function reviewedChoice(scope: ChoiceScope, schoolId: Id<"schools">, category: Infer<typeof guardianBillingCategory>) {
  const choice = scope.row?.choices[category];
  const enabled = guardianBillingEmailEnabled(category, choice, scope.address);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    schoolId, scope.guardianId, scope.personId, scope.membershipId, scope.address, category, choice?.revision ?? 0,
  ])));
  return { category, enabled, reviewedVersion: Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("") };
}

export const listOwnBillingEmailSchools = query({
  args: { studentId: v.optional(v.string()) },
  handler: async (ctx, { studentId }) => {
    const { person, memberships } = await guardianScope(ctx);
    if (!person) return [];
    const students = await getPortalStudentAccess(ctx, { canonicalPersonId: person._id, memberships });
    return (await Promise.all(memberships.map(async ({ user, isDefaultBranch }) => {
      if (memberships.filter(row => row.user.schoolId === user.schoolId).length !== 1) return null;
      const school = await ctx.db.get("schools", user.schoolId);
      if (school?.status !== "active") return null;
      const linked = students.filter(row => row.student.schoolId === school._id && row.portalMembership.user._id === user._id);
      const billingStudent = linked.find(row => row.student._id === studentId) ?? linked[0];
      return { schoolId: school._id, name: school.name, isDefaultBranch, billingStudentId: billingStudent?.student._id ?? null };
    }))).flatMap(row => row ? [row] : []);
  },
});

export const getOwnBillingEmailChoices = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, { schoolId }) => {
    const scope = await readChoices(ctx, schoolId);
    return scope ? { canSave: Boolean(scope.address), deliveryEnabled: await isBillingNoticeDeliveryEnabled(ctx, schoolId),
      choices: await Promise.all(kinds.map(kind => reviewedChoice(scope, schoolId, kind))) } : null;
  },
});

export const setOwnBillingEmailChoice = mutation({
  args: { schoolId: v.id("schools"), category: guardianBillingCategory, enabled: v.boolean(), reviewedVersion: v.string(), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { schoolId, category, enabled, reviewedVersion, idempotencyKey } = args;
    const scope = await readChoices(ctx, schoolId);
    if (!scope) throw new ConvexError("Guardian email settings are unavailable for this school.");
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(idempotencyKey) || !/^[\da-f]{64}$/.test(reviewedVersion)) {
      throw new ConvexError("Review this email preference again.");
    }
    const prior = await ctx.db.query("guardianBillingEmailChoiceReceipts").withIndex("by_guardian_and_key", q =>
      q.eq("guardianId", scope.guardianId).eq("idempotencyKey", idempotencyKey)).take(2);
    if (prior.length) {
      const [saved] = prior;
      if (prior.length !== 1 || saved.schoolId !== schoolId || saved.personId !== scope.personId || saved.category !== category ||
        saved.enabled !== enabled || saved.reviewedVersion !== reviewedVersion) throw new ConvexError("This save request was used for a different choice.");
      return { revision: saved.revision };
    }
    if (!scope.address) throw new ConvexError("Your email address could not be confirmed. No preference was changed.");
    const review = await reviewedChoice(scope, schoolId, category);
    if (review.reviewedVersion !== reviewedVersion) throw new ConvexError("Your email preference or address changed. Review it again before saving.");
    const revision = (scope.row?.choices[category]?.revision ?? 0) + 1;
    const choices = { ...scope.row?.choices, [category]: { enabled, address: scope.address, revision } };
    const update = { choices, updatedAt: Date.now(), updatedByUserId: scope.guardianId };
    if (scope.row) await ctx.db.patch("guardianBillingEmailChoices", scope.row._id, update);
    else await ctx.db.insert("guardianBillingEmailChoices", { schoolId, guardianId: scope.guardianId, ...update });
    const { guardianId, personId, membershipId } = scope;
    await ctx.db.insert("guardianBillingEmailChoiceReceipts", { schoolId, guardianId, personId, idempotencyKey, category, enabled, reviewedVersion, revision });
    await recordAuditEventHelper(ctx, { schoolId, actorKind: "user", actorPersonId: personId,
      actorMembershipId: membershipId ?? undefined, actorEmailSnapshot: "Guardian", module: "comms",
      action: "updated_own_billing_email_choice", targetType: "guardianBillingEmailChoices", targetId: guardianId,
      outcome: "success", safeSummary: "Guardian saved a billing email preference.", correlationId: idempotencyKey });
    return { revision };
  },
});
