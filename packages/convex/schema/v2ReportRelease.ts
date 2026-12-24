import { defineTable } from "convex/server";
import { v } from "convex/values";
import { releaseKindValidator } from "./v2MidtermReports";

export const v2ReportRelease = {
  // One reviewed addition to a partial class release. Rows are immutable history
  // and the (schoolId, idempotencyKey) replay receipt for the wave.
  classResultReleaseWaves: defineTable({
    schoolId: v.id("schools"),
    publicationId: v.id("classResultPublications"),
    sessionId: v.id("academicSessions"),
    termId: v.id("academicTerms"),
    classId: v.id("classes"),
    releaseKind: v.optional(releaseKindValidator),
    waveNumber: v.number(),
    releasedAt: v.number(),
    releasedBy: v.id("users"),
    releasedByPersonId: v.optional(v.id("persons")),
    releasedByMembershipId: v.optional(v.id("branchMemberships")),
    idempotencyKey: v.string(),
    intentDigest: v.string(),
    // Bounded by the atomic class roster limit.
    studentIds: v.array(v.id("students")),
    remainPendingCount: v.number(),
  }).index("by_publication_and_wave_number", ["publicationId", "waveNumber"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"])
    .index("by_school", ["schoolId"]),
};
