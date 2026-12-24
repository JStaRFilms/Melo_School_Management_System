import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../../_generated/server";
import { releaseKindValidator } from "../../schema/v2MidtermReports";
import { requiredText } from "../admissionsOpsSupport";
import { recordAuditEventHelper } from "./audit";
import { getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";
import { withClassResultReadBudget } from "./resultReadBudget";
import {
  activePublicationFor, buildReadiness, exclusionFrozenFor, insertFrozenPolicyExclusions, isActiveExclusion,
  MAX_ROSTER, readTupleExclusions, releaseControl, validPublicationInclusion,
} from "./resultPublication";
import { getReadableUserName } from "./studentNameCompat";

export const PARTIAL_RELEASE_CONFIRMATION =
  "I reviewed the selected reports and understand that publishing makes them visible to these families now.";
// Unfinished work only. Every other readiness blocker is disputed roster, enrollment or
// report evidence (#142): the student stays pending and needs review before publication.
const UNFINISHED = new Set(["not_certified", "certification_outdated", "freshness_unverified"]);

const tupleArgs = {
  schoolId: v.id("schools"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  classId: v.id("classes"), releaseKind: v.optional(releaseKindValidator),
};
type Tuple = {
  schoolId: Id<"schools">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms">;
  classId: Id<"classes">; releaseKind?: "midterm_ca" | "full_term";
};
type State = "published" | "ready_to_publish" | "pending" | "excluded";

async function digest(content: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function assertSelection(studentIds: Id<"students">[], minimum: number) {
  if (studentIds.length < minimum || studentIds.length > MAX_ROSTER || new Set(studentIds).size !== studentIds.length) {
    throw new ConvexError(`Choose ${minimum} to ${MAX_ROSTER} distinct students`);
  }
  return [...studentIds].sort();
}

async function reviewPartialRelease(ctx: QueryCtx, tuple: Tuple, selected: Id<"students">[]) {
  const reader = withClassResultReadBudget(ctx);
  const [active, control] = await Promise.all([activePublicationFor(reader, tuple), releaseControl(reader, tuple.schoolId)]);
  const readiness = await buildReadiness(reader, tuple);
  const publication = active?.status === "scheduled" ? null : active;
  const published = new Map<Id<"students">, Doc<"classResultPublicationStudents">>();
  const frozenExcluded = new Set<Id<"students">>();
  let waves: Doc<"classResultReleaseWaves">[] = [];
  if (publication) {
    const [inclusions, exclusions, waveRows] = await Promise.all([
      reader.db.query("classResultPublicationStudents").withIndex("by_publication_and_student", (q) =>
        q.eq("publicationId", publication._id)).take(MAX_ROSTER + 1),
      readTupleExclusions(reader, tuple),
      reader.db.query("classResultReleaseWaves").withIndex("by_publication_and_wave_number", (q) =>
        q.eq("publicationId", publication._id)).take(MAX_ROSTER + 1),
    ]);
    if (inclusions.length > MAX_ROSTER || waveRows.length > MAX_ROSTER) {
      throw new ConvexError("Roster exceeds atomic review limit; reconcile before release");
    }
    for (const inclusion of inclusions) {
      if (published.has(inclusion.studentId) || !await validPublicationInclusion(reader, publication, inclusion)) {
        throw new ConvexError("Frozen roster requires reconciliation");
      }
      published.set(inclusion.studentId, inclusion);
    }
    for (const exclusion of exclusions) {
      if (isActiveExclusion(exclusion) && exclusionFrozenFor(exclusion, publication)) frozenExcluded.add(exclusion.studentId);
    }
    waves = waveRows;
  }

  const issuedFor = new Map<Id<"students">, Id<"issuedReportCards">>();
  const evidence = new Map<Id<"students">, string>();
  const rows = readiness.rows.map((row) => {
    const base = { studentId: row.studentId, name: row.name, admissionNumber: row.admissionNumber, certifiedAt: row.issuedAt };
    const inclusion = published.get(row.studentId);
    const view = (state: State, reason: string | null, reasonCode: string | null, needsReview = false) =>
      ({ ...base, state, reason, reasonCode, needsReview, releasedAt: inclusion?.releasedAt ?? null });
    if (inclusion) return view("published", null, null);
    if (frozenExcluded.has(row.studentId) || (!publication && row.status === "excluded")) return view("excluded", row.reason, row.reasonCode);
    if (row.status === "certified" && row.issuedReportCardId) {
      issuedFor.set(row.studentId, row.issuedReportCardId);
      evidence.set(row.studentId, row.evidence);
      return view("ready_to_publish", null, null);
    }
    // An exclusion that the first wave did not freeze can only be reviewed, never applied here.
    if (row.status === "excluded") return view("pending", "Enrollment changed after this class was first published", "exclusion_unverified", true);
    return view("pending", row.reason, row.reasonCode, !UNFINISHED.has(row.reasonCode ?? ""));
  });
  if ([...published.keys()].some((studentId) => !rows.some((row) => row.studentId === studentId))) {
    throw new ConvexError("Frozen roster requires reconciliation");
  }

  const states = new Map(rows.map((row) => [row.studentId, row.state]));
  const selection = selected.map((studentId) => {
    const state = states.get(studentId);
    return {
      studentId,
      disposition: state === undefined ? "not_on_roster" as const : state === "ready_to_publish" ? "will_publish" as const
        : state === "published" ? "already_published" as const : state,
    };
  });
  const chosen = new Set(selected);
  const count = (state: State) => rows.filter((row) => row.state === state).length;
  const counts = {
    publishedCount: count("published"), readyCount: count("ready_to_publish"), pendingCount: count("pending"),
    excludedCount: count("excluded"), needsReviewCount: rows.filter((row) => row.needsReview).length,
    publishNowCount: selection.filter(({ disposition }) => disposition === "will_publish").length,
    remainPendingCount: rows.filter((row) => row.state === "pending" ||
      (row.state === "ready_to_publish" && !chosen.has(row.studentId))).length,
  };
  const unavailableReason = active?.status === "scheduled"
    ? "A full class release is scheduled. Cancel it before publishing selected reports."
    : publication && publication.releaseMode !== "partial"
      ? "This class was released in full. Use individual release for students excluded from it."
      : control?.releasesPaused ? "Class result releases are paused for this school."
        : counts.readyCount === 0 ? "No certified reports are ready to publish." : null;
  // An opaque equality token. Pending students' later edits don't invalidate it unless their state changes.
  const reviewedKey = await digest([tuple.schoolId, tuple.sessionId, tuple.termId, tuple.classId, tuple.releaseKind ?? "full_term",
    publication?._id ?? null, waves.length,
    rows.map((row) => [row.studentId, row.state, row.reasonCode, row.needsReview]),
    selected.map((studentId) => [studentId, evidence.get(studentId) ?? null])]);
  return { publication, readiness, waves, rows, selection, counts, unavailableReason, reviewedKey, issuedFor };
}

export const previewPartialClassRelease = query({
  args: { ...tupleArgs, studentIds: v.optional(v.array(v.id("students"))) },
  handler: async (ctx, { studentIds = [], ...tuple }) => {
    await getAuthenticatedSchoolMembership(ctx, { schoolId: tuple.schoolId, capability: "academic.report_cards.preview" });
    await requireCapability(ctx, tuple.schoolId, "academic.report_cards.preview");
    const review = await reviewPartialRelease(ctx, tuple, assertSelection(studentIds, 0));
    const waves = await Promise.all(review.waves.map(async (wave) => {
      const user = await ctx.db.get(wave.releasedBy);
      return { waveNumber: wave.waveNumber, releasedAt: wave.releasedAt, publishedCount: wave.studentIds.length,
        remainPendingCount: wave.remainPendingCount, releasedByName: user?.schoolId === tuple.schoolId ? getReadableUserName(user).displayName : null };
    }));
    const { publication } = review;
    return {
      publication: publication && { publicationId: publication._id, releaseMode: publication.releaseMode ?? "full", releasedAt: publication.releasedAt },
      waves, rows: review.rows, selection: review.selection, counts: review.counts,
      unavailableReason: review.unavailableReason, reviewedKey: review.reviewedKey,
    };
  },
});

const publishResult = v.object({
  replayed: v.boolean(), publicationId: v.id("classResultPublications"), waveId: v.id("classResultReleaseWaves"),
  waveNumber: v.number(), releasedAt: v.number(), publishedStudentIds: v.array(v.id("students")), remainPendingCount: v.number(),
});

export const publishReadyClassReports = mutation({
  args: { ...tupleArgs, studentIds: v.array(v.id("students")), reviewedKey: v.string(), idempotencyKey: v.string(), confirmation: v.string() },
  returns: publishResult,
  handler: async (ctx, { studentIds, reviewedKey, idempotencyKey, confirmation, ...tuple }) => {
    const { userId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: tuple.schoolId, capability: "academic.report_cards.publish_final" });
    const auth = await requireCapability(ctx, tuple.schoolId, "academic.report_cards.publish_final");
    const key = requiredText(idempotencyKey, "Request key", 128);
    const selected = assertSelection(studentIds, 1);
    const intentDigest = await digest([tuple.schoolId, tuple.classId, tuple.sessionId, tuple.termId, tuple.releaseKind ?? "full_term", selected, reviewedKey]);
    const prior = await ctx.db.query("classResultReleaseWaves").withIndex("by_school_and_idempotency_key", (q) =>
      q.eq("schoolId", tuple.schoolId).eq("idempotencyKey", key)).unique();
    if (prior) {
      if (prior.releasedBy !== userId || prior.intentDigest !== intentDigest) throw new ConvexError("This request key has already been used for a different request");
      return { replayed: true, publicationId: prior.publicationId, waveId: prior._id, waveNumber: prior.waveNumber,
        releasedAt: prior.releasedAt, publishedStudentIds: prior.studentIds, remainPendingCount: prior.remainPendingCount };
    }
    if (confirmation !== PARTIAL_RELEASE_CONFIRMATION) throw new ConvexError("Confirm the reviewed reports before publishing");
    const review = await reviewPartialRelease(ctx, tuple, selected);
    if (review.unavailableReason) throw new ConvexError(review.unavailableReason);
    if (review.reviewedKey !== reviewedKey) throw new ConvexError("Reports or roster changed since review. Review the class again.");
    if (review.selection.some(({ disposition }) => disposition !== "will_publish")) {
      throw new ConvexError("Only certified reports that are ready can be published. Review the class again.");
    }

    const releasedAt = Date.now();
    let publicationId = review.publication?._id;
    if (!publicationId) {
      publicationId = await ctx.db.insert("classResultPublications", {
        ...tuple, releaseMode: "partial", status: "released", releasedAt, releasedBy: userId,
        releasedByPersonId: auth.personId, releasedByMembershipId: auth.membershipId, reviewKey: review.reviewedKey,
        eligibleCount: review.readiness.eligibleCount, certifiedCount: selected.length, excludedCount: review.readiness.excludedCount,
        notifyParentsOnRelease: false, examCoverageSummary: review.readiness.examCoverageSummary ?? undefined,
      });
      await insertFrozenPolicyExclusions(ctx, tuple, publicationId, review.readiness.rows, releasedAt);
    }
    const waveNumber = review.waves.length + 1;
    const remainPendingCount = review.counts.remainPendingCount;
    const waveId = await ctx.db.insert("classResultReleaseWaves", {
      ...tuple, publicationId, waveNumber, releasedAt, releasedBy: userId, releasedByPersonId: auth.personId,
      releasedByMembershipId: auth.membershipId, idempotencyKey: key, intentDigest, studentIds: selected, remainPendingCount,
    });
    const { releaseKind: _releaseKind, ...period } = tuple;
    await Promise.all(selected.map((studentId) => {
      const issuedReportCardId = review.issuedFor.get(studentId);
      if (!issuedReportCardId) throw new ConvexError("Only certified reports that are ready can be published. Review the class again.");
      return ctx.db.insert("classResultPublicationStudents", { ...period, publicationId, studentId, releasedAt, issuedReportCardId, releaseWaveId: waveId });
    }));
    await recordAuditEventHelper(ctx, {
      schoolId: tuple.schoolId, actorKind: "user", actorPersonId: auth.personId, actorMembershipId: auth.membershipId,
      actorEmailSnapshot: role, module: "academic", action: "result_release.publish_wave",
      targetType: "classResultReleaseWaves", targetId: waveId, outcome: "success", alertTier: "tier1_critical",
      safeSummary: `Published release wave ${waveNumber}: ${selected.length} reports now visible to families, ${remainPendingCount} remaining unpublished`,
      afterSummary: `publicationId=${publicationId}`,
    });
    return { replayed: false, publicationId, waveId, waveNumber, releasedAt, publishedStudentIds: selected, remainPendingCount };
  },
});
