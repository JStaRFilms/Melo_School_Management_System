import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordAuditEventHelper } from "./academic/audit";
import { resolveActiveMembership } from "./academic/auth";
import { getContextCapabilities, isPermissionManaged } from "./academic/rbac";
import { isActiveEnrolledStudent } from "./academic/studentEnrollmentCounts";
import { requireSchoolModule } from "./foundation/moduleAccess";

export const syncLeaseHours = 24 as const;
export const leaseDurationMs = syncLeaseHours * 60 * 60 * 1000;

export async function requireGateAccess(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
  reveal = false,
) {
  const access = await resolveActiveMembership(ctx, schoolId);
  if (!access.membershipId || !access.personId || !await isPermissionManaged(ctx, access)) {
    throw new ConvexError({ code: "FORBIDDEN", message: "Gate access requires an active staff membership." });
  }
  const school = await ctx.db.get(schoolId);
  if ((school?.status ?? "active") !== "active") {
    throw new ConvexError({ code: "FORBIDDEN", message: "This school workspace is inactive." });
  }
  const capabilities = await getContextCapabilities(ctx, access);
  if (!capabilities.includes("gate.scan") || (reveal && !capabilities.includes("gate.reveal_contact"))) {
    throw new ConvexError({ code: "FORBIDDEN", message: "You do not have permission for this Gate operation." });
  }
  await requireSchoolModule(ctx, schoolId, "gateAttendance");
  return {
    schoolId,
    membershipId: access.membershipId,
    personId: access.personId,
    actorUserId: access.userId ?? access.personId,
  };
}

export async function getGateStudent(ctx: QueryCtx | MutationCtx, schoolId: Id<"schools">, student: Doc<"students">) {
  if (student.schoolId !== schoolId) return null;
  const [user, classRow] = await Promise.all([ctx.db.get(student.userId), ctx.db.get(student.classId)]);
  if (!user || !isActiveEnrolledStudent(student, user, schoolId) ||
      !classRow || classRow.schoolId !== schoolId || classRow.isArchived) return null;
  return { student, user, classRow };
}

export async function gateEntryStatusForStudent(ctx: QueryCtx | MutationCtx, student: Doc<"students">, asOf: number) {
  // The invoice projection is maintained atomically by the ledger writer.
  const invoices = await ctx.db.query("studentInvoices")
    .withIndex("by_student", q => q.eq("studentId", student._id))
    .order("desc").take(101);
  const overdue = invoices.some(invoice =>
    invoice.schoolId === student.schoolId && invoice.dueDate < asOf && invoice.balanceDue > 0 &&
    (invoice.status === "issued" || invoice.status === "partially_paid" || invoice.status === "overdue"),
  );
  // A truncated invoice history cannot establish clearance.
  return overdue || invoices.length > 100 ? "hold" as const : "cleared" as const;
}

export async function auditGateOperation(
  ctx: MutationCtx,
  access: Awaited<ReturnType<typeof requireGateAccess>>,
  args: Pick<Parameters<typeof recordAuditEventHelper>[1], "action" | "targetType" | "targetId" | "safeSummary" | "correlationId">,
) {
  const identity = await ctx.auth.getUserIdentity();
  await recordAuditEventHelper(ctx, {
    schoolId: access.schoolId,
    actorKind: "user",
    actorPersonId: access.personId,
    actorMembershipId: access.membershipId,
    actorEmailSnapshot: identity?.email ?? "",
    module: "gate",
    outcome: "success",
    ...args,
  });
}
