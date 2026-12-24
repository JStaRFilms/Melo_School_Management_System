import { ConvexError, v, type Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { historicalRecoveryOutcome } from "../../schema/v2HistoricalReportRecovery";
import { sectionAuthoritySummary } from "./academicLeadershipAccess";
import { recordAuditEventHelper } from "./audit";
import { getAuthenticatedSchoolMembership } from "./auth";
import { recoveryDigest, type Period } from "./historicalRecoveryEvidence";
import { requireCapability } from "./rbac";

export const reviewArgs = { reviewedDigest: v.string(), idempotencyKey: v.string() };
export const provenanceArgs = { provenanceNote: v.string() };
export const inactiveRecoveryArgs = { allowInactivePeriodRecovery: v.boolean(), reason: v.string() };

type Outcome = Infer<typeof historicalRecoveryOutcome>;
type Actor = { userId: Id<"users">; role: string; personId?: Id<"persons">; membershipId?: Id<"branchMemberships">; sectionId?: Id<"classSections"> };

export async function requireRecoveryAdmin(ctx: QueryCtx, schoolId: Id<"schools">,
  capability: "academic.grading_bands.manage" | "academic.report_cards.publish_final") {
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId, capability });
  const auth = await requireCapability(ctx, schoolId, capability);
  if (!viewer.isSchoolAdmin) throw new ConvexError("A school administrator must confirm historical evidence.");
  return { ...auth, ...viewer };
}

export function recoveryNote(value: string) {
  const note = value.trim();
  if (!note || note.length > 1000) throw new ConvexError("Enter a source reference or reason of 1 to 1,000 characters.");
  return note;
}

export function requireReviewedDigest(reviewedDigest: string | null, supplied: string) {
  if (reviewedDigest !== supplied) throw new ConvexError("The historical records changed since review. Open the preview and review them again.");
}

const auditSummaries = {
  policy: "Saved reviewed historical grading rules for a closed term",
  enrollment: "Confirmed historical class, term and subject evidence for one student",
  certification: "Certified a report through reviewed historical recovery",
  release: "Released a reviewed historical class register to linked families",
};

// Authorization runs before this helper on every request, including replay. The callback and
// receipt are one transaction; its result can be replayed, but the operation cannot run twice.
export async function runHistoricalRecovery<K extends Outcome["kind"]>(ctx: MutationCtx,
  args: Period & { reviewedDigest: string; idempotencyKey: string }, actor: Actor, kind: K,
  note: string, commit: () => Promise<{ outcome: Extract<Outcome, { kind: K }>; targetType: string; targetId: string }>) {
  if (!/^[\w.:-]{1,128}$/.test(args.idempotencyKey) || !/^[a-f0-9]{64}$/.test(args.reviewedDigest)) {
    throw new ConvexError("Provide a valid request key and the digest from the review.");
  }
  const requestDigest = await recoveryDigest([kind, actor.userId, args]);
  const receipt = await ctx.db.query("historicalReportRecoveryReceipts").withIndex("by_school_and_idempotency_key",
    q => q.eq("schoolId", args.schoolId).eq("idempotencyKey", args.idempotencyKey)).unique();
  const matchesKind = (outcome: Outcome): outcome is Extract<Outcome, { kind: K }> => outcome.kind === kind;
  if (receipt) {
    if (receipt.requestDigest !== requestDigest || !matchesKind(receipt.outcome)) {
      throw new ConvexError("This request key has already been used for a different recovery request.");
    }
    return { ...receipt.outcome, replayed: true };
  }
  const { outcome, targetType, targetId } = await commit();
  const { docId: auditEventId } = await recordAuditEventHelper(ctx, {
    schoolId: args.schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
    actorEmailSnapshot: actor.role, module: "academic", action: `historical_report_recovery.${kind}`, targetType, targetId,
    outcome: "success", safeSummary: auditSummaries[kind], afterSummary: sectionAuthoritySummary(actor.sectionId),
    alertTier: "tier1_critical",
  });
  await ctx.db.insert("historicalReportRecoveryReceipts", {
    schoolId: args.schoolId, sessionId: args.sessionId, termId: args.termId,
    idempotencyKey: args.idempotencyKey, requestDigest, sourceNote: note, actorUserId: actor.userId, auditEventId, outcome,
  });
  return { ...outcome, replayed: false };
}
