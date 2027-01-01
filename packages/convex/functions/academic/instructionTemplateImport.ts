import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v } from "convex/values";
import { components } from "../../_generated/api";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { requireSchoolModule } from "../foundation/moduleAccess";
import { recordAuditEventHelper } from "./audit";
import { assertAdminForSchool, resolveActiveMembershipDetails, resolveCanonicalDefaultSchoolId } from "./auth";
import { templateImportFailure, templateImportMessages } from "./instructionTemplateImportContract";
import { evaluateMembershipRbacSnapshot } from "./rbac";

const promptClass = "instruction-template-import:v1";
const limiter = new RateLimiter(components.rateLimiter, {
  instructionTemplateImportActor: { kind: "token bucket", period: 5 * MINUTE, rate: 5 },
  instructionTemplateImportSchool: { kind: "token bucket", period: 5 * MINUTE, rate: 20 },
});
const actor = v.object({
  schoolId: v.id("schools"), userId: v.id("users"), personId: v.id("persons"), membershipId: v.id("branchMemberships"),
});

async function requireImportAccess(ctx: MutationCtx, selectedSchoolId?: Id<"schools">) {
  const schoolId = selectedSchoolId ?? await resolveCanonicalDefaultSchoolId(ctx);
  if (!schoolId) throw new ConvexError("Template import requires an active staff membership.");
  const { context, membership, person, user, school } = await resolveActiveMembershipDetails(ctx, schoolId);
  if (!membership || !person || !user || context.isPlatformAdmin) throw new ConvexError("Template import requires an active staff membership.");
  await assertAdminForSchool(ctx, user._id, schoolId, user.role);
  const permissions = await evaluateMembershipRbacSnapshot(ctx, { membership, person, user, school });
  if (!permissions.permissionManaged || !permissions.effectiveCapabilities.includes("academic.curriculum.manage")) {
    throw new ConvexError(templateImportMessages.forbidden);
  }
  if (selectedSchoolId) await requireSchoolModule(ctx, schoolId, "curriculum");
  return { schoolId, userId: user._id, personId: person._id, membershipId: membership._id };
}

export const reserve = internalMutation({
  args: { schoolId: v.optional(v.id("schools")) },
  returns: v.union(actor, v.null()),
  handler: async (ctx, { schoolId }) => {
    const access = await requireImportAccess(ctx, schoolId);
    if (!(await limiter.limit(ctx, "instructionTemplateImportActor", { key: `${access.schoolId}:${access.personId}` })).ok ||
      !(await limiter.limit(ctx, "instructionTemplateImportSchool", { key: access.schoolId })).ok) return null;
    return access;
  },
});

export const finish = internalMutation({
  args: {
    actor,
    selectedSchoolId: v.optional(v.id("schools")),
    startedAt: v.number(),
    failure: v.union(templateImportFailure, v.null()),
    run: v.optional(v.object({
      model: v.string(), tokenPromptCount: v.optional(v.number()), tokenCompletionCount: v.optional(v.number()),
    })),
  },
  returns: v.boolean(),
  handler: async (ctx, { actor, selectedSchoolId, startedAt, failure, run }) => {
    let deliver = false;
    if (!failure) {
      try {
        const current = await requireImportAccess(ctx, selectedSchoolId);
        deliver = current.schoolId === actor.schoolId && current.membershipId === actor.membershipId && current.userId === actor.userId;
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
      }
    }
    const now = Date.now();
    // This is an extraction run, not a generated teaching artifact. Keep its distinct prompt class.
    const runId = run && await ctx.db.insert("aiRunLogs", {
      schoolId: actor.schoolId, actorUserId: actor.userId, actorRole: "admin", provider: "openrouter",
      outputType: "curriculum_extraction", promptClass, model: run.model,
      status: failure ? "failed" : "succeeded", sourceCount: 1, sourceSelectionSnapshot: "Private template import",
      ...(failure ? { errorCode: failure, errorMessage: templateImportMessages[failure] } : {}),
      tokenPromptCount: run.tokenPromptCount, tokenCompletionCount: run.tokenCompletionCount,
      startedAt, finishedAt: now, createdAt: now, updatedAt: now,
    });
    await recordAuditEventHelper(ctx, {
      schoolId: actor.schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
      actorEmailSnapshot: "", module: "academics", action: "instruction_template_import.analyze", targetType: "instruction_template_import",
      targetId: runId ?? actor.schoolId, outcome: deliver ? "success" : failure ? "failed" : "denied",
      safeSummary: deliver ? "Prepared an instruction template proposal for review." : failure
        ? "Instruction template import did not produce a proposal." : "Instruction template proposal was not delivered because access changed.",
    });
    return deliver;
  },
});
