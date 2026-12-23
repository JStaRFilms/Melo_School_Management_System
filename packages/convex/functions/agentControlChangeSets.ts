import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { agentChangeDomain, agentChangeStatus } from "../schema/v2AgentControl";
import { requiredText } from "./admissionsOpsSupport";
import { isMembershipProprietor } from "./academic/rbac";
import { restoreAcademicSteps } from "./agentChangeSetAcademics";
import { adminChangeActor, auditChangeSet, changeSetAccess, changeSetSummary, projectChangeSetOperations, visibleChangeSet, type ChangeSet } from "./agentChangeSetAccess";
import { applyAcademicReview, buildChangeReview, financeInput, undoBlockedReason } from "./agentChangeSetReview";

const scope = { schoolId: v.id("schools"), branchId: v.optional(v.id("schools")) };
const target = { ...scope, changeSetId: v.id("agentChangeSets") };
const decision = { ...target, idempotencyKey: v.string(), reason: v.optional(v.string()) };
const reviewClock = { asOf: v.optional(v.number()) };

function reviewTime(row: ChangeSet, asOf?: number) {
  return asOf !== undefined && Number.isSafeInteger(asOf) && asOf > 0 && asOf <= 8.64e15 ? asOf : row.appliedAt ?? row.previewSummary.previewedAt;
}

function boundedPage<T extends { numItems: number }>(page: T) {
  if (!Number.isSafeInteger(page.numItems) || page.numItems < 1 || page.numItems > 50)
    throw new ConvexError("Request between 1 and 50 records per page.");
  return { ...page, maximumRowsRead: 200, maximumBytesRead: 1_000_000 };
}

async function adminTarget(ctx: QueryCtx, args: { schoolId: Id<"schools">; branchId?: Id<"schools">; changeSetId: Id<"agentChangeSets"> }) {
  const actor = await adminChangeActor(ctx, args.schoolId, args.branchId);
  const [row, allowed] = await Promise.all([ctx.db.get(args.changeSetId), changeSetAccess(ctx, actor, true)]);
  if (!row || !visibleChangeSet(row, actor) || !allowed(row.operations)) throw new ConvexError("Change set not found in this school.");
  return { actor, row };
}

const isPending = (row: ChangeSet) => row.status === "pending_approval";
const missingStaff = "A linked staff account is required to apply this change set.";
function needsStaffAccount(row: ChangeSet) {
  return row.operations.some(op => op.kind === "assign_class_form_teacher" || op.kind === "propose_invoice_reduction" ||
    (op.kind === "deactivate_class_subject" && op.scoreHandling === "move_scores"));
}

async function approveReview(ctx: QueryCtx, row: ChangeSet, now: number) {
  const review = await buildChangeReview(ctx, row.schoolId, row.credentialId, row.operations, now);
  const stale = review.summary.previewDigest !== row.previewSummary.previewDigest || review.blockingConflicts.length > 0;
  const staleReasons = stale ? ["Records changed or a conflict appeared. Ask the agent to preview and submit again.",
    ...review.blockingConflicts.map(conflict => conflict.message).filter(message => message !== null)] : [];
  return { review, stale, staleReasons };
}

export const listChangeSets = query({
  args: { ...scope, ...reviewClock, paginationOpts: paginationOptsValidator, status: v.optional(agentChangeStatus), domain: v.optional(agentChangeDomain) },
  handler: async (ctx, args) => {
    const actor = await adminChangeActor(ctx, args.schoolId, args.branchId);
    const allowed = await changeSetAccess(ctx, actor, true);
    const status = args.status;
    const source = status ? ctx.db.query("agentChangeSets").withIndex("by_school_and_status", q => q.eq("schoolId", args.schoolId).eq("status", status))
      : ctx.db.query("agentChangeSets").withIndex("by_school", q => q.eq("schoolId", args.schoolId));
    const page = await source.order("desc").filter(q => args.domain ? q.eq(q.field("domain"), args.domain) : true).paginate(boundedPage(args.paginationOpts));
    const visible = page.page.filter(row => visibleChangeSet(row, actor) && allowed(row.operations));
    const items = await Promise.all(visible.map(async row => {
      const blocked = row.status === "applied" && row.rollbackSnapshot?.steps.length
        ? await undoBlockedReason(ctx, row, reviewTime(row, args.asOf))
        : row.linkedApprovalRequestId
          ? "Finance reviews and reverses reductions through its own approval process."
          : row.status === "applied"
            ? "This change set has no changes to undo."
            : "Only applied change sets can be undone.";
      return { ...changeSetSummary(row, actor), canUndo: blocked === null, undoBlockedReason: blocked };
    }));
    return { ...page, page: items };
  },
});

export const getChangeSetDetail = query({
  args: { ...target, ...reviewClock },
  handler: async (ctx, args) => {
    const { actor, row } = await adminTarget(ctx, args);
    const now = reviewTime(row, args.asOf);
    const freshness = isPending(row) ? await approveReview(ctx, row, now) : { stale: false, staleReasons: [] };
    const reason = await undoBlockedReason(ctx, row, now);
    return { ...changeSetSummary(row, actor), operations: projectChangeSetOperations(row, actor), previewDigest: row.previewSummary.previewDigest,
      previewedAt: row.previewSummary.previewedAt, linkedApprovalRequestId: row.linkedApprovalRequestId ?? null,
      stale: freshness.stale, staleReasons: freshness.staleReasons,
      perOperation: "review" in freshness ? freshness.review.perOperation : [],
      canApprove: isPending(row) && !freshness.stale && (!!actor.userId || !needsStaffAccount(row)), canReject: isPending(row),
      canUndo: reason === null, undoBlockedReason: reason };
  },
});

export const previewApproveChangeSet = query({
  args: { ...target, ...reviewClock },
  handler: async (ctx, args) => {
    const { actor, row } = await adminTarget(ctx, args);
    if (!isPending(row)) return { canApprove: false, stale: false, staleReasons: ["This change set has already been decided."] };
    const { stale, staleReasons } = await approveReview(ctx, row, reviewTime(row, args.asOf));
    return { canApprove: !stale && (!!actor.userId || !needsStaffAccount(row)), stale,
      staleReasons: !actor.userId && needsStaffAccount(row) ? [...staleReasons, missingStaff] : staleReasons };
  },
});

type ApproveResult = { ok: true; replayed: boolean; status: ChangeSet["status"]; linkedApprovalRequestId: Id<"approvalRequests"> | null }
  | { ok: false; code: "stale_preview" | "conflict"; staleReasons: string[] };

export const approveChangeSet = mutation({
  args: decision,
  handler: async (ctx, args): Promise<ApproveResult> => {
    const { actor, row } = await adminTarget(ctx, args);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const reason = args.reason === undefined ? undefined : requiredText(args.reason, "Reason", 240);
    if (row.decision?.kind === "approved" && row.decision.idempotencyKey === idempotencyKey &&
        row.decision.membershipId === actor.membershipId && row.decision.reason === reason)
      return { ok: true as const, replayed: true, status: row.status, linkedApprovalRequestId: row.linkedApprovalRequestId ?? null };
    if (!isPending(row)) throw new ConvexError("This change set has already been decided.");
    const now = Date.now();
    const { review, stale, staleReasons } = await approveReview(ctx, row, now);
    if (stale || (!actor.userId && needsStaffAccount(row))) {
      await auditChangeSet(ctx, actor, row, "approve", false);
      return { ok: false as const, code: stale ? "stale_preview" as const : "conflict" as const,
        staleReasons: stale ? staleReasons : [missingStaff] };
    }
    let linkedApprovalRequestId: Id<"approvalRequests"> | undefined;
    const op = row.operations[0];
    if (op.kind === "propose_invoice_reduction" && review.financeVersion) {
      // The signed-in Admin requests approval; a different Finance reviewer must post it.
      linkedApprovalRequestId = await ctx.runMutation(api.functions.billingApprovals.requestReliefApproval, {
        schoolId: row.schoolId, relief: { kind: "invoice_reduction", input: financeInput(op), reviewedVersion: review.financeVersion },
        reason: op.reason, idempotencyKey: `change-set:${row._id}`,
      });
    }
    const rollbackSnapshot = review.summary.reversible ? await applyAcademicReview(ctx, row, review, actor.userId, now) : undefined;
    await ctx.db.patch(row._id, { decision: { kind: "approved", at: now, reason, idempotencyKey,
      personId: actor.personId, membershipId: actor.membershipId }, status: "applied", appliedAt: now, rollbackSnapshot, linkedApprovalRequestId });
    await auditChangeSet(ctx, actor, row, "approve", true);
    return { ok: true as const, replayed: false, status: "applied" as const, linkedApprovalRequestId: linkedApprovalRequestId ?? null };
  },
});

export const previewRejectChangeSet = query({
  args: target,
  handler: async (ctx, args) => ({ canReject: isPending((await adminTarget(ctx, args)).row) }),
});

export const rejectChangeSet = mutation({
  args: decision,
  handler: async (ctx, args) => {
    const { actor, row } = await adminTarget(ctx, args);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const reason = args.reason === undefined ? undefined : requiredText(args.reason, "Reason", 240);
    if (row.decision?.kind === "rejected" && row.decision.idempotencyKey === idempotencyKey &&
        row.decision.membershipId === actor.membershipId && row.decision.reason === reason) return { replayed: true };
    if (!isPending(row)) throw new ConvexError("This change set has already been decided.");
    await ctx.db.patch(row._id, { status: "rejected", decision: { kind: "rejected", at: Date.now(), reason, idempotencyKey,
      personId: actor.personId, membershipId: actor.membershipId } });
    await auditChangeSet(ctx, actor, row, "reject", true);
    return { replayed: false };
  },
});

export const previewUndoChangeSet = query({
  args: { ...target, ...reviewClock },
  handler: async (ctx, args) => {
    const { row } = await adminTarget(ctx, args);
    const reason = await undoBlockedReason(ctx, row, reviewTime(row, args.asOf));
    return { canUndo: reason === null, undoBlockedReason: reason };
  },
});

export const undoChangeSet = mutation({
  args: decision,
  handler: async (ctx, args) => {
    const { actor, row } = await adminTarget(ctx, args);
    const idempotencyKey = requiredText(args.idempotencyKey, "Request key", 128);
    const reason = args.reason === undefined ? undefined : requiredText(args.reason, "Reason", 240);
    if (row.undo?.idempotencyKey === idempotencyKey && row.undo.membershipId === actor.membershipId && row.undo.reason === reason)
      return { ok: true as const, replayed: true };
    const now = Date.now();
    const blocked = await undoBlockedReason(ctx, row, now);
    if (blocked || !row.rollbackSnapshot) {
      await auditChangeSet(ctx, actor, row, "undo", false);
      return { ok: false as const, undoBlockedReason: blocked ?? "There are no changes to undo." };
    }
    await restoreAcademicSteps(ctx, row.rollbackSnapshot.steps);
    await ctx.db.patch(row._id, { status: "undone", undo: { at: now, reason, idempotencyKey,
      personId: actor.personId, membershipId: actor.membershipId } });
    await auditChangeSet(ctx, actor, row, "undo", true);
    return { ok: true as const, replayed: false };
  },
});

export const listAgentAuditEvents = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const actor = await adminChangeActor(ctx, args.schoolId, args.branchId);
    const membership = await ctx.db.get(actor.membershipId);
    if (!actor.effectiveCapabilities.includes("audit.branch.view") || !membership ||
        (!membership.auditModules?.includes("operations") && !await isMembershipProprietor(ctx, membership)))
      throw new ConvexError("You don't have access to Agent Control activity for this school.");
    const page = await ctx.db.query("auditEvents").withIndex("by_school_and_timestamp", q => q.eq("schoolId", args.schoolId))
      .filter(q => q.and(q.gte(q.field("action"), "agent_mcp."), q.lt(q.field("action"), "agent_mcp/")))
      .order("desc").paginate(boundedPage(args.paginationOpts));
    return { ...page, page: page.page.map(({ _id, timestamp, action, safeSummary, outcome }) => ({ _id, timestamp, action, safeSummary, outcome })) };
  },
});
