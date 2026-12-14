import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { ProductModuleKey } from "@school/shared/product-modules";
import { recordAuditEventHelper } from "./academic/audit";
import { resolveActiveMembership } from "./academic/auth";
import { evaluateEffectiveCapabilities, isPermissionManaged, type PermissionCapability } from "./academic/rbac";
import { isActiveEnrolledStudent, isCurrentEnrollment } from "./academic/studentEnrollmentCounts";
import { requireSchoolModule } from "./foundation/moduleAccess";

export type ReadCtx = QueryCtx | MutationCtx;
export type BranchScope = { schoolId: Id<"schools">; branchId?: Id<"schools"> };

export function assertBranch({ schoolId, branchId }: BranchScope) {
  if (branchId !== undefined && branchId !== schoolId)
    throw new ConvexError("Select the school workspace for this branch.");
}

export async function requireAdmissionsOpsCapability(ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) {
  assertBranch(scope);
  const actor = await resolveActiveMembership(ctx, scope.schoolId);
  const { personId, membershipId } = actor;
  if (!personId || !membershipId || actor.isPlatformAdmin) throw new ConvexError("An active school membership is required.");
  if (!await isPermissionManaged(ctx, actor))
    throw new ConvexError("You don’t have permission to do this.");
  const effective = await evaluateEffectiveCapabilities(ctx, membershipId);
  if (!capabilities.some((capability) => effective.includes(capability)))
    throw new ConvexError("You don’t have permission to do this.");
  return { ...actor, personId, membershipId, effective };
}

export async function requireAdmissionsOpsModule(
  ctx: ReadCtx,
  scope: BranchScope,
  modules: readonly ProductModuleKey[],
  ...capabilities: PermissionCapability[]
) {
  const actor = await requireAdmissionsOpsCapability(ctx, scope, ...capabilities);
  await requireSchoolModule(ctx, scope.schoolId, ...modules);
  return actor;
}

type Actor = Pick<Awaited<ReturnType<typeof requireAdmissionsOpsCapability>>, "schoolId" | "personId" | "membershipId">;
type OperationResultTable = "classSeatCapacities" | "admissionsWaitlist" | "operatingExpenseEntries" |
  "opsProcurementLogs" | "maintenanceVendors" | "maintenanceWorkOrders" | "teacherAbsenceDays" | "classTimetableSlots" |
  "payrollObligations" | "agentCoverCredentials" | "agentCoverProposals" | "staffArrivalRules" | "staffAttendanceDaily" |
  "weeklyTimetablePatterns" | "weeklyTimetableRuns" | "recurringPayrollSchedules" | "recurringPayrollRates" | "recurringPayrollDrafts";

export async function startOperation<Table extends OperationResultTable>(
  ctx: MutationCtx, actor: Actor, table: Table, action: string,
  { idempotencyKey, branchId: _branch, ...intent }: BranchScope & { idempotencyKey: string },
) {
  const key = requiredText(idempotencyKey, "Request key", 128);
  const serialized = JSON.stringify([action, Object.entries(intent).sort(([a], [b]) => a.localeCompare(b))]);
  const intentDigest = await operationDigest(serialized);
  const prior = await ctx.db.query("admissionsOpsRequests").withIndex("by_school_idempotency_key", (q) =>
    q.eq("schoolId", actor.schoolId).eq("idempotencyKey", key)).unique();
  const resultId = prior ? ctx.db.normalizeId(table, prior.resultId) : null;
  if (prior && (prior.actorPersonId !== actor.personId || prior.intentDigest !== intentDigest || !resultId))
    throw new ConvexError("This request key has already been used for a different request.");
  return { key, intentDigest, resultId };
}

export async function finishOperation(
  ctx: MutationCtx, actor: Actor, operation: { key: string; intentDigest: string },
  targetType: OperationResultTable, resultId: Doc<"admissionsOpsRequests">["resultId"],
  module: "enrollment" | "finance" | "operations", action: string, safeSummary: string,
) {
  await ctx.db.insert("admissionsOpsRequests", {
    schoolId: actor.schoolId, idempotencyKey: operation.key, intentDigest: operation.intentDigest,
    actorPersonId: actor.personId, resultId,
  });
  const person = await ctx.db.get(actor.personId);
  await recordAuditEventHelper(ctx, {
    schoolId: actor.schoolId, actorKind: "user", actorPersonId: actor.personId, actorMembershipId: actor.membershipId,
    actorEmailSnapshot: person?.email ?? "", module, action, targetType, targetId: resultId, outcome: "success", safeSummary,
  });
}

export async function operationDigest(serialized: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function requiredText(value: string, label: string, maxLength: number) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new ConvexError(`${label} must be 1–${maxLength} characters.`);
  return trimmed;
}

export function checkSchoolDay(day: string) {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw new ConvexError("Choose a valid school day.");
  }
}

export function checkedInteger(value: number, label: string, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new ConvexError(`${label} must be a whole number of at least ${min}.`);
  return value;
}

export async function countActiveEnrollment(ctx: ReadCtx, schoolId: Id<"schools">, classId?: Id<"classes">) {
  if (!classId) {
    const count = await ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).unique();
    if (count) return count.currentStudentCount;
  }
  const roster = classId
    ? ctx.db.query("students").withIndex("by_school_and_class", (q) => q.eq("schoolId", schoolId).eq("classId", classId))
    : ctx.db.query("students").withIndex("by_school", (q) => q.eq("schoolId", schoolId));
  const limit = classId ? 1_000 : 3_000;
  const rows = await roster.take(limit + 1);
  if (rows.length > limit) throw new ConvexError("The enrollment count needs review before this operation can continue.");
  const activeRows = rows.filter(isCurrentEnrollment);
  const users = await Promise.all(activeRows.map((row) => ctx.db.get(row.userId)));
  return activeRows.filter((row, i) => isActiveEnrolledStudent(row, users[i], schoolId)).length;
}
