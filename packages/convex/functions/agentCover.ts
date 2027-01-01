import { paginationOptsValidator } from "convex/server";
import { formatClassDisplayName, normalizeHumanName } from "@school/shared/name-format";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, mutation, query } from "../_generated/server";
import { agentCoverDecision, agentCoverState } from "../schema/v2AgentCover";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

const requireCoverAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["mondayOps"], ...capabilities);
import { activeCredentialActor, auditCoverAgent, coverAgentEnabled, coverCapability, limitCoverCall } from "./agentCoverCredentials";
import { applyCover, coverImpact } from "./classTimetable";
import { recordAuditEventHelper } from "./academic/audit";

const input = { slotId: v.string(), coverTeacherId: v.string(), expectedSlotVersion: v.number() };
const callInput = v.union(
  v.object({ kind: v.literal("invalid") }),
  v.object({ kind: v.literal("preview"), ...input }),
  v.object({ kind: v.literal("propose"), ...input, idempotencyKey: v.string() }),
);
export type CoverCall = Infer<typeof callInput>;
const review = { ...scope, proposalId: v.id("agentCoverProposals"), decision: agentCoverDecision, reason: v.string() };

export const handleCoverCall = internalMutation({
  args: { secretDigest: v.string(), call: callInput },
  handler: async (ctx, { secretDigest, call }) => {
    if (!coverAgentEnabled()) return { status: "disabled" as const };
    const credential = await ctx.db.query("agentCoverCredentials").withIndex("by_secret_digest", (q) => q.eq("secretDigest", secretDigest)).unique();
    const actor = credential && await activeCredentialActor(ctx, credential, Date.now());
    if (!credential || !actor) return { status: "unauthorized" as const };
    if (!await limitCoverCall(ctx, actor)) return { status: "limited" as const };
    const auditCall = (outcome: "success" | "denied", safeSummary: string, proposalId?: Id<"agentCoverProposals">) => auditCoverAgent(ctx, actor, {
      action: `agent_cover.external.${call.kind}`, targetType: proposalId ? "agentCoverProposals" : "agentCoverCredentials",
      targetId: proposalId ?? credential._id, outcome, safeSummary,
    });
    const slotId = call.kind !== "invalid" ? ctx.db.normalizeId("classTimetableSlots", call.slotId) : null;
    const coverTeacherId = call.kind !== "invalid" ? ctx.db.normalizeId("users", call.coverTeacherId) : null;
    if (call.kind === "invalid" || !slotId || !coverTeacherId || !Number.isSafeInteger(call.expectedSlotVersion) || call.expectedSlotVersion < 1 ||
        (call.kind === "propose" && (!call.idempotencyKey.trim() || call.idempotencyKey.length > 128))) {
      await auditCall("denied", "Rejected invalid cover request arguments.");
      return { status: "invalid" as const };
    }
    const idempotencyKey = call.kind === "propose" ? call.idempotencyKey.trim() : null;
    if (idempotencyKey) {
      const prior = await ctx.db.query("agentCoverProposals").withIndex("by_school_and_idempotency_key", (q) =>
        q.eq("schoolId", actor.schoolId).eq("idempotencyKey", idempotencyKey)).unique();
      if (prior) {
        if (prior.credentialId !== credential._id || prior.slotId !== slotId || prior.coverTeacherId !== coverTeacherId ||
            prior.expectedSlotVersion !== call.expectedSlotVersion) {
          await auditCall("denied", "Rejected a reused cover request key.");
          return { status: "conflict" as const };
        }
        await auditCall("success", "Returned a previously filed cover proposal.", prior._id);
        return { status: "proposal" as const, proposalId: prior._id, proposalStatus: prior.status, replayed: true };
      }
    }
    let impact: Awaited<ReturnType<typeof coverImpact>>;
    try {
      impact = await coverImpact(ctx, { schoolId: actor.schoolId, slotId, coverTeacherId, expectedVersion: call.expectedSlotVersion });
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      await auditCall("denied", "Rejected unavailable or stale cover targets.");
      return { status: "conflict" as const };
    }
    if (!idempotencyKey) {
      await auditCall("success", "Checked a cover proposal without changing the timetable.");
      return { status: "preview" as const, slotId, expectedSlotVersion: call.expectedSlotVersion, coverTeacherId, conflictSlotIds: impact.conflicts };
    }
    if (impact.conflicts.length) {
      await auditCall("denied", "Rejected a cover proposal with timetable conflicts.");
      return { status: "conflict" as const, conflictSlotIds: impact.conflicts };
    }
    const proposalId = await ctx.db.insert("agentCoverProposals", { schoolId: actor.schoolId, credentialId: credential._id,
      slotId, coverTeacherId, expectedSlotVersion: call.expectedSlotVersion, idempotencyKey, status: "pending" });
    await auditCall("success", "Filed a Class Cover proposal for human review.", proposalId);
    return { status: "proposal" as const, proposalId, proposalStatus: "pending" as const, replayed: false };
  },
});

async function getProposal(ctx: ReadCtx, schoolId: Id<"schools">, proposalId: Id<"agentCoverProposals">) {
  const row = await ctx.db.get(proposalId);
  if (!row || row.schoolId !== schoolId) throw new ConvexError("Cover proposal not found in this school.");
  return row;
}

function coverArgs(row: Doc<"agentCoverProposals">) {
  return { schoolId: row.schoolId, slotId: row.slotId, expectedVersion: row.expectedSlotVersion, coverTeacherId: row.coverTeacherId };
}

async function getProposalCredential(ctx: ReadCtx, row: Doc<"agentCoverProposals">, now?: number) {
  const credential = await ctx.db.get(row.credentialId);
  if (!coverAgentEnabled() || !credential || credential.schoolId !== row.schoolId || !await activeCredentialActor(ctx, credential, now)) {
    throw new ConvexError("The credential for this proposal is no longer active.");
  }
  return credential;
}

export const previewReviewProposal = query({
  args: review,
  handler: async (ctx, args) => {
    await requireCoverAccess(ctx, args, coverCapability);
    const row = await getProposal(ctx, args.schoolId, args.proposalId);
    const reason = requiredText(args.reason, "Review reason", 500);
    if (row.status !== "pending") throw new ConvexError("This proposal has already been reviewed.");
    if (args.decision === "rejected") return { proposalId: row._id, decision: args.decision, reason, impact: null };
    const credential = await getProposalCredential(ctx, row);
    const fields = coverArgs(row);
    return { proposalId: row._id, decision: args.decision, reason, credentialExpiresAt: credential.expiresAt,
      impact: { ...await coverImpact(ctx, fields), coverTeacherId: fields.coverTeacherId } };
  },
});

export const reviewProposal = mutation({
  args: { ...review, idempotencyKey: v.string() },
  handler: async (ctx, args): Promise<{ proposalId: Id<"agentCoverProposals">; status: "approved" | "rejected"; replayed: boolean }> => {
    const actor = await requireCoverAccess(ctx, args, coverCapability);
    const action = `agent_cover.proposal.${args.decision}`;
    const operation = await startOperation(ctx, actor, "agentCoverProposals", action, args);
    if (operation.resultId) return { proposalId: operation.resultId, status: args.decision, replayed: true };
    const row = await getProposal(ctx, args.schoolId, args.proposalId);
    const reason = requiredText(args.reason, "Review reason", 500);
    if (row.status !== "pending") throw new ConvexError("This proposal has already been reviewed.");
    if (args.decision === "approved") {
      await getProposalCredential(ctx, row, Date.now());
      const slotId = await applyCover(ctx, coverArgs(row));
      await recordAuditEventHelper(ctx, {
        schoolId: actor.schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
        actorEmailSnapshot: "", module: "operations", action: "timetable.cover.assign", targetType: "classTimetableSlots",
        targetId: slotId, outcome: "success", safeSummary: "Assigned class cover through an approved proposal.",
      });
    }
    await ctx.db.patch(row._id, { status: args.decision, decision: { personId: actor.personId, at: Date.now(), reason } });
    await finishOperation(ctx, actor, operation, "agentCoverProposals", row._id, "operations", action,
      args.decision === "approved" ? "Approved and applied a Class Cover proposal." : "Rejected a Class Cover proposal.");
    return { proposalId: row._id, status: args.decision, replayed: false };
  },
});

export const getPilotStatus = query({
  args: scope,
  handler: async (ctx, args) => {
    await requireCoverAccess(ctx, args, coverCapability);
    return { enabled: coverAgentEnabled() };
  },
});

async function hydrateProposalDetails(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  rows: ReadonlyArray<Doc<"agentCoverProposals">>,
) {
  if (rows.length === 0) return [];
  const slotIds = Array.from(new Set(rows.map((row) => row.slotId)));
  const substituteIds = Array.from(new Set(rows.map((row) => row.coverTeacherId)));
  const credentialIds = Array.from(new Set(rows.map((row) => row.credentialId)));
  const [slotDocs, substituteDocs, credentialDocs] = await Promise.all([
    Promise.all(slotIds.map((id) => ctx.db.get(id))),
    Promise.all(substituteIds.map((id) => ctx.db.get(id))),
    Promise.all(credentialIds.map((id) => ctx.db.get(id))),
  ]);
  const slotById = new Map(slotIds.map((id, index) => [id, slotDocs[index]]));
  const substituteById = new Map(substituteIds.map((id, index) => [id, substituteDocs[index]]));
  const credentialById = new Map(credentialIds.map((id, index) => [id, credentialDocs[index]]));

  const validSlots = slotDocs.filter((slot): slot is Doc<"classTimetableSlots"> => Boolean(slot && slot.schoolId === schoolId));
  const classIds = Array.from(new Set(validSlots.map((slot) => slot.classId)));
  const subjectIds = Array.from(new Set(validSlots.map((slot) => slot.subjectId)));
  const teacherIds = Array.from(new Set(validSlots.map((slot) => slot.teacherId)));
  const [classDocs, subjectDocs, teacherDocs] = await Promise.all([
    Promise.all(classIds.map((id) => ctx.db.get(id))),
    Promise.all(subjectIds.map((id) => ctx.db.get(id))),
    Promise.all(teacherIds.map((id) => ctx.db.get(id))),
  ]);
  const classById = new Map(classIds.map((id, index) => [id, classDocs[index]]));
  const subjectById = new Map(subjectIds.map((id, index) => [id, subjectDocs[index]]));
  const teacherById = new Map(teacherIds.map((id, index) => [id, teacherDocs[index]]));

  return rows.map((row) => {
    const slot = slotById.get(row.slotId);
    const substitute = substituteById.get(row.coverTeacherId);
    const credential = credentialById.get(row.credentialId);
    const substituteName = substitute?.schoolId === schoolId ? normalizeHumanName(substitute.name) : null;
    const expiresAt = credential?.schoolId === schoolId ? credential.expiresAt : null;
    if (!slot || slot.schoolId !== schoolId) {
      return { lesson: null, substituteName, expiresAt };
    }
    const klass = classById.get(slot.classId);
    const subject = subjectById.get(slot.subjectId);
    const teacher = teacherById.get(slot.teacherId);
    return {
      substituteName,
      expiresAt,
      lesson: {
        day: slot.day,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        changed: slot.cancelled || slot.version !== row.expectedSlotVersion,
        className: klass?.schoolId === schoolId ? formatClassDisplayName(klass) : null,
        subjectName: subject?.schoolId === schoolId ? normalizeHumanName(subject.name) : null,
        teacherName: teacher?.schoolId === schoolId ? normalizeHumanName(teacher.name) : null,
      },
    };
  });
}

// A proposal only stores references; the queue needs school-scoped labels and the dated slot.
export const getProposalDetails = query({
  args: { ...scope, proposalId: v.id("agentCoverProposals") },
  handler: async (ctx, args) => {
    await requireCoverAccess(ctx, args, coverCapability);
    const row = await getProposal(ctx, args.schoolId, args.proposalId);
    const [details] = await hydrateProposalDetails(ctx, args.schoolId, [row]);
    return details;
  },
});

export const listProposals = query({
  args: { ...scope, status: agentCoverState, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireCoverAccess(ctx, args, coverCapability);
    const result = await ctx.db.query("agentCoverProposals").withIndex("by_school_and_status", (q) =>
      q.eq("schoolId", args.schoolId).eq("status", args.status)).order("desc").paginate(args.paginationOpts);
    const detailsList = await hydrateProposalDetails(ctx, args.schoolId, result.page);
    return {
      ...result,
      page: result.page.map(({ idempotencyKey: _key, decision, ...row }, index) => ({
        ...row,
        decision: decision ? { reason: decision.reason, at: decision.at, personId: decision.personId } : null,
        details: detailsList[index],
      })),
    };
  },
});
