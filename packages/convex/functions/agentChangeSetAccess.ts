import { formatClassDisplayName } from "@school/shared/name-format";
import { ConvexError, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { agentChangeOperation } from "../schema/v2AgentControl";
import { recordAuditEventHelper } from "./academic/audit";
import { resolveActiveMembership } from "./academic/auth";
import { evaluateEffectiveCapabilities, isMembershipProprietor, isPermissionManaged, type PermissionCapability } from "./academic/rbac";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";

export type Operation = Infer<typeof agentChangeOperation>;
export type ChangeSet = Doc<"agentChangeSets">;
export type ChangeActor = { schoolId: Id<"schools">; membershipId: Id<"branchMemberships">; personId: Id<"persons">;
  userId?: Id<"users">; effectiveCapabilities: string[]; scopes?: Doc<"agentMcpCredentials">["scopes"] };

export const operationAccess = {
  deactivate_class_subject: { domain: "academics", capabilities: ["academic.classes.manage", "academic.subjects.manage", "academic.assessments.adjust"] },
  reactivate_class_subject: { domain: "academics", capabilities: ["academic.classes.manage", "academic.subjects.manage"] },
  assign_subject_teacher: { domain: "academics", capabilities: ["staff.assignments.manage"] },
  upsert_staff_subject_assignment: { domain: "people", capabilities: ["staff.assignments.manage"] },
  assign_class_form_teacher: { domain: "academics", capabilities: ["academic.classes.manage"] },
  propose_invoice_reduction: { domain: "finance", capabilities: ["finance.waivers.request"] },
  create_subject: { domain: "academics", capabilities: ["academic.subjects.manage"] },
  create_class: { domain: "academics", capabilities: ["academic.classes.manage"] },
  create_class_subject_offering: { domain: "academics", capabilities: ["academic.classes.manage", "academic.subjects.manage"] },
  create_fee_plan_draft: { domain: "finance", capabilities: ["finance.fee_plans.manage"] },
  create_student_record: { domain: "people", capabilities: ["enrollment.intakes.manage"] },
} as const satisfies Record<Operation["kind"], { domain: ChangeSet["domain"]; capabilities: readonly PermissionCapability[] }>;

export function canAccessOperation(actor: { scopes?: readonly Doc<"agentMcpCredentials">["scopes"][number][]; effectiveCapabilities: readonly string[] }, kind: Operation["kind"],
  billing: boolean, reviewing = false) {
  const { domain, capabilities } = operationAccess[kind];
  if (actor.scopes && !actor.scopes.includes(domain)) return false;
  if (domain === "finance" && !billing) return false;
  if (kind === "propose_invoice_reduction" && reviewing && !actor.effectiveCapabilities.includes("finance.waivers.approve")) return false;
  return capabilities.every(capability => actor.effectiveCapabilities.includes(capability));
}

export async function changeSetAccess(ctx: QueryCtx, actor: ChangeActor, reviewing = false) {
  const billing = await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "billing");
  const collections = billing && await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "collectionsV2");
  return (operations: Operation[]) => operations.every(op =>
    canAccessOperation(actor, op.kind, op.kind === "propose_invoice_reduction" ? collections : billing, reviewing));
}

export async function adminChangeActor(ctx: QueryCtx, schoolId: Id<"schools">, branchId?: Id<"schools">): Promise<ChangeActor> {
  if (branchId !== undefined && branchId !== schoolId) throw new ConvexError("Select the school workspace for this branch.");
  const actor = await resolveActiveMembership(ctx, schoolId);
  if (actor.isPlatformAdmin || !actor.personId || !actor.membershipId || !await isPermissionManaged(ctx, actor))
    throw new ConvexError("An active, permission-managed school membership is required.");
  return { ...actor, personId: actor.personId, membershipId: actor.membershipId,
    effectiveCapabilities: await evaluateEffectiveCapabilities(ctx, actor.membershipId) };
}

export async function canViewAgentAudit(ctx: QueryCtx, actor: Pick<ChangeActor, "membershipId" | "effectiveCapabilities">) {
  if (!actor.effectiveCapabilities.includes("audit.branch.view")) return false;
  const membership = await ctx.db.get(actor.membershipId);
  return Boolean(membership && (membership.auditModules?.includes("operations") || await isMembershipProprietor(ctx, membership)));
}

export function auditChangeSet(ctx: MutationCtx, actor: ChangeActor, row: Pick<ChangeSet, "_id" | "schoolId">,
  action: "approve" | "reject" | "undo", success: boolean) {
  const summaries = { approve: "Approved an Agent Control change set.", reject: "Rejected an Agent Control change set.", undo: "Undid an Agent Control change set." };
  return recordAuditEventHelper(ctx, {
    schoolId: row.schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
    actorEmailSnapshot: "", module: "operations", action: `agent_mcp.change_set.${action}`, targetType: "agentChangeSets",
    targetId: row._id, outcome: success ? "success" : "denied", safeSummary: success ? summaries[action] : "Blocked a change set action.",
  });
}

export function visibleChangeSet(row: ChangeSet, actor: ChangeActor) {
  return row.schoolId === actor.schoolId && (row.branchId === undefined || row.branchId === actor.schoolId);
}

export function canViewFinanceDetails(actor: Pick<ChangeActor, "scopes" | "effectiveCapabilities">) {
  return actor.effectiveCapabilities.includes("finance.reports.view") &&
    (!actor.scopes || actor.scopes.includes("finance"));
}

export function projectChangeSetOperations(ctx: QueryCtx, row: ChangeSet, actor: ChangeActor) {
  const reports = canViewFinanceDetails(actor);
  return Promise.all(row.operations.map(async op => {
    if ((op.kind === "propose_invoice_reduction" || op.kind === "create_fee_plan_draft") && !reports) return { kind: op.kind };
    if (op.kind === "create_class_subject_offering" || op.kind === "create_student_record") {
      const klass = await ctx.db.get(op.classId);
      const className = klass?.schoolId === actor.schoolId ? formatClassDisplayName(klass) : null;
      if (op.kind === "create_class_subject_offering") {
        const subject = await ctx.db.get(op.subjectId);
        return { ...op, className, subjectName: subject?.schoolId === actor.schoolId ? subject.name : null };
      }
      const family = op.familyId ? await ctx.db.get(op.familyId) : null;
      return { ...op, className, householdName: family?.schoolId === actor.schoolId ? family.name : null };
    }
    return op;
  }));
}

export function changeSetSummary(row: ChangeSet, actor: ChangeActor) {
  const { _id: changeSetId, code, credentialLabel, domain, status, appliedAutomatically, appliedAt, decision, undo, previewSummary } = row;
  const { operationCount, affectedOperationCount, skippedOperationCount, scoreImpactWarnings, alwaysRequiresApproval, reversible } = previewSummary;
  const reports = canViewFinanceDetails(actor);
  // Free-text fields can contain amounts even when the structured amount is omitted.
  const op = row.operations[0];
  const redact = !reports && row.operations.some(operation => operationAccess[operation.kind].domain === "finance");
  const redactedTitle = domain !== "finance" ? "School setup changes" : op.kind === "create_fee_plan_draft" ? "Draft fee plan" : "Invoice reduction request";
  return { changeSetId, code, title: redact ? redactedTitle : row.title,
    credentialLabel: redact ? "Agent credential" : credentialLabel, domain, status, appliedAutomatically,
    alwaysRequiresApproval, reversible, requiresFinanceHandoff: op.kind === "propose_invoice_reduction", impactSummary: { operationCount, affectedOperationCount, skippedOperationCount, scoreImpactWarnings,
      ...(reports && op.kind === "propose_invoice_reduction" && { amountMinor: op.amountMinor }) },
    createdAt: row._creationTime, appliedAt: appliedAt ?? null,
    decision: decision ? { kind: decision.kind, at: decision.at, reason: redact ? undefined : decision.reason,
      ...(!actor.scopes && { personId: decision.personId, membershipId: decision.membershipId }) } : null,
    undo: undo ? { at: undo.at, reason: redact ? undefined : undo.reason,
      ...(!actor.scopes && { personId: undo.personId, membershipId: undo.membershipId }) } : null };
}
