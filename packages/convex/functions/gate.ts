import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { gateEntryStatus } from "../schema/v2Gate";
import { formatClassDisplayName } from "@school/shared/name-format";
import { getSafeReportImageUrl } from "./academic/assetStorageBoundary";
import { isActiveEnrolledStudent } from "./academic/studentEnrollmentCounts";
import { getReadableUserName } from "./academic/studentNameCompat";
import { activeGateClearancePolicy, gateEntryStatusForStudent } from "./feeClearanceEvaluation";
import { gateLeaseExpiry, requireGateAccess, syncLeaseHours } from "./gateAccess";


const scope = { schoolId: v.id("schools"), deviceId: v.string() };
const nullableString = v.union(v.string(), v.null());
const rosterRow = v.object({
  studentId: v.id("students"),
  photoUrl: nullableString,
  firstName: v.string(),
  className: v.string(),
  entryStatus: gateEntryStatus,
  lastNameRedacted: v.literal(true),
  hasEmergencyContact: v.boolean(),
  leaseExpiresAt: v.number(),
});

async function rosterSession(ctx: QueryCtx, deviceId: string) {
  const identity = await ctx.auth.getUserIdentity();
  if (typeof identity?.sessionId !== "string" || !deviceId.trim() || deviceId.length > 128) {
    throw new ConvexError("Sign in to sync the Gate roster.");
  }
  return identity.sessionId;
}

function findRosterLease(ctx: QueryCtx, membershipId: Id<"branchMemberships">, sessionId: string, deviceId: string) {
  return ctx.db.query("gateRosterLeases").withIndex("by_membership_and_session_and_device", q =>
    q.eq("membershipId", membershipId).eq("sessionId", sessionId).eq("deviceId", deviceId)).unique();
}

export const startGateRosterLease = mutation({
  args: scope,
  returns: v.object({ syncLeaseHours: v.literal(24), leaseExpiresAt: v.number() }),
  handler: async (ctx, { schoolId, deviceId }) => {
    const { membershipId } = await requireGateAccess(ctx, schoolId);
    const sessionId = await rosterSession(ctx, deviceId);
    const lease = await findRosterLease(ctx, membershipId, sessionId, deviceId);
    const issuedAt = Date.now();
    const policy = await activeGateClearancePolicy(ctx, schoolId);
    const clearancePolicyId = policy?._id;
    const expiresAt = gateLeaseExpiry({ issuedAt, clearancePolicyId }, policy);
    const leaseData = { issuedAt, expiresAt, clearancePolicyId };
    if (lease) await ctx.db.patch(lease._id, leaseData);
    else await ctx.db.insert("gateRosterLeases", { schoolId, membershipId, sessionId, deviceId, ...leaseData });
    return { syncLeaseHours, leaseExpiresAt: expiresAt };
  },
});

// The connected Gate watches only lease metadata, never the policy or its thresholds.
export const getGateRosterLeaseExpiry = query({
  args: scope,
  returns: v.number(),
  handler: async (ctx, { schoolId, deviceId }) => {
    const { membershipId } = await requireGateAccess(ctx, schoolId);
    const sessionId = await rosterSession(ctx, deviceId);
    const lease = await findRosterLease(ctx, membershipId, sessionId, deviceId);
    if (!lease) return 0;
    const policy = await activeGateClearancePolicy(ctx, schoolId);
    return gateLeaseExpiry(lease, policy);
  },
});

export const getGateRoster = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(rosterRow),
  handler: async (ctx, { schoolId, deviceId, paginationOpts }) => {
    const { membershipId } = await requireGateAccess(ctx, schoolId);
    const sessionId = await rosterSession(ctx, deviceId);
    const [lease, policy] = await Promise.all([
      findRosterLease(ctx, membershipId, sessionId, deviceId),
      activeGateClearancePolicy(ctx, schoolId),
    ]);
    if (!lease) throw new ConvexError("Refresh the Gate roster before use.");
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 40) {
      throw new ConvexError("Use 1 to 40 students per roster page.");
    }
    const leaseExpiresAt = gateLeaseExpiry(lease, policy);
    const result = await ctx.db.query("students")
      .withIndex("by_school", q => q.eq("schoolId", schoolId))
      .paginate({ ...paginationOpts, maximumRowsRead: 40 });

    // Request-scoped deduplication across the 40-student page for shared classes and sibling families.
    const classCache = new Map<Id<"classes">, Promise<Doc<"classes"> | null>>();
    const familyCache = new Map<Id<"families">, Promise<Doc<"families"> | null>>();
    const primaryFamilyMembersCache = new Map<Id<"families">, Promise<Doc<"familyMembers">[]>>();
    const parentUserCache = new Map<Id<"users">, Promise<Doc<"users"> | null>>();

    const getClass = (classId: Id<"classes">) => {
      let pending = classCache.get(classId);
      if (!pending) {
        pending = ctx.db.get(classId);
        classCache.set(classId, pending);
      }
      return pending;
    };
    const getFamily = (familyId: Id<"families">) => {
      let pending = familyCache.get(familyId);
      if (!pending) {
        pending = ctx.db.get(familyId);
        familyCache.set(familyId, pending);
      }
      return pending;
    };
    const getPrimaryFamilyMembers = (familyId: Id<"families">) => {
      let pending = primaryFamilyMembersCache.get(familyId);
      if (!pending) {
        pending = ctx.db
          .query("familyMembers")
          .withIndex("by_family_and_primary", (q) =>
            q.eq("familyId", familyId).eq("isPrimaryContact", true),
          )
          .take(2);
        primaryFamilyMembersCache.set(familyId, pending);
      }
      return pending;
    };
    const getParentUser = (userId: Id<"users">) => {
      let pending = parentUserCache.get(userId);
      if (!pending) {
        pending = ctx.db.get(userId);
        parentUserCache.set(userId, pending);
      }
      return pending;
    };

    const hasEmergencyContactForStudent = async (student: Doc<"students">) => {
      if (
        student.emergencyContactMode === "override" ||
        (!student.emergencyContactMode &&
          (student.guardianName || student.guardianPhone || student.guardianEmail))
      ) {
        return Boolean(student.guardianPhone || student.guardianEmail);
      }
      if (!student.familyId) return false;
      const family = await getFamily(student.familyId);
      const authorizedFamily = family?.schoolId === student.schoolId ? family : null;
      if (!authorizedFamily) return false;
      const primary = await getPrimaryFamilyMembers(authorizedFamily._id);
      if (primary.length !== 1 || primary[0].schoolId !== student.schoolId) return false;
      const parent = await getParentUser(primary[0].parentUserId);
      return Boolean(
        parent &&
          parent.schoolId === student.schoolId &&
          !parent.isArchived &&
          parent.role !== "student" &&
          (parent.phone || parent.email),
      );
    };

    const page = await Promise.all(result.page.map(async student => {
      if (student.schoolId !== schoolId) return null;
      const [user, classRow] = await Promise.all([
        ctx.db.get(student.userId),
        getClass(student.classId),
      ]);
      if (
        !user ||
        !isActiveEnrolledStudent(student, user, schoolId) ||
        !classRow ||
        classRow.schoolId !== schoolId ||
        classRow.isArchived
      ) {
        return null;
      }
      const name = getReadableUserName(user);
      const [photoUrl, entryStatus, hasEmergencyContact] = await Promise.all([
        getSafeReportImageUrl(ctx, student.photoStorageId),
        leaseExpiresAt === 0 ? "hold" as const : gateEntryStatusForStudent(ctx, student, policy, lease.issuedAt),
        hasEmergencyContactForStudent(student),
      ]);
      return {
        studentId: student._id,
        photoUrl,
        firstName: name.firstName ?? name.displayName.split(/\s+/, 1)[0],
        className: formatClassDisplayName(classRow),
        entryStatus,
        lastNameRedacted: true as const,
        hasEmergencyContact,
        leaseExpiresAt,
      };
    }));
    return { ...result, page: page.filter(row => row !== null) };
  },
});

export { revealGateStudentContact } from "./gateContact";
export { previewGateSyncBatch, recordGateEvent, syncOfflineGateEvents } from "./gateEvents";
