import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { getAuthenticatedSchoolMembership, resolveMembershipDetailsForVerifiedIdentity } from "./auth";
import { evaluateMembershipRbacSnapshot, normalizeCapability, requireCapability } from "./rbac";

export const MAX_SCOPE_MEMBERS = 12;
export const MAX_SCOPES_PER_MEMBER = 24;

export function leadershipDenied() {
  return new ConvexError({ code: "FORBIDDEN", message: "Not authorized for this academic leadership scope" });
}

export function isLeadershipStaff(user: Doc<"users"> | null): user is Doc<"users"> {
  return !!user && !user.isArchived && user.employmentStatus !== "departed" &&
    (user.role === "admin" || user.role === "teacher" || user.role === "staff");
}

export async function membershipLeadershipAssignments(ctx: QueryCtx, schoolId: Id<"schools">, membershipId: Id<"branchMemberships">, kind: "department" | "section") {
  const rows = await ctx.db.query("academicLeadershipAssignments")
    .withIndex("by_school_and_membership_and_kind_and_scope", q => q.eq("schoolId", schoolId).eq("membershipId", membershipId).eq("kind", kind))
    .take(MAX_SCOPES_PER_MEMBER + 1);
  if (rows.length > MAX_SCOPES_PER_MEMBER) throw new ConvexError("Too many leadership assignments. Review this staff member's assignments.");
  return rows;
}

export async function activeSectionAssignments(ctx: QueryCtx, schoolId: Id<"schools">, membershipId: Id<"branchMemberships">) {
  const assignments = await membershipLeadershipAssignments(ctx, schoolId, membershipId, "section");
  const sections = await Promise.all(assignments.map(row => row.kind === "section" ? ctx.db.get(row.scopeId) : null));
  return sections.filter((section): section is Doc<"classSections"> => section !== null && section.schoolId === schoolId && !section.isArchived);
}

type ReportCapability = "academic.report_cards.preview" | "academic.report_cards.publish_final";
type SectionPermission = "canCertifyReports" | "canPublishReports";
type ClassScope = { schoolId?: Id<"schools">; classId: Id<"classes"> };
type ScopedReportOptions = { allowTeacherClassOverride?: boolean; preview?: boolean };

export async function findSectionReportAuthority(ctx: QueryCtx, { schoolId, classId }: ClassScope, capability: ReportCapability,
  permission: SectionPermission, options: ScopedReportOptions = {}) {
  // Scoped access always requires the caller to select the school and the class.
  if (!schoolId) return null;
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null; // Let the existing endpoint return its usual sign-in error.
  const { context, membership, person, user, school } = await resolveMembershipDetailsForVerifiedIdentity(ctx, schoolId, identity);
  if (!membership || !isLeadershipStaff(user)) return null;
  const sections = await activeSectionAssignments(ctx, schoolId, membership._id);
  const section = sections.find(row => row[permission] && row.classIds.includes(classId));
  if (!section) return null;
  const snapshot = await evaluateMembershipRbacSnapshot(ctx, { membership, person, user, school });
  const teacherOverride = options.allowTeacherClassOverride && user.role === "teacher" && !user.isSchoolAdmin;
  if (!snapshot.permissionManaged || (snapshot.effectiveCapabilities.includes(capability) && !teacherOverride) ||
      snapshot.rows.restrictions.some(row => {
        const restriction = normalizeCapability(row.capability);
        return restriction === "academic.report_cards.publish_final" ||
          ((options.preview || capability === "academic.report_cards.preview") && restriction === "academic.report_cards.preview");
      })) return null;
  const klass = await ctx.db.get(classId);
  if (!klass || klass.schoolId !== schoolId || klass.isArchived) return null;
  return {
    viewer: { userId: user._id, schoolId, role: user.role, isSchoolAdmin: false },
    authority: { ...context, effectiveCapabilities: snapshot.effectiveCapabilities, sectionId: section._id },
  };
}

export async function requireClassReportAuthority(ctx: QueryCtx, scope: ClassScope, capability: ReportCapability,
  permission: SectionPermission, options?: ScopedReportOptions) {
  const scoped = await findSectionReportAuthority(ctx, scope, capability, permission, options);
  if (scoped) return scoped;
  const viewer = await getAuthenticatedSchoolMembership(ctx, { schoolId: scope.schoolId, capability });
  const authority = await requireCapability(ctx, viewer.schoolId, capability);
  return { viewer, authority: { ...authority, sectionId: undefined } };
}

export function sectionAuthoritySummary(sectionId?: Id<"classSections">) {
  return sectionId ? `sectionId=${sectionId}` : undefined;
}
