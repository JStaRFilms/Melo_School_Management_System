import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { resolveTokenFirstTrustedLegacyRow } from "./identityResolver";
import { assertBoundedRows } from "../foundation/boundedRead";

export type PortalMembership = {
  user: Doc<"users">;
  role: "parent" | "student";
  membershipId: Id<"branchMemberships"> | null;
  isDefaultBranch: boolean;
};

export type PortalAuth = {
  memberships: PortalMembership[];
  canonicalPersonId: Id<"persons"> | null;
};

export type PortalStudentAccess = {
  student: Doc<"students">;
  relationship: string | null;
  portalMembership: PortalMembership;
};

function identityError(
  code: "FORBIDDEN" | "RECONCILIATION_REQUIRED",
  message: string,
) {
  return new ConvexError({ code, message });
}

export async function getPortalRole(
  ctx: QueryCtx,
  user: Doc<"users">,
): Promise<"parent" | "student" | null> {
  if (user.role === "student") return "student";
  // Linked staff use their existing school identity as a parent, never an email match.
  const links = assertBoundedRows(await ctx.db
    .query("familyMembers")
    .withIndex("by_parent_user", (q) => q.eq("parentUserId", user._id))
    .take(101), 100, () => { throw identityError("RECONCILIATION_REQUIRED", "Parent family links exceed supported bounds"); });
  for (const link of links) {
    if (link.schoolId !== user.schoolId) continue;
    const family = await ctx.db.get(link.familyId);
    if (family?.schoolId === user.schoolId) return "parent";
  }
  return null;
}

function rejectRevokedPortalSession(user: Doc<"users">, authenticatedAt: unknown) {
  const cutoff = user.portalSessionsRevokedAt;
  if (cutoff !== undefined &&
      (typeof authenticatedAt !== "number" || !Number.isFinite(authenticatedAt) || authenticatedAt <= cutoff)) {
    throw identityError("FORBIDDEN", "This session ended. Sign in again.");
  }
}

/** Canonical token -> person -> explicit active branch membership -> linked user. */
export async function resolvePortalMemberships(
  ctx: QueryCtx,
): Promise<PortalAuth> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw identityError("FORBIDDEN", "Unauthorized");

  const people = await ctx.db
    .query("persons")
    .withIndex("by_token_identifier", (q) =>
      q.eq("authTokenIdentifier", identity.tokenIdentifier),
    )
    .take(2);
  if (people.length > 1) {
    throw identityError(
      "RECONCILIATION_REQUIRED",
      "Ambiguous canonical identity; reviewed repair required",
    );
  }

  const person = people[0];
  if (person) {
    if (person.status !== "active") {
      throw identityError("FORBIDDEN", "Canonical account is inactive");
    }
    if (person.identityReconciliationState === "reconciliation_required") {
      throw identityError(
        "RECONCILIATION_REQUIRED",
        "Identity reconciliation required",
      );
    }
    const rows = assertBoundedRows(
      await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_status", (q) =>
          q.eq("personId", person._id).eq("status", "active"),
        )
        .take(101),
      100,
      () => {
        throw identityError(
          "RECONCILIATION_REQUIRED",
          "Portal branch memberships exceed supported bounds",
        );
      },
    );

    const memberships: PortalMembership[] = [];
    for (const membership of rows) {
      if (!membership.legacyUserId) continue;
      const [school, user] = await Promise.all([
        ctx.db.get(membership.schoolId),
        ctx.db.get(membership.legacyUserId),
      ]);
      if (!school || school.status !== "active") continue;
      if (
        !user ||
        user.schoolId !== membership.schoolId ||
        user.personId !== person._id ||
        user.authTokenIdentifier !== identity.tokenIdentifier
      ) {
        throw identityError(
          "RECONCILIATION_REQUIRED",
          "Portal branch projection requires reviewed identity repair",
        );
      }
      if (user.isArchived) {
        if (user.role !== "student")
          throw identityError("FORBIDDEN", "Portal account is archived");
        const enrollment = await ctx.db.query("students")
          .withIndex("by_school_and_user", (q) =>
            q.eq("schoolId", user.schoolId).eq("userId", user._id),
          )
          .unique();
        if (enrollment?.enrollmentStatus !== "transferred_out")
          throw identityError("FORBIDDEN", "Archived student account has no transferred enrollment history");
      }
      const role = await getPortalRole(ctx, user);
      if (role) {
        // Convex JWTs issued before a session was deleted can still be presented until expiry.
        rejectRevokedPortalSession(user, identity.authenticatedAt);
        memberships.push({
          user,
          role,
          membershipId: membership._id,
          isDefaultBranch: membership.isDefaultBranch,
        });
      }
    }
    if (!memberships.length) {
      throw identityError("FORBIDDEN", "No active family portal membership");
    }
    return { memberships, canonicalPersonId: person._id };
  }

  const legacy = await resolveTokenFirstTrustedLegacyRow<Doc<"users">>(
    identity,
    {
      byTokenIdentifier: async (token) => (await Promise.all([
        ctx.db.query("users").withIndex("by_auth_token_identifier_and_archived", (q) =>
          q.eq("authTokenIdentifier", token).eq("isArchived", undefined)).take(2),
        ctx.db.query("users").withIndex("by_auth_token_identifier_and_archived", (q) =>
          q.eq("authTokenIdentifier", token).eq("isArchived", false)).take(2),
      ])).flat(),
      bySubject: async (subject) => (await Promise.all([
        ctx.db.query("users").withIndex("by_auth_and_archived", (q) =>
          q.eq("authId", subject).eq("isArchived", undefined)).take(2),
        ctx.db.query("users").withIndex("by_auth_and_archived", (q) =>
          q.eq("authId", subject).eq("isArchived", false)).take(2),
      ])).flat(),
    },
  );
  if (!legacy || legacy.isArchived) {
    throw identityError("FORBIDDEN", "Unauthorized");
  }
  const role = await getPortalRole(ctx, legacy);
  if (!role) throw identityError("FORBIDDEN", "Unauthorized");
  rejectRevokedPortalSession(legacy, identity.authenticatedAt);
  const school = await ctx.db.get(legacy.schoolId);
  if (!school || school.status !== "active") {
    throw identityError("FORBIDDEN", "School workspace is inactive");
  }
  return {
    memberships: [
      {
        user: legacy,
        role,
        membershipId: null,
        isDefaultBranch: true,
      },
    ],
    canonicalPersonId: null,
  };
}

export async function getPortalStudentAccess(
  ctx: QueryCtx,
  portalAuth: PortalAuth,
): Promise<PortalStudentAccess[]> {
  const accessible: PortalStudentAccess[] = [];
  for (const membership of portalAuth.memberships) {
    if (membership.role === "student") {
      const students = assertBoundedRows(
        await ctx.db
          .query("students")
          .withIndex("by_school_and_user", (q) =>
            q
              .eq("schoolId", membership.user.schoolId)
              .eq("userId", membership.user._id),
          )
          .take(101),
        100,
        () => {
          throw identityError(
            "RECONCILIATION_REQUIRED",
            "Student enrollment history exceeds supported bounds",
          );
        },
      );
      for (const student of students) {
        if (!student.isArchived) {
          accessible.push({
            student,
            relationship: null,
            portalMembership: membership,
          });
        }
      }
      continue;
    }

    const familyLinks = assertBoundedRows(
      await ctx.db
        .query("familyMembers")
        .withIndex("by_parent_user", (q) =>
          q.eq("parentUserId", membership.user._id),
        )
        .take(101),
      100,
      () => {
        throw identityError(
          "RECONCILIATION_REQUIRED",
          "Parent family links exceed supported bounds",
        );
      },
    );
    for (const familyLink of familyLinks) {
      if (familyLink.schoolId !== membership.user.schoolId) continue;
      const familyStudents = assertBoundedRows(
        await ctx.db
          .query("students")
          .withIndex("by_family", (q) => q.eq("familyId", familyLink.familyId))
          .take(101),
        100,
        () => {
          throw identityError(
            "RECONCILIATION_REQUIRED",
            "Family student list exceeds supported bounds",
          );
        },
      );
      for (const student of familyStudents) {
        if (
          student.schoolId === membership.user.schoolId &&
          !student.isArchived
        ) {
          accessible.push({
            student,
            relationship: familyLink.relationship ?? null,
            portalMembership: membership,
          });
        }
      }
    }
  }

  const seen = new Set<string>();
  return accessible
    .filter((entry) => {
      const key = String(entry.student._id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => {
      const activeDifference =
        Number((right.student.enrollmentStatus ?? "active") === "active") -
        Number((left.student.enrollmentStatus ?? "active") === "active");
      if (activeDifference) return activeDifference;
      return (
        Number(right.portalMembership.isDefaultBranch) -
        Number(left.portalMembership.isDefaultBranch)
      );
    });
}

export async function resolvePortalStudentContext(
  ctx: QueryCtx,
  args: { studentId?: Id<"students"> | null } = {},
) {
  const portalAuth = await resolvePortalMemberships(ctx);
  const students = await getPortalStudentAccess(ctx, portalAuth);
  const selected = args.studentId
    ? students.find((entry) => entry.student._id === args.studentId)
    : students[0];
  if (!selected) throw new ConvexError("Student record not found");
  return {
    userId: selected.portalMembership.user._id,
    schoolId: selected.student.schoolId,
    role: selected.portalMembership.role,
    isSchoolAdmin: false as const,
    student: selected.student,
  };
}
