import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { feeClearanceMilestone } from "../schema/v2Gate";
import { recordAuditEventHelper } from "./academic/audit";
import { financeActor } from "./billingFinanceAccess";
import { clearanceDateTimestamp, clearanceMilestones, evaluateClearance, latestClearancePolicy } from "./feeClearanceEvaluation";
import { getGateStudent } from "./gateAccess";

const scope = { schoolId: v.id("schools"), termId: v.id("academicTerms") };
const policyFields = { enabled: v.boolean(), milestones: v.array(feeClearanceMilestone) };
const draft = v.object({ ...scope, ...policyFields, expectedVersion: v.number() });
const policySummary = v.object({ ...policyFields, version: v.number() });
const counts = v.object({ cleared: v.number(), hold: v.number(), exempt: v.number() });
const viewCapability = "finance.reports.view";
const editCapability = "finance.fee_plans.manage";

async function clearanceTerm(ctx: QueryCtx, schoolId: Id<"schools">, termId: Id<"academicTerms">) {
  const term = await ctx.db.get(termId);
  if (!term || term.schoolId !== schoolId || term.isArchived) throw new ConvexError("Term not found.");
  const session = await ctx.db.get(term.sessionId);
  if (!session || session.schoolId !== schoolId || session.isArchived) throw new ConvexError("Term not found.");
  return term;
}

function reviewDraft(args: Infer<typeof draft>) {
  if (args.milestones.length > 12 || (args.enabled && !args.milestones.length)) {
    throw new ConvexError("Use up to 12 milestones. An active policy needs at least one.");
  }
  const milestones = args.milestones.map(({ effectiveOn, minimumPercent }) => {
    const timestamp = clearanceDateTimestamp(effectiveOn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn) || !Number.isFinite(timestamp) ||
        new Date(timestamp + 3_600_000).toISOString().slice(0, 10) !== effectiveOn ||
        !Number.isInteger(minimumPercent) || minimumPercent < 0 || minimumPercent > 100) {
      throw new ConvexError("Use valid dates and whole percentages from 0 to 100.");
    }
    return { effectiveOn, minimumPercent };
  }).sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn));
  if (new Set(milestones.map(row => row.effectiveOn)).size !== milestones.length) {
    throw new ConvexError("Use a different date for each milestone.");
  }
  const confirmation = JSON.stringify([args.schoolId, args.termId, args.expectedVersion, args.enabled,
    milestones.map(row => [row.effectiveOn, row.minimumPercent])]);
  return { milestones, confirmation };
}

async function requireCurrentVersion(ctx: QueryCtx, args: Infer<typeof draft>) {
  const current = await latestClearancePolicy(ctx, args.schoolId, args.termId);
  if ((current?.version ?? 0) !== args.expectedVersion) {
    throw new ConvexError("The policy has changed. Reload it before reviewing your changes.");
  }
}

async function requireEditor(ctx: QueryCtx, schoolId: Id<"schools">) {
  const actor = await financeActor(ctx, schoolId, editCapability);
  if (!actor.effectiveCapabilities.includes(viewCapability)) throw new ConvexError("School finance access required.");
  return actor;
}

export const getFeeClearancePolicy = query({
  args: scope,
  returns: policySummary,
  handler: async (ctx, { schoolId, termId }) => {
    await financeActor(ctx, schoolId, viewCapability);
    await clearanceTerm(ctx, schoolId, termId);
    const policy = await latestClearancePolicy(ctx, schoolId, termId);
    return { version: policy?.version ?? 0, enabled: policy?.enabled ?? false, milestones: policy?.milestones ?? [] };
  },
});

export const previewSaveFeeClearancePolicy = query({
  args: draft.fields,
  returns: policySummary.extend({ confirmation: v.string() }),
  handler: async (ctx, args) => {
    await requireEditor(ctx, args.schoolId);
    await clearanceTerm(ctx, args.schoolId, args.termId);
    await requireCurrentVersion(ctx, args);
    return { version: args.expectedVersion + 1, enabled: args.enabled, ...reviewDraft(args) };
  },
});

export const saveFeeClearancePolicy = mutation({
  args: draft.extend({ confirmation: v.string(), idempotencyKey: v.string() }).fields,
  returns: v.object({ version: v.number() }),
  handler: async (ctx, args) => {
    const { schoolId, termId, enabled, idempotencyKey } = args;
    const actor = await requireEditor(ctx, schoolId);
    if (!idempotencyKey.trim() || idempotencyKey.length > 128) throw new ConvexError("Use a valid request reference.");
    const { milestones, confirmation } = reviewDraft(args);
    if (args.confirmation !== confirmation) throw new ConvexError("Review this schedule before saving.");
    const existing = await ctx.db.query("feeClearancePolicies").withIndex("by_school_and_idempotency_key", q =>
      q.eq("schoolId", schoolId).eq("idempotencyKey", idempotencyKey)).unique();
    if (existing) {
      const previous = reviewDraft({ ...existing, expectedVersion: existing.version - 1 });
      if (previous.confirmation !== confirmation) {
        throw new ConvexError("This request reference was already used for a different schedule.");
      }
      return { version: existing.version };
    }
    await clearanceTerm(ctx, schoolId, termId);
    await requireCurrentVersion(ctx, args);
    const version = args.expectedVersion + 1;
    const policyId = await ctx.db.insert("feeClearancePolicies", {
      schoolId, termId, enabled, milestones, version, idempotencyKey, updatedBy: actor.userId, updatedAt: Date.now(),
    });
    await recordAuditEventHelper(ctx, {
      schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
      actorEmailSnapshot: (await ctx.auth.getUserIdentity())?.email ?? "", module: "finance", outcome: "success",
      action: "fee_clearance.policy_saved", targetType: "feeClearancePolicy", targetId: policyId, correlationId: policyId,
      safeSummary: `Saved fee clearance policy version ${version}.`,
    });
    return { version };
  },
});

export const getTermClearanceOverview = query({
  args: { ...scope, asOf: v.number() },
  returns: v.object({
    current: v.union(feeClearanceMilestone, v.null()), next: v.union(feeClearanceMilestone, v.null()),
    nextAt: v.union(v.number(), v.null()), counts: v.union(counts, v.null()),
  }),
  handler: async (ctx, { schoolId, termId, asOf }) => {
    await financeActor(ctx, schoolId, viewCapability);
    if (!Number.isFinite(asOf)) throw new ConvexError("Choose a valid date.");
    const term = await clearanceTerm(ctx, schoolId, termId);
    const policy = await latestClearancePolicy(ctx, schoolId, termId);
    const { current, next } = clearanceMilestones(policy, asOf);
    const indicators = { current, next, nextAt: next ? clearanceDateTimestamp(next.effectiveOn) : null };
    const [students, invoices] = await Promise.all([
      ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(501),
      ctx.db.query("studentInvoices").withIndex("by_school_and_session_term", q =>
        q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", termId)).take(751),
    ]);
    // Never present a partial total as a school-wide count.
    if (students.length > 500 || invoices.length > 750) return { ...indicators, counts: null };
    const byStudent = new Map<Id<"students">, Doc<"studentInvoices">[]>();
    for (const invoice of invoices) {
      const rows = byStudent.get(invoice.studentId) ?? [];
      rows.push(invoice);
      byStudent.set(invoice.studentId, rows);
    }
    const totals = { cleared: 0, hold: 0, exempt: 0 };
    const enrolled = await Promise.all(students.map(student => getGateStudent(ctx, schoolId, student)));
    for (const row of enrolled) {
      if (row) totals[evaluateClearance(byStudent.get(row.student._id) ?? [], current?.minimumPercent ?? 0)]++;
    }
    return { ...indicators, counts: totals };
  },
});
