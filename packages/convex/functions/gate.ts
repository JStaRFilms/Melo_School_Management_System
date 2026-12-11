import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { gateEntryStatus } from "../schema/v2Gate";
import { formatClassDisplayName } from "@school/shared/name-format";
import { getSafeReportImageUrl } from "./academic/assetStorageBoundary";
import { studentContactDetails } from "./academic/studentEnrollment";
import { getReadableUserName } from "./academic/studentNameCompat";
import { gateEntryStatusForStudent, getGateStudent, requireGateAccess, syncLeaseHours, leaseDurationMs } from "./gateAccess";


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

export const startGateRosterLease = mutation({
  args: scope,
  returns: v.object({ syncLeaseHours: v.literal(24), leaseExpiresAt: v.number() }),
  handler: async (ctx, { schoolId, deviceId }) => {
    const { membershipId } = await requireGateAccess(ctx, schoolId);
    const sessionId = await rosterSession(ctx, deviceId);
    const lease = await ctx.db.query("gateRosterLeases")
      .withIndex("by_membership_and_session_and_device", q =>
        q.eq("membershipId", membershipId).eq("sessionId", sessionId).eq("deviceId", deviceId)).unique();
    const issuedAt = Date.now();
    if (lease) await ctx.db.patch(lease._id, { issuedAt });
    else await ctx.db.insert("gateRosterLeases", { schoolId, membershipId, sessionId, deviceId, issuedAt });
    return { syncLeaseHours, leaseExpiresAt: issuedAt + leaseDurationMs };
  },
});

export const getGateRoster = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(rosterRow),
  handler: async (ctx, { schoolId, deviceId, paginationOpts }) => {
    const { membershipId } = await requireGateAccess(ctx, schoolId);
    const sessionId = await rosterSession(ctx, deviceId);
    const lease = await ctx.db.query("gateRosterLeases")
      .withIndex("by_membership_and_session_and_device", q =>
        q.eq("membershipId", membershipId).eq("sessionId", sessionId).eq("deviceId", deviceId)).unique();
    if (!lease) throw new ConvexError("Refresh the Gate roster before use.");
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 40) {
      throw new ConvexError("Use 1 to 40 students per roster page.");
    }
    const result = await ctx.db.query("students")
      .withIndex("by_school", q => q.eq("schoolId", schoolId))
      .paginate({ ...paginationOpts, maximumRowsRead: 40 });
    const page = await Promise.all(result.page.map(async student => {
      const row = await getGateStudent(ctx, schoolId, student);
      if (!row) return null;
      const name = getReadableUserName(row.user);
      const [photoUrl, entryStatus, { emergencyContact }] = await Promise.all([
        getSafeReportImageUrl(ctx, student.photoStorageId),
        gateEntryStatusForStudent(ctx, student, lease.issuedAt),
        studentContactDetails(ctx, student),
      ]);
      return {
        studentId: student._id,
        photoUrl,
        firstName: name.firstName ?? name.displayName.split(/\s+/, 1)[0],
        className: formatClassDisplayName(row.classRow),
        entryStatus,
        lastNameRedacted: true as const,
        hasEmergencyContact: Boolean(emergencyContact.phone || emergencyContact.email),
        leaseExpiresAt: lease.issuedAt + leaseDurationMs,
      };
    }));
    return { ...result, page: page.filter(row => row !== null) };
  },
});

export { revealGateStudentContact } from "./gateContact";
export { previewGateSyncBatch, recordGateEvent, syncOfflineGateEvents } from "./gateEvents";
