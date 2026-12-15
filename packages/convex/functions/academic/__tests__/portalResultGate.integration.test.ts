declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>> } }
import { convexTest } from "convex-test";
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../_generated/api";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import schema from "../../../schema";

const modules = import.meta.glob("../../../**/*.ts");
const root = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const parentIdentity = { subject: "portal-parent", tokenIdentifier: "https://school.test|portal-parent" };
const studentIdentity = { subject: "portal-student", tokenIdentifier: "https://school.test|portal-student" };
const adminIdentity = { subject: "portal-admin", tokenIdentifier: "https://school.test|portal-admin" };

async function fixture() {
  const t = convexTest(schema, mapped);
  const ids = await t.run(async ctx => {
    const now = 1;
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "portal-gate", status: "active", createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "portal-other", status: "active", createdAt: now, updatedAt: now });
    const adminId = await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin", email: "admin@gate.test", role: "admin", isSchoolAdmin: true, createdAt: now, updatedAt: now });
    const parentId = await ctx.db.insert("users", { schoolId, authId: parentIdentity.subject, authTokenIdentifier: parentIdentity.tokenIdentifier, name: "Parent", email: "parent@gate.test", role: "parent", createdAt: now, updatedAt: now });
    const studentUserId = await ctx.db.insert("users", { schoolId, authId: studentIdentity.subject, authTokenIdentifier: studentIdentity.tokenIdentifier, name: "Student", email: "student@gate.test", role: "student", createdAt: now, updatedAt: now });
    const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
    await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId: parentId, relationship: "Mother", isPrimaryContact: true, createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
    const classId = await ctx.db.insert("classes", { schoolId, name: "JSS 1", level: "Junior", createdAt: now, updatedAt: now });
    const nextClassId = await ctx.db.insert("classes", { schoolId, name: "JSS 2", level: "Junior", createdAt: now, updatedAt: now });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2025/26", startDate: 1, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const oldTermId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First", startDate: 2, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const recentTermId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Second", startDate: 3, endDate: Date.now() + 100000, isActive: false, createdAt: now, updatedAt: now });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Math", code: "MAT", createdAt: now, updatedAt: now });
    await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
    const studentId = await ctx.db.insert("students", { schoolId, classId, userId: studentUserId, familyId, admissionNumber: "STU-1", createdAt: now, updatedAt: now });
    await ctx.db.insert("studentSubjectSelections", { schoolId, studentId, classId, sessionId, subjectId, createdAt: now, updatedAt: now });
    await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, createdAt: now, updatedAt: now, updatedBy: adminId });
    const recordId = await ctx.db.insert("assessmentRecords", { schoolId, studentId, classId, sessionId, termId: oldTermId, subjectId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70, status: "draft", enteredBy: adminId, updatedBy: adminId, createdAt: now, updatedAt: now });
    const strangerId = await ctx.db.insert("users", { schoolId, authId: "stranger", authTokenIdentifier: "https://school.test|stranger", name: "Stranger", email: "stranger@gate.test", role: "parent", createdAt: now, updatedAt: now });
    const otherFamilyId = await ctx.db.insert("families", { schoolId, name: "Unrelated", createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
    await ctx.db.insert("familyMembers", { schoolId, familyId: otherFamilyId, parentUserId: strangerId, isPrimaryContact: true, createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
    return { schoolId, otherSchoolId, adminId, studentId, classId, nextClassId, sessionId, oldTermId, recentTermId, recordId, otherFamilyId };
  });
  const parent = t.withIdentity(parentIdentity);
  const student = t.withIdentity(studentIdentity);
  const admin = t.withIdentity(adminIdentity);
  const workspace = (termId = ids.oldTermId, historyLimit = 4) => parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: ids.studentId, sessionId: ids.sessionId, termId, historyLimit });
  const certify = async (studentId = ids.studentId, confirmation = "STU-1") => {
    const tuple = { studentId, classId: ids.classId, sessionId: ids.sessionId, termId: ids.oldTermId };
    const report = await admin.query(api.functions.academic.reportCards.getStudentReportCard, tuple);
    await admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, { ...tuple, reviewedKey: reportCardReviewKey(report), confirmation });
  };
  const release = async () => {
    await t.run(async ctx => {
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", ids.studentId).eq("sessionId", ids.sessionId).eq("termId", ids.oldTermId)).unique();
      if (!issued) throw new Error("Certification missing");
      const publicationId = await ctx.db.insert("classResultPublications", { schoolId: ids.schoolId, classId: ids.classId, sessionId: ids.sessionId, termId: ids.oldTermId, releasedAt: 1, releasedBy: ids.adminId, reviewKey: "fixture", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
      await ctx.db.insert("classResultPublicationStudents", { schoolId: ids.schoolId, publicationId, studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.oldTermId, classId: ids.classId, releasedAt: 1, issuedReportCardId: issued._id });
    });
  };
  return { t, ids, parent, student, admin, workspace, certify, release };
}

describe("family scheduled and revoked release gate", () => {
  const releases = api.functions.academic.resultPublication;
  const reportCards = api.functions.academic.reportCards;
  const confirmation = "I reviewed this roster and understand that releasing it makes these reports visible to families.";
  const revokeConfirmation = "I understand that revoking this release hides these reports from families and cancels unsent parent emails.";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("RESEND_API_KEY", "fake-token");
    vi.stubEnv("MELO_EMAIL_FROM", "Melo <notices@school.test>");
    vi.stubEnv("PORTAL_BASE_URL", "https://family.school.test");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "mock-accepted" }] })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function select(f: Awaited<ReturnType<typeof fixture>>) {
    const { schoolId, classId, sessionId, oldTermId: termId, studentId } = f.ids;
    const tuple = { schoolId, classId, sessionId, termId };
    const release = async (options: { mode?: "immediate" | "scheduled" | "cooldown"; scheduledFor?: number; notifyParents?: boolean } = {}) => {
      const { reviewKey } = await f.admin.query(releases.getClassReadiness, tuple);
      if (!reviewKey) throw new Error("Missing review key");
      return f.admin.mutation(releases.releaseClassResults, { ...tuple, confirmation, reviewedKey: reviewKey, ...options });
    };
    const list = () => f.parent.query(api.functions.portal.listSessionResults, {
      studentId, sessionId, resultKind: "end_of_term", paginationOpts: { cursor: null, numItems: 6 },
    });
    return { tuple, release, list };
  }

  it("keeps a scheduled release private and publishes its exact roster and notification when the job runs", async () => {
    const f = await fixture();
    const { tuple, release, list } = select(f);
    await f.certify();
    const scheduledFor = Date.now() + 30_000;
    const scheduled = await release({ mode: "scheduled", scheduledFor, notifyParents: true });
    expect(scheduled).toMatchObject({ status: "scheduled", scheduledFor, notifyParentsOnRelease: true,
      scheduledBy: f.ids.adminId, scheduledJobId: expect.any(String) });
    expect(await f.admin.query(releases.getClassReadiness, tuple)).toMatchObject({
      activePublication: { _id: scheduled._id, status: "scheduled", scheduledFor }, released: null, canRevokeRelease: true,
    });
    expect((await f.admin.query(releases.listReleasedClasses, { paginationOpts: { cursor: null, numItems: 8 } })).page)
      .toMatchObject([{ id: scheduled._id, status: "scheduled", scheduledFor }]);
    expect(await f.workspace()).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    expect((await list()).page).toEqual([]);
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").collect())).toEqual([]);
    expect(await f.t.run(ctx => ctx.db.query("commsCampaigns").collect())).toEqual([]);
    await f.t.mutation(internal.functions.academic.resultPublication.executeScheduledClassRelease, { publicationId: scheduled._id });
    expect((await f.t.run(ctx => ctx.db.get(scheduled._id)))?.status).toBe("scheduled");

    await vi.advanceTimersByTimeAsync(30_000);
    await f.t.finishInProgressScheduledFunctions();
    const released = await f.t.run(ctx => ctx.db.get(scheduled._id));
    expect(released).toMatchObject({ status: "released", releasedAt: scheduledFor, emailCampaignId: expect.any(String) });
    expect(released?.scheduledJobId).toBeUndefined();
    const { deliveries, audits } = await f.t.run(async ctx => ({
      deliveries: await ctx.db.query("commsDeliveries").collect(),
      audits: (await ctx.db.query("auditEvents").collect()).filter(row => row.targetId === scheduled._id),
    }));
    expect(deliveries).toMatchObject([{ campaignId: released?.emailCampaignId, recipientEmail: "parent@gate.test" }]);
    expect(audits).toMatchObject([
      { action: "result_release.schedule", alertTier: "tier1_critical" },
      { action: "result_release.publish", alertTier: "tier1_critical", actorKind: "system" },
    ]);
    expect(await f.workspace()).toMatchObject({ selectedResultState: "released", selectedReportCard: { revision: 1 }, history: [{ termId: tuple.termId }] });
    expect((await list()).page).toMatchObject([{ termId: tuple.termId }]);
  }, 15_000);

  it("hides a revoked legacy release from every family history path and permits a clean re-release", async () => {
    const f = await fixture();
    const { tuple, release, list } = select(f);
    await f.certify();
    await f.release();
    const original = await f.t.run(ctx => ctx.db.query("classResultPublications").unique());
    expect(original?.status).toBeUndefined();
    await f.admin.mutation(releases.revokeClassRelease, { ...tuple, reason: "Private recall reason", confirmation: revokeConfirmation });
    for (const viewer of [f.parent, f.student]) {
      const workspace = await viewer.query(api.functions.portal.getWorkspaceData, { sessionId: tuple.sessionId, termId: tuple.termId, studentId: f.ids.studentId });
      expect(workspace).toMatchObject({ selectedResultState: "revoked", selectedReportCard: null, history: [] });
      expect(JSON.stringify(workspace)).not.toContain("Private recall reason");
    }
    expect((await list()).page).toEqual([]);
    await release({ mode: "cooldown" });
    expect(await f.workspace()).toMatchObject({ selectedResultState: "revoked", selectedReportCard: null, history: [] });
    await f.admin.mutation(releases.cancelScheduledClassRelease, tuple);
    const current = await release();
    expect(current).toMatchObject({ status: "released", notifyParentsOnRelease: false });
    expect(current._id).not.toBe(original?._id);
    expect(await f.workspace()).toMatchObject({ selectedResultState: "released", selectedReportCard: { revision: 1 }, history: [{ termId: tuple.termId }] });
    expect((await list()).page).toMatchObject([{ termId: tuple.termId }]);
  }, 15_000);

  it("queues a post-release amendment only for that student's guardians", async () => {
    const f = await fixture();
    const { tuple, release } = select(f);
    const second = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", { schoolId: tuple.schoolId, authId: "another-pupil", role: "student",
        name: "Another pupil", email: "child@gate.test", createdAt: 1, updatedAt: 1 });
      const studentId = await ctx.db.insert("students", { schoolId: tuple.schoolId, classId: tuple.classId, userId,
        familyId: f.ids.otherFamilyId, admissionNumber: "STU-2", createdAt: 1, updatedAt: 1 });
      const record = await ctx.db.get(f.ids.recordId);
      if (!record) throw new Error("Missing assessment fixture");
      const { _id, _creationTime, ...marks } = record;
      await ctx.db.insert("assessmentRecords", { ...marks, studentId });
      await ctx.db.insert("studentSubjectSelections", { schoolId: tuple.schoolId, classId: tuple.classId, sessionId: tuple.sessionId, studentId,
        subjectId: marks.subjectId, createdAt: 1, updatedAt: 1 });
      return studentId;
    });
    await f.certify();
    await f.certify(second, "STU-2");
    const published = await release();
    await f.t.run(ctx => ctx.db.patch(f.ids.recordId, { ca1: 11, total: 71 }));
    const student = { ...tuple, studentId: f.ids.studentId };
    const state = await f.admin.query(reportCards.getStudentReportCardCertificationState, student);
    const amendment = await f.admin.mutation(reportCards.recertifyStudentReportCard, {
      ...student, expectedPublicationId: published._id, expectedIssuedReportCardId: state.issued!.id,
      liveReviewedKey: state.liveReviewedKey!, acknowledgeFamilyVisibility: true, notifyParents: true,
      confirmation: "STU-1", reason: "Corrected this student's assessment score",
    });
    expect(amendment).toMatchObject({ revision: 2, updatedPublishedRelease: true, emailCampaignId: expect.any(String) });
    const data = await f.t.run(async ctx => ({
      campaign: await ctx.db.query("commsCampaigns").unique(), deliveries: await ctx.db.query("commsDeliveries").collect(),
    }));
    expect(data.campaign).toMatchObject({ _id: amendment.emailCampaignId, triggerKind: "result_amendment",
      sourceType: "classResultPublications", sourceId: String(published._id) });
    expect(data.deliveries).toMatchObject([{ recipientEmail: "parent@gate.test" }]);
    expect((await f.workspace()).selectedReportCard?.revision).toBe(2);
  });
});

const publicationApi = api.functions.academic.resultPublication;

async function releaseWithExcludedStudent() {
  const f = await fixture();
  const tuple = { schoolId: f.ids.schoolId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId };
  const peer = await f.t.run(async ctx => {
    const userId = await ctx.db.insert("users", { schoolId: tuple.schoolId, authId: "released-peer",
      authTokenIdentifier: "https://school.test|released-peer", name: "Classmate", email: "released-peer@test.invalid",
      role: "student", createdAt: 1, updatedAt: 1 });
    const studentId = await ctx.db.insert("students", { schoolId: tuple.schoolId, userId, classId: tuple.classId,
      admissionNumber: "PEER", createdAt: 1, updatedAt: 1 });
    const record = (await ctx.db.get(f.ids.recordId))!;
    await ctx.db.insert("studentSubjectSelections", { schoolId: tuple.schoolId, studentId, classId: tuple.classId,
      sessionId: tuple.sessionId, subjectId: record.subjectId, createdAt: 1, updatedAt: 1 });
    const { _id, _creationTime, ...scores } = record;
    await ctx.db.insert("assessmentRecords", { ...scores, studentId });
    return studentId;
  });
  await f.certify(peer, "PEER");
  await f.admin.mutation(publicationApi.excludeStudent, {
    ...tuple, studentId: f.ids.studentId, reason: "Outstanding school fees",
  });
  const readiness = await f.admin.query(publicationApi.getClassReadiness, tuple);
  const exclusionId = readiness.rows.find(row => row.studentId === f.ids.studentId)?.activeExclusionId;
  if (!exclusionId || !readiness.reviewKey) throw new Error("Expected a reviewed exclusion");
  const publication = await f.admin.mutation(publicationApi.releaseClassResults, {
    ...tuple, reviewedKey: readiness.reviewKey,
    confirmation: "I reviewed this roster and understand that releasing it makes these reports visible to families.",
  });
  const peerWorkspace = () => f.t.withIdentity({ subject: "released-peer", tokenIdentifier: "https://school.test|released-peer" })
    .query(api.functions.portal.getWorkspaceData, { studentId: peer, sessionId: tuple.sessionId, termId: tuple.termId });
  return { ...f, tuple, publication, reviewArgs: { ...tuple, exclusionId }, peerWorkspace };
}

// Release access is separate from billing and never depends on a provider callback.
describe("individual release after class publication", () => {
  it.each([true, false])("unlocks the pinned report for the student and linked parent (portal update: %s)", async notifyFamily => {
    const f = await releaseWithExcludedStudent();
    const before = await f.peerWorkspace();
    expect(before.selectedResultState).toBe("released");
    expect((await f.workspace()).selectedReportCard).toBeNull();
    expect(await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs)).toMatchObject({
      unavailableReason: "Certify this student's report card before releasing it.",
    });
    await f.certify();
    expect((await f.workspace()).selectedReportCard).toBeNull();
    await f.t.run(async ctx => {
      await ctx.db.patch(f.tuple.termId, { isActive: false });
      await ctx.db.patch(f.ids.recentTermId, { isActive: true });
    });
    const review = await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs);
    if (!review.reviewedKey) throw new Error("Expected a certified report ready to release");
    const args = { ...f.reviewArgs, reviewedKey: review.reviewedKey, reason: "  Payment confirmed by the bursar  ", notifyFamily, confirmation: true };
    const releasedAt = await f.admin.mutation(publicationApi.releaseExcludedStudent, args);
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, args)).rejects.toThrow("already has a release");
    const parentView = await f.workspace();
    expect(parentView.selectedResultState).toBe("released");
    expect(parentView.selectedReportCard?.summary.totalScore).toBe(70);
    const selection = { studentId: f.ids.studentId, sessionId: f.tuple.sessionId, termId: f.tuple.termId };
    const studentView = await f.student.query(api.functions.portal.getWorkspaceData, selection);
    expect(studentView.selectedReportCard).toEqual(parentView.selectedReportCard);
    const currentTerm = await f.workspace(f.ids.recentTermId);
    expect(currentTerm.selectedReportCard).toBeNull();
    expect(currentTerm.history).toEqual([expect.objectContaining({ termId: f.tuple.termId })]);
    const reportNotices = currentTerm.notifications.filter(n => n.id.startsWith("report-available-"));
    expect(reportNotices).toHaveLength(notifyFamily ? 1 : 0);
    if (notifyFamily) expect(reportNotices[0]).toMatchObject({ title: "Report card is available", href: parentView.history[0].href });
    expect(JSON.stringify(currentTerm)).not.toMatch(/school fees|bursar|payment confirmed/i);
    await expect(f.t.withIdentity({ subject: "stranger", tokenIdentifier: "https://school.test|stranger" })
      .query(api.functions.portal.getWorkspaceData, selection)).rejects.toThrow();
    expect(await f.peerWorkspace()).toMatchObject({ selectedReportCard: before.selectedReportCard, history: before.history });
    const frozen = await f.admin.query(publicationApi.getClassReadiness, f.tuple);
    expect(frozen).toMatchObject({ released: f.publication, eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
    expect(frozen.rows.find(row => row.studentId === f.ids.studentId)).toMatchObject({
      status: "excluded", reason: "Outstanding school fees", individuallyReleasedAt: releasedAt,
    });
    const saved = await f.t.run(async ctx => ({
      exclusion: await ctx.db.get(f.reviewArgs.exclusionId),
      inclusions: await ctx.db.query("classResultPublicationStudents").collect(),
      audits: await ctx.db.query("auditEvents").collect(),
    }));
    expect(saved.exclusion).not.toHaveProperty("restoredAt");
    expect(saved.inclusions).toHaveLength(2);
    expect(saved.inclusions.find(row => row.studentId === f.ids.studentId)?.individualRelease).toEqual({
      exclusionId: f.reviewArgs.exclusionId, releasedBy: f.ids.adminId, reason: "Payment confirmed by the bursar", notifyFamily,
    });
    const releaseAudits = saved.audits.filter(event => event.action === "result_release.publish_student");
    expect(releaseAudits).toHaveLength(1);
    expect(releaseAudits[0].alertTier).toBeUndefined();
  });

  it("keeps a stale excluded report private through re-certification and follows recall and re-release", async () => {
    const f = await releaseWithExcludedStudent();
    const cards = api.functions.academic.reportCards;
    const selection = { ...f.tuple, studentId: f.ids.studentId };
    await f.certify();
    const firstReview = await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs);
    if (!firstReview.reviewedKey) throw new Error("Expected a current report before edits");
    const releaseArgs = { ...f.reviewArgs, reviewedKey: firstReview.reviewedKey, reason: "Payment confirmed by the bursar", confirmation: true, notifyFamily: true };
    await f.admin.mutation(cards.saveStudentReportCardComments, { schoolId: f.tuple.schoolId,
      sessionId: f.tuple.sessionId, termId: f.tuple.termId, studentId: f.ids.studentId,
      classTeacherComment: null, headTeacherComment: "Ready for the next term." });
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, releaseArgs)).rejects.toThrow("Re-certify");
    const state = await f.admin.query(cards.getStudentReportCardCertificationState, selection);
    expect(state).toMatchObject({ canRecertify: true, requiresFamilyVisibilityAck: false, publication: { isIncluded: false } });
    if (!state.issued || !state.liveReviewedKey) throw new Error("Expected re-certification details");
    const correction = { ...selection, expectedPublicationId: f.publication._id, expectedIssuedReportCardId: state.issued.id,
      liveReviewedKey: state.liveReviewedKey, confirmation: "STU-1", reason: "Updated the report comment" };
    await expect(f.admin.mutation(cards.recertifyStudentReportCard, { ...correction, notifyParents: true })).rejects.toThrow("not included");
    expect(await f.admin.mutation(cards.recertifyStudentReportCard, correction)).toMatchObject({ revision: 2, updatedPublishedRelease: false });
    expect((await f.workspace()).selectedReportCard).toBeNull();
    const freshReview = await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs);
    if (!freshReview.reviewedKey) throw new Error("Expected the re-certified report to be ready");
    await f.admin.mutation(publicationApi.releaseExcludedStudent, { ...releaseArgs, reviewedKey: freshReview.reviewedKey });
    expect((await f.workspace()).selectedReportCard).toMatchObject({ revision: 2, headTeacherComment: "Ready for the next term." });
    await f.admin.mutation(publicationApi.revokeClassRelease, { ...f.tuple,
      reason: "Recall the class for review", confirmation: "I understand that revoking this release hides these reports from families and cancels unsent parent emails." });
    const revoked = await f.workspace();
    expect(revoked).toMatchObject({ selectedResultState: "revoked", selectedReportCard: null, history: [] });
    expect(revoked.notifications.some(n => n.id.startsWith("report-available-"))).toBe(false);
    const readiness = await f.admin.query(publicationApi.getClassReadiness, f.tuple);
    if (!readiness.reviewKey) throw new Error("Expected class re-release review");
    await f.admin.mutation(publicationApi.releaseClassResults, { ...f.tuple, reviewedKey: readiness.reviewKey,
      confirmation: "I reviewed this roster and understand that releasing it makes these reports visible to families." });
    expect((await f.workspace()).selectedReportCard).toBeNull();
    expect((await f.peerWorkspace()).selectedResultState).toBe("released");
    const nextReview = await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs);
    if (!nextReview.reviewedKey) throw new Error("Expected a review on the new class release");
    await f.admin.mutation(publicationApi.releaseExcludedStudent, { ...releaseArgs, reviewedKey: nextReview.reviewedKey });
    expect((await f.workspace()).selectedReportCard?.revision).toBe(2);
  });

  it("rejects unauthorized, unconfirmed, stale or paused release requests without changing access", async () => {
    const f = await releaseWithExcludedStudent();
    await f.certify();
    const review = await f.admin.query(publicationApi.getIndividualReleaseReview, f.reviewArgs);
    if (!review.reviewedKey) throw new Error("Expected an individual release review");
    const args = { ...f.reviewArgs, reviewedKey: review.reviewedKey, reason: "Payment confirmed by the bursar", confirmation: true, notifyFamily: true };
    await expect(f.parent.query(publicationApi.getIndividualReleaseReview, f.reviewArgs)).rejects.toThrow();
    await expect(f.parent.mutation(publicationApi.releaseExcludedStudent, args)).rejects.toThrow();
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, { ...args, schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, { ...args, confirmation: false })).rejects.toThrow("Confirm");
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, { ...args, reason: "Paid" })).rejects.toThrow("specific reason");
    await f.t.run(ctx => ctx.db.patch(f.reviewArgs.exclusionId, { reason: "Corrected original exclusion reason" }));
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, args)).rejects.toThrow("changed");
    await f.admin.mutation(publicationApi.setReleasesPaused, { schoolId: f.ids.schoolId, reason: "Pause for manual review", releasesPaused: true });
    await expect(f.admin.mutation(publicationApi.releaseExcludedStudent, args)).rejects.toThrow("paused");
    expect((await f.workspace()).selectedReportCard).toBeNull();
    expect((await f.peerWorkspace()).selectedResultState).toBe("released");
  });
});

describe("family graded release gate", () => {
  it("only exposes the active revision when the frozen inclusion points to it", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    expect((await f.workspace()).selectedReportCard?.revision).toBe(1);
    const { inclusionId, revisionId } = await f.t.run(async ctx => {
      const first = await ctx.db.query("issuedReportCards").first();
      const inclusion = await ctx.db.query("classResultPublicationStudents").first();
      if (!first || !inclusion) throw new Error("Missing released report");
      const { _id, _creationTime, ...snapshot } = first;
      const revisionId = await ctx.db.insert("issuedReportCards", {
        ...snapshot, revision: 2, supersedesReportCardId: _id, amendmentReason: "Private amendment reason",
        report: { ...snapshot.report, classTeacherComment: "Updated comment" },
      });
      // Until these pointers are updated, the replacement must not appear.
      return { inclusionId: inclusion._id, revisionId };
    });
    expect((await f.workspace()).selectedReportCard).toBeNull(); // Two active tips.
    const originalId = await f.t.run(async ctx => {
      const revised = await ctx.db.get(revisionId);
      if (!revised?.supersedesReportCardId) throw new Error("Missing revision parent");
      const originalId = revised.supersedesReportCardId;
      await ctx.db.patch(originalId, { supersededByReportCardId: revisionId });
      return originalId;
    });
    expect((await f.workspace()).selectedReportCard).toBeNull(); // Still pinned to the original.
    await f.t.run(ctx => ctx.db.patch(inclusionId, {
      issuedReportCardId: revisionId, originalIssuedReportCardId: originalId, amendmentCount: 1,
    }));
    const revised = await f.workspace();
    expect(revised.selectedReportCard).toMatchObject({ revision: 2, classTeacherComment: "Updated comment" });
    expect(JSON.stringify(revised)).not.toContain("Private amendment reason");

    await f.t.run(ctx => ctx.db.patch(revisionId, { supersedesReportCardId: undefined }));
    expect((await f.workspace()).selectedReportCard).toBeNull(); // Mismatched reverse pointer.
    await f.t.run(ctx => ctx.db.patch(revisionId, { supersedesReportCardId: originalId, supersededByReportCardId: originalId }));
    expect((await f.workspace()).selectedReportCard).toBeNull(); // No active tip.
    await f.t.run(ctx => ctx.db.patch(revisionId, { supersededByReportCardId: undefined, schoolId: f.ids.otherSchoolId }));
    expect((await f.workspace()).selectedReportCard).toBeNull();
    await f.t.run(ctx => ctx.db.patch(revisionId, { schoolId: f.ids.schoolId, classId: f.ids.nextClassId }));
    expect((await f.workspace()).selectedReportCard).toBeNull();
  });

  it("shows an admin-amended report immediately without exposing its private reason or changing the frozen release", async () => {
    const f = await fixture();
    const reports = api.functions.academic.reportCards;
    const releases = api.functions.academic.resultPublication;
    const { schoolId, studentId, classId, sessionId, oldTermId: termId } = f.ids;
    const tuple = { schoolId, classId, sessionId, termId };
    const args = { ...tuple, studentId };
    const saveComment = (classTeacherComment: string) => f.admin.mutation(reports.saveStudentReportCardComments, {
      schoolId, studentId, sessionId, termId, classTeacherComment,
    });
    const prepareReplacement = async () => {
      const state = await f.admin.query(reports.getStudentReportCardCertificationState, args);
      if (!state.issued || !state.liveReviewedKey) throw new Error("Missing reviewed replacement");
      return { ...args, expectedIssuedReportCardId: state.issued.id, liveReviewedKey: state.liveReviewedKey,
        expectedPublicationId: state.publication?.publicationId ?? null, confirmation: "STU-1",
        reason: "Private amendment reason for the staff record" };
    };
    await f.certify();
    await saveComment("Comment verified before release");
    const original = await f.admin.mutation(reports.recertifyStudentReportCard, await prepareReplacement());
    expect(original.revision).toBe(2);
    expect((await f.workspace()).selectedReportCard).toBeNull();
    const ready = await f.admin.query(releases.getClassReadiness, tuple);
    const publication = await f.admin.mutation(releases.releaseClassResults, { ...tuple, reviewedKey: ready.reviewKey!,
      confirmation: "I reviewed this roster and understand that releasing it makes these reports visible to families." });
    expect((await f.workspace()).selectedReportCard).toMatchObject({ revision: 2, classTeacherComment: "Comment verified before release" });
    const originalInclusion = await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").unique());
    if (!originalInclusion) throw new Error("Missing frozen inclusion");

    for (const [count, comment] of ["First amended comment", "Second amended comment"].entries()) {
      await saveComment(comment);
      const reviewed = await prepareReplacement();
      await expect(f.admin.mutation(reports.recertifyStudentReportCard, reviewed)).rejects.toThrow("visible to families");
      expect((await f.workspace()).selectedReportCard?.revision).toBe(count + 2);
      const amended = await f.admin.mutation(reports.recertifyStudentReportCard, { ...reviewed, acknowledgeFamilyVisibility: true });
      expect(amended).toMatchObject({ revision: count + 3, updatedPublishedRelease: true });
      expect(await f.t.run(ctx => ctx.db.get(originalInclusion._id))).toEqual({ ...originalInclusion,
        issuedReportCardId: amended.issuedReportCardId, originalIssuedReportCardId: original.issuedReportCardId, amendmentCount: count + 1 });
      expect(await f.t.run(ctx => ctx.db.get(publication._id))).toEqual(publication);
      const familyCopy = await f.workspace();
      expect(familyCopy.selectedReportCard).toMatchObject({ revision: count + 3, classTeacherComment: comment, certifiedAt: amended.issuedAt });
      expect(JSON.stringify(familyCopy)).not.toMatch(/amendmentReason|Private amendment reason/);
      expect(await f.admin.query(releases.getClassReadiness, tuple)).toMatchObject({ ready: false, reviewKey: null,
        certifiedCount: 1, eligibleCount: 1, excludedCount: 0, released: { releasedAt: publication.releasedAt, releasedByName: "Admin" },
        rows: [{ status: "certified", issuedRevision: count + 3, amendmentCount: count + 1,
          amendedAt: amended.issuedAt, liveDrift: "current", changedAreas: [] }] });
    }
    const events = await f.t.run(ctx => ctx.db.query("auditEvents").collect());
    expect(events.filter(event => event.action === "report_card.recertify")).toHaveLength(1);
    const amendments = events.filter(event => event.action === "result_release.amend_report");
    expect(amendments).toHaveLength(2);
    expect(amendments[0]).toMatchObject({ alertTier: "tier1_critical",
      beforeSummary: `issuedReportCardId=${original.issuedReportCardId} revision=2`,
      afterSummary: expect.stringMatching(/issuedReportCardId=.* revision=3/) });
    expect(JSON.stringify(amendments)).not.toContain("Private amendment reason");
  });

  it("keeps an earlier issued history intact and a frozen future policy withheld after restore", async () => {
    const f = await fixture(); await f.certify(); await f.release();
    const earlier = await f.workspace();
    const issuedBefore = await f.t.run(ctx => ctx.db.query("issuedReportCards").collect());
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, { studentId: f.ids.studentId });
    const { archivedAt, peerId } = await f.t.run(async ctx => {
      const student = (await ctx.db.get(f.ids.studentId))!;
      if (student.archivedAt === undefined) throw new Error("Missing archive event");
      await ctx.db.patch(f.ids.oldTermId, { isActive: false });
      await ctx.db.patch(f.ids.recentTermId, { isActive: true, startDate: student.archivedAt + 1, endDate: student.archivedAt + 100000 });
      const record = (await ctx.db.get(f.ids.recordId))!;
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "included-peer", name: "Included peer",
        email: "included-peer@test.invalid", role: "student", createdAt: 1, updatedAt: 1 });
      const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId, userId, classId: f.ids.classId,
        admissionNumber: "PEER", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: record.subjectId, createdAt: 1, updatedAt: 1 });
      const { _id: _recordId, _creationTime: _recordTime, ...assessment } = record;
      await ctx.db.insert("assessmentRecords", { ...assessment, studentId, termId: f.ids.recentTermId });
      return { archivedAt: student.archivedAt, peerId: studentId };
    });
    const tuple = { schoolId: f.ids.schoolId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.recentTermId };
    const peerArgs = { ...tuple, studentId: peerId };
    const preview = await f.admin.query(api.functions.academic.reportCards.getStudentReportCard, peerArgs);
    await f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, {
      ...peerArgs, reviewedKey: reportCardReviewKey(preview), confirmation: "PEER",
    });
    const ready = await f.admin.query(api.functions.academic.resultPublication.getClassReadiness, tuple);
    expect(ready).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1 });
    const release = await f.admin.mutation(api.functions.academic.resultPublication.releaseClassResults, { ...tuple,
      reviewedKey: ready.reviewKey!, confirmation: "I reviewed this roster and understand that releasing it makes these reports visible to families." });
    await f.admin.mutation(api.functions.academic.studentEnrollment.restoreStudent, { studentId: f.ids.studentId });
    const restoredEarlier = await f.workspace();
    expect(restoredEarlier.selectedReportCard).toEqual(earlier.selectedReportCard);
    expect(restoredEarlier.history).toEqual(earlier.history);
    expect(await f.t.run(ctx => ctx.db.get(issuedBefore[0]._id))).toEqual(issuedBefore[0]);
    const withheld = await f.workspace(f.ids.recentTermId);
    expect(withheld).toMatchObject({ selectedResultState: "no_eligible_record", selectedReportCard: null });
    const frozen = await f.admin.query(api.functions.academic.resultPublication.getClassReadiness, tuple);
    expect(frozen.rows.find(r => r.studentId === f.ids.studentId)).toMatchObject({ status: "excluded",
      exclusionSource: "archived_before_term", approvedByName: null, archivedAt, termStartDate: archivedAt + 1 });
    // A policy cannot claim a different publication or freeze time as authoritative history.
    const exclusion = (await f.t.run(ctx => ctx.db.query("classResultExclusions").unique()))!;
    await f.t.run(ctx => ctx.db.patch(exclusion._id, { frozenAt: release.releasedAt + 1 }));
    await expect(f.admin.query(api.functions.academic.resultPublication.getClassReadiness, tuple)).rejects.toThrow("Frozen roster");
    expect(await f.workspace(f.ids.recentTermId)).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null });
  });
  it("blocks a suspended pupil in new release readiness while the certified copy stays private", async () => {
    const f = await fixture();
    await f.certify();
    const admin = f.t.withIdentity(adminIdentity);
    await admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, { studentId: f.ids.studentId, action: "suspend", expectedRevision: 0, operationKey: "before-release", reason: "Temporary departure" });
    const readiness = await admin.query(api.functions.academic.resultPublication.getClassReadiness, { classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId });
    expect(readiness.rows).toContainEqual(expect.objectContaining({ studentId: f.ids.studentId, status: "blocked", reasonCode: "enrollment_status" }));
    expect((await f.workspace()).selectedReportCard).toBeNull();
  });

  it("keeps released history on suspension and reviewed return without exposing drafts or current learning", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    const before = (await f.workspace()).selectedReportCard;
    const evidence = await f.t.run(async ctx => ({
      issued: await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique(),
      record: await ctx.db.get(f.ids.recordId),
    }));
    const admin = f.t.withIdentity(adminIdentity);
    await admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId: f.ids.studentId, action: "suspend", expectedRevision: 0, operationKey: "portal-suspend", reason: "Temporary departure",
    });
    const suspended = await f.workspace();
    expect(suspended.selectedStudent?.enrollmentState).toBe("historical");
    expect(suspended.selectedReportCard).toEqual(before);
    expect(suspended.history).toHaveLength(1);
    expect(await f.parent.query(api.functions.portal.canAccessPortal, {})).toBe(true);
    expect((await f.workspace(f.ids.recentTermId)).selectedReportCard).toBeNull();
    await expect(f.student.query(api.functions.academic.lessonKnowledgePortal.getPortalTopicIndexData, { studentId: f.ids.studentId })).rejects.toThrow("Active enrollment");
    await admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId: f.ids.studentId, action: "reinstate", expectedRevision: 1, operationKey: "portal-return", reason: "Placement reviewed",
      placement: { confirmed: true, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, subjectIds: [] },
    });
    expect((await f.workspace()).selectedReportCard).toEqual(before);
    expect((await f.workspace(f.ids.recentTermId)).selectedReportCard).toBeNull();
    expect(await f.t.run(async ctx => ({
      issued: await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique(),
      record: await ctx.db.get(f.ids.recordId),
    }))).toEqual(evidence);
  });

  it("pages sessions by descending academic date despite older-year backfills and preserves authorization", async () => {
    const f = await fixture();
    const foreign = await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.sessionId, { startDate: Date.UTC(2025, 8, 1) });
      await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "2026/27", startDate: Date.UTC(2026, 8, 1), endDate: Date.UTC(2027, 7, 31), isActive: false, createdAt: 1, updatedAt: 1 });
      // Older sessions are inserted after the newer academic dates, as in a history backfill.
      for (let i = 0; i < 40; i++) await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: `Earlier ${i}`, startDate: Date.UTC(2024 - i, 8, 1), endDate: Date.UTC(2025 - i, 7, 31), isActive: false, isArchived: true, createdAt: i, updatedAt: i });
      return ctx.db.insert("academicSessions", { schoolId: f.ids.otherSchoolId, name: "Foreign", startDate: Date.UTC(2028, 8, 1), endDate: Date.UTC(2029, 7, 31), isActive: false, createdAt: 1, updatedAt: 1 });
    });
    const seen = [];
    let cursor: string | null = null;
    for (let i = 0; i < 4; i++) {
      const page: FunctionReturnType<typeof api.functions.portal.listResultSessions> = await f.parent.query(api.functions.portal.listResultSessions, { studentId: f.ids.studentId, paginationOpts: { numItems: 20, cursor } });
      expect(page.page.length).toBeLessThanOrEqual(20);
      if (i === 0) {
        expect(page.page[0]).toMatchObject({ name: "2026/27" });
        expect(page.isDone).toBe(false);
      }
      seen.push(...page.page);
      if (page.isDone) break;
      expect(page.continueCursor).not.toBe(cursor);
      cursor = page.continueCursor;
    }
    expect(seen.map(row => row.name)).toEqual(["2026/27", "2025/26", ...Array.from({ length: 40 }, (_, i) => `Earlier ${i}`)]);
    expect(seen.some(row => row.sessionId === foreign)).toBe(false);
    const args = { studentId: f.ids.studentId, sessionId: foreign, resultKind: "end_of_term" as const, paginationOpts: { numItems: 6, cursor: null } };
    await expect(f.parent.query(api.functions.portal.listSessionResults, args)).rejects.toThrow("Invalid session");
    const stranger = f.t.withIdentity({ subject: "stranger", tokenIdentifier: "https://school.test|stranger" });
    await expect(stranger.query(api.functions.portal.listResultSessions, { studentId: f.ids.studentId, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow();
    await expect(stranger.query(api.functions.portal.listSessionResults, { ...args, sessionId: f.ids.sessionId })).rejects.toThrow();
  });
  it("continues empty unpublished pages but never exposes ambiguous tuples", async () => {
    const f = await fixture(); await f.certify(); await f.release();
    await f.t.run(async ctx => { for (let i = 0; i < 14; i++) await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, name: `Withheld ${i}`, startDate: i, endDate: i + 1, isActive: false, createdAt: i, updatedAt: i }); });
    const args = { studentId: f.ids.studentId, sessionId: f.ids.sessionId, resultKind: "end_of_term" as const, paginationOpts: { numItems: 6, cursor: null } };
    const first = await f.parent.query(api.functions.portal.listSessionResults, args);
    expect(first.page).toEqual([]); expect(first.isDone).toBe(false);
    await f.t.run(async ctx => {
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique();
      if (!issued) throw new Error("Fixture card missing");
      await ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, issuedAt: 1, issuedBy: f.ids.adminId, report: { ...issued.report, classId: f.ids.nextClassId } });
    });
    let cursor: string | null = first.continueCursor;
    for (let i = 0; i < 5; i++) {
      const page: FunctionReturnType<typeof api.functions.portal.listSessionResults> = await f.parent.query(api.functions.portal.listSessionResults, { ...args, paginationOpts: { numItems: 6, cursor } });
      expect(page.page).toEqual([]);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
  });
  it("dispatches by family: a narrative period cannot borrow a frozen graded release", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    expect((await f.workspace()).selectedReportCard).not.toBeNull();
    // Simulate legacy conflicting configuration. A narrative mode must never
    // expose the graded frozen copy even if its inclusion remains in storage.
    await f.t.run(ctx => ctx.db.insert("classSessionReportModes", {
      schoolId: f.ids.schoolId, classId: f.ids.classId, sessionId: f.ids.sessionId,
      mode: "narrative", updatedAt: 2, updatedBy: f.ids.adminId,
    }));
    const hidden = await f.workspace();
    expect(hidden).toMatchObject({ selectedReportMode: "narrative", selectedResultState: "withheld",
      selectedReportCard: null, selectedNarrativeReport: null, history: [] });
    expect(JSON.stringify(hidden)).not.toContain("totalScore");
  });

  it("returns only an issued narrative snapshot after promotion, with numeric evidence still private", async () => {
    const f = await fixture();
    await f.t.run(async ctx => {
      await ctx.db.insert("classSessionReportModes", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, mode: "narrative", updatedAt: 2, updatedBy: f.ids.adminId });
      await ctx.db.insert("assessmentRecords", { schoolId: f.ids.schoolId, studentId: f.ids.studentId,
        classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.recentTermId,
        subjectId: (await ctx.db.query("subjects").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).first())!._id,
        ca1: 10, ca2: 10, ca3: 10, examRawScore: 40, examScaledScore: 40,
        total: 70, gradeLetter: "A", remark: "Private numeric", examInputModeSnapshot: "raw_70",
        examRawMaxSnapshot: 70, status: "draft", enteredBy: f.ids.adminId, updatedBy: f.ids.adminId,
        createdAt: 1, updatedAt: 1 });
    });
    const args = { studentId: f.ids.studentId, sessionId: f.ids.sessionId, termId: f.ids.recentTermId };
    const unpublished = await f.parent.query(api.functions.portal.getWorkspaceData, args);
    expect(unpublished).toMatchObject({ selectedReportMode: "narrative", selectedReportCard: null,
      selectedNarrativeReport: null, history: [] });
    await f.t.run(async ctx => {
      const subject = (await ctx.db.query("subjects").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).first())!;
      await ctx.db.insert("issuedNarrativeReports", { schoolId: f.ids.schoolId, studentId: f.ids.studentId,
        classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.recentTermId,
        issuedAt: 3, issuedBy: f.ids.adminId,
        snapshot: { schoolName: "School", studentName: "Student", admissionNumber: "STU-1",
          className: "JSS 1", sessionName: "2025/26", termName: "Second",
          subjects: [{ subjectId: subject._id, name: "Math", order: 0, comment: "Issued comment" }] } });
      await ctx.db.patch(f.ids.studentId, { classId: f.ids.nextClassId });
      await ctx.db.insert("studentPromotions", { schoolId: f.ids.schoolId, studentId: f.ids.studentId,
        fromClassId: f.ids.classId, toClassId: f.ids.nextClassId, fromSessionId: f.ids.sessionId,
        toSessionId: f.ids.sessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0,
        batchKey: "joint", createdAt: 3, createdBy: f.ids.adminId });
    });
    const issued = await f.parent.query(api.functions.portal.getWorkspaceData, args);
    expect(issued.selectedNarrativeReport?.snapshot.subjects[0].comment).toBe("Issued comment");
    expect(issued.selectedReportCard).toBeNull();
    expect(issued.history).toMatchObject([{ mode: "narrative", issued: true, classId: f.ids.classId }]);
    expect(JSON.stringify(issued)).not.toContain("Private numeric");
    const billingContext = await f.parent.query(api.functions.portal.getWorkspaceData, { ...args, omitAcademicContent: true });
    expect(billingContext).toEqual({ ...issued, selectedResultState: null, selectedReportMode: null,
      selectedReportCard: null, selectedReportNeedsReview: false, selectedNarrativeReport: null, history: [], notifications: [] });
  });
  it("shows upcoming school events beyond 256 past events without leaking another school's events", async () => {
    const f = await fixture();
    const now = Date.now();
    const upcomingIds = await f.t.run(async ctx => {
      const event = (schoolId: typeof f.ids.schoolId, title: string, startDate: number, isArchived = false) => ({
        schoolId, title, startDate, endDate: startDate + 1_000, isAllDay: false,
        isArchived, createdAt: 1, updatedAt: 1, updatedBy: f.ids.adminId,
      });
      for (let i = 0; i < 270; i++) {
        await ctx.db.insert("schoolEvents", event(f.ids.schoolId, `Past ${i}`, now - 10_000 - i));
      }
      await ctx.db.insert("schoolEvents", event(f.ids.schoolId, "Archived", now + 1_000, true));
      await ctx.db.insert("schoolEvents", event(f.ids.otherSchoolId, "Other school", now + 1_500));
      const first = await ctx.db.insert("schoolEvents", event(f.ids.schoolId, "School open day", now + 2_000));
      const second = await ctx.db.insert("schoolEvents", event(f.ids.schoolId, "Family meeting", now + 3_000));
      return [first, second];
    });
    const result = await f.parent.query(api.functions.portal.getWorkspaceData, {
      studentId: f.ids.studentId, now,
    });
    expect(result.selectedReportCard).toBeNull();
    expect(result.history).toEqual([]);
    expect(result.notifications.filter(notice => notice.id.startsWith("event-")).map(notice => notice.id))
      .toEqual(upcomingIds.map(id => `event-${id}`));
    expect(JSON.stringify(result.notifications)).not.toMatch(/Archived|Other school|Past 269/);
    const eventArgs = { studentId: f.ids.studentId, now };
    const events = api.functions.portal.listUpcomingEvents;
    expect(await f.parent.query(events, eventArgs)).toEqual(result.notifications.filter(notice => notice.id.startsWith("event-")));
    expect(await f.parent.query(events, { ...eventArgs, now: now + 2_500 })).toMatchObject([{ id: `event-${upcomingIds[1]}` }]);
    await expect(f.parent.query(events, { ...eventArgs, now: -1 })).rejects.toThrow("Invalid current time");
    await expect(f.t.withIdentity({ subject: "stranger", tokenIdentifier: "https://school.test|stranger" })
      .query(events, eventArgs)).rejects.toThrow("Student record not found");
    await f.t.run(ctx => ctx.db.patch(f.ids.studentId, { enrollmentStatus: "withdrawn" }));
    expect(await f.parent.query(events, eventArgs)).toEqual([]);
  });

  it("finds a live school event after more than 64 archived future events", async () => {
    const f = await fixture();
    const now = Date.now();
    const liveId = await f.t.run(async ctx => {
      const event = (schoolId: typeof f.ids.schoolId, title: string, startDate: number, isArchived = false) => ({
        schoolId, title, startDate, endDate: startDate + 1_000, isAllDay: false,
        isArchived, createdAt: 1, updatedAt: 1, updatedBy: f.ids.adminId,
      });
      for (let i = 0; i < 75; i++) {
        await ctx.db.insert("schoolEvents", event(f.ids.schoolId, `Archived ${i}`, now + 1_000 + i, true));
      }
      await ctx.db.insert("schoolEvents", event(f.ids.otherSchoolId, "Foreign event", now + 1_100));
      return ctx.db.insert("schoolEvents", event(f.ids.schoolId, "Open day", now + 2_000));
    });
    const result = await f.parent.query(api.functions.portal.getWorkspaceData, {
      studentId: f.ids.studentId, now,
    });
    expect(result.selectedReportCard).toBeNull();
    expect(result.notifications.filter(notice => notice.id.startsWith("event-")).map(notice => notice.id))
      .toEqual([`event-${liveId}`]);
    expect(JSON.stringify(result.notifications)).not.toMatch(/Archived|Foreign event/);
  });

  it("keeps legacy no-now requests callable without event notices or draft results", async () => {
    const f = await fixture();
    const now = Date.now();
    const eventId = await f.t.run(async ctx => {
      return ctx.db.insert("schoolEvents", {
        schoolId: f.ids.schoolId, title: "Upcoming open day", startDate: now + 10_000,
        endDate: now + 11_000, isAllDay: false, createdAt: 1, updatedAt: 1,
        updatedBy: f.ids.adminId,
      });
    });
    const legacyArgs = { studentId: f.ids.studentId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId };
    const withheld = await f.parent.query(api.functions.portal.getWorkspaceData, legacyArgs);
    expect(withheld).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    expect(withheld.notifications.some(notice => notice.id.startsWith("event-"))).toBe(false);
    await f.certify();
    await f.release();
    const [legacy, current] = await Promise.all([
      f.parent.query(api.functions.portal.getWorkspaceData, legacyArgs),
      f.parent.query(api.functions.portal.getWorkspaceData, { ...legacyArgs, now }),
    ]);
    expect(legacy.selectedResultState).toBe("released");
    expect(legacy.selectedReportCard).toEqual(current.selectedReportCard);
    expect(legacy.history).toEqual(current.history);
    expect(legacy.notifications.some(notice => notice.id.startsWith("event-"))).toBe(false);
    expect(current.notifications.some(notice => notice.id === `event-${eventId}`)).toBe(true);
  });

  it("hides partial drafts and certified but unreleased cards for parent and student", async () => {
    const f = await fixture();
    for (const viewer of [f.parent, f.student]) {
      const result = await viewer.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, termId: f.ids.oldTermId });
      expect(result).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
      expect(JSON.stringify(result.notifications)).not.toMatch(/pending|marks|comment|score|grade|\/report-cards/i);
    }
    await f.certify();
    for (const viewer of [f.parent, f.student]) {
      const result = await viewer.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, termId: f.ids.oldTermId });
      expect(result).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
      expect(JSON.stringify(result.notifications)).not.toMatch(/pending|marks|comment|score|grade|\/report-cards/i);
    }
  });

  it("reads the pinned card after release, not later drafts, and keeps older released history behind newer withheld terms", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    const released = await f.workspace();
    expect(released.selectedResultState).toBe("released");
    expect(released.selectedReportCard?.summary.totalScore).toBeGreaterThan(0);
    const studentView = await f.student.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, termId: f.ids.oldTermId });
    expect(studentView.selectedReportCard).toEqual(released.selectedReportCard);
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.recordId, { total: 1, remark: "Changed after release" });
      await ctx.db.patch(f.ids.studentId, { classId: f.ids.nextClassId });
      await ctx.db.insert("studentPromotions", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, fromClassId: f.ids.classId, toClassId: f.ids.nextClassId, fromSessionId: f.ids.sessionId, toSessionId: f.ids.sessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0, batchKey: "test", createdAt: 2, createdBy: f.ids.adminId });
      await ctx.db.patch(f.ids.classId, { isArchived: true });
      for (let i = 0; i < 7; i++) await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, name: `Unreleased ${i}`, startDate: 10 + i, endDate: Date.now() + 100000, isActive: false, createdAt: 1, updatedAt: 1 });
    });
    const current = await f.workspace(f.ids.recentTermId, 1);
    expect(current).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null });
    expect(current.history).toHaveLength(1);
    expect(current.history[0]).toMatchObject({ classId: f.ids.classId, termId: f.ids.oldTermId, totalScore: released.selectedReportCard?.summary.totalScore });
    expect(current.notifications.some(n => n.id.startsWith("comment-") || n.id.startsWith("next-term-"))).toBe(false);
    expect((await f.workspace()).selectedReportCard).toEqual(released.selectedReportCard);
  });

  it("rejects ID mismatches, foreign families and schools and ambiguous same-term class cards", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    const secondSessionId = await f.t.run(ctx => ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "Different session", startDate: 20, endDate: 30, isActive: false, createdAt: 1, updatedAt: 1 }));
    await expect(f.parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, sessionId: secondSessionId, termId: f.ids.oldTermId })).rejects.toThrow();
    await expect(f.parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, sessionId: f.ids.otherSchoolId as never, termId: f.ids.oldTermId })).rejects.toThrow();
    await expect(f.parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId, termId: f.ids.otherSchoolId as never })).rejects.toThrow();
    await expect(f.t.withIdentity({ subject: "stranger", tokenIdentifier: "https://school.test|stranger" }).query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: f.ids.studentId })).rejects.toThrow();
    const otherStudentId = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", { schoolId: f.ids.otherSchoolId, authId: "other-student", name: "Other student", email: "other@student.test", role: "student", createdAt: 1, updatedAt: 1 });
      return ctx.db.insert("students", { schoolId: f.ids.otherSchoolId, classId: f.ids.nextClassId, userId, admissionNumber: "OTHER", createdAt: 1, updatedAt: 1 });
    });
    await expect(f.parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: otherStudentId })).rejects.toThrow();
    await f.t.run(async ctx => {
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique();
      await ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, issuedAt: issued!.issuedAt, issuedBy: f.ids.adminId, report: { ...issued!.report, classId: f.ids.nextClassId } });
    });
    expect(await f.workspace()).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
  });

  it("does not include late or excluded students without frozen inclusion", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    const late = await f.t.run(async ctx => {
      const existing = await ctx.db.get(f.ids.studentId);
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "late-student", name: "Late", email: "late@gate.test", role: "student", createdAt: 2, updatedAt: 2 });
      return ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId, userId, familyId: existing!.familyId, admissionNumber: "LATE", createdAt: 2, updatedAt: 2 });
    });
    const lateResult = await f.parent.query(api.functions.portal.getWorkspaceData, { now: Date.now(), studentId: late, termId: f.ids.oldTermId });
    expect(lateResult).toMatchObject({ selectedResultState: "no_eligible_record", selectedReportCard: null, history: [] });
    expect(JSON.stringify(lateResult)).not.toMatch(/Reviewed exclusion|gradeLetter|averageScore/);
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, { studentId: late, termId: f.ids.recentTermId }))
      .toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    await f.t.run(ctx => ctx.db.patch(late, { createdAt: 0 }));
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, { studentId: late, termId: f.ids.oldTermId }))
      .toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    await f.t.run(async ctx => {
      const rows = await ctx.db.query("classResultPublicationStudents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect();
      await ctx.db.delete(rows[0]._id);
      await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, reason: "Reviewed exclusion", approvedBy: f.ids.adminId, approvedAt: 2 });
    });
    expect(await f.workspace()).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
  });

  it("distinguishes a frozen exclusion from an unreleased tuple without exposing its reason", async () => {
    const f = await fixture();
    const excluded = await f.t.run(async ctx => {
      const original = await ctx.db.get(f.ids.studentId);
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "excluded-student", name: "Excluded", email: "excluded@gate.test", role: "student", createdAt: 1, updatedAt: 1 });
      const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId, userId, familyId: original!.familyId, admissionNumber: "EX-1", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, termId: f.ids.oldTermId, reason: "Private reviewed reason", approvedBy: f.ids.adminId, approvedAt: 1 });
      return studentId;
    });
    const args = { studentId: excluded, sessionId: f.ids.sessionId, termId: f.ids.oldTermId };
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, args))
      .toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    await f.certify();
    await f.release();
    await f.t.run(async ctx => {
      const publication = await ctx.db.query("classResultPublications")
        .withIndex("by_school_and_session_and_term_and_class", q => q.eq("schoolId", f.ids.schoolId)
          .eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId).eq("classId", f.ids.classId)).unique();
      await ctx.db.patch(publication!._id, { excludedCount: 1 });
    });
    const result = await f.parent.query(api.functions.portal.getWorkspaceData, args);
    expect(result).toMatchObject({ selectedResultState: "no_eligible_record", selectedReportCard: null, history: [] });
    expect(JSON.stringify(result)).not.toMatch(/Private reviewed reason|gradeLetter|averageScore/);
    await f.t.run(ctx => ctx.db.patch(excluded, { classId: f.ids.nextClassId }));
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, args))
      .toMatchObject({ selectedResultState: "no_eligible_record", selectedReportCard: null, history: [] });
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, { ...args, termId: f.ids.recentTermId }))
      .toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
    await f.t.run(ctx => ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, studentId: excluded,
      classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId,
      reason: "Conflicting historical class", approvedBy: f.ids.adminId, approvedAt: 1 }));
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, args))
      .toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
  });

  it("finds the student's release among more than 32 other class releases", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    await f.t.run(async ctx => {
      for (let i = 0; i < 40; i++) {
        const classId = await ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: `Other ${i}`, level: "Junior", createdAt: 1, updatedAt: 1 });
        await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId, classId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, releasedAt: 2, releasedBy: f.ids.adminId, reviewKey: `other-${i}`, eligibleCount: 0, certifiedCount: 0, excludedCount: 0 });
      }
      const foreignClass = await ctx.db.insert("classes", { schoolId: f.ids.otherSchoolId, name: "Foreign", level: "Junior", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("classResultPublications", { schoolId: f.ids.otherSchoolId, classId: foreignClass, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, releasedAt: 2, releasedBy: f.ids.adminId, reviewKey: "foreign", eligibleCount: 0, certifiedCount: 0, excludedCount: 0 });
    });
    const result = await f.workspace();
    expect(result.selectedResultState).toBe("released");
    expect(result.history.map(row => row.termId)).toContain(f.ids.oldTermId);
    const late = await f.t.run(async ctx => {
      const original = await ctx.db.get(f.ids.studentId);
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "many-classes-late", name: "Late", email: "many-late@gate.test", role: "student", createdAt: 2, updatedAt: 2 });
      return ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId, userId, familyId: original!.familyId, admissionNumber: "MANY-LATE", createdAt: 2, updatedAt: 2 });
    });
    expect(await f.parent.query(api.functions.portal.getWorkspaceData, { studentId: late, termId: f.ids.oldTermId }))
      .toMatchObject({ selectedResultState: "no_eligible_record", selectedReportCard: null, history: [] });
  });

  it("keeps the pinned card and pages terms by academic date despite later backfills", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    await f.t.run(async ctx => {
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique();
      const otherSessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "Other session", startDate: 100, endDate: 200, isActive: false, createdAt: 1, updatedAt: 1 });
      for (let i = 0; i < 8; i++) await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: otherSessionId, name: `Other session ${i}`, startDate: 200 + i, endDate: 300 + i, isActive: false, createdAt: 1, updatedAt: 1 });
      for (let i = 0; i < 55; i++) {
        const termId = await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, name: `Released ${i}`, startDate: 64 - i, endDate: 100 - i, isActive: false, createdAt: 1, updatedAt: 1 });
        const copyId = await ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId, issuedAt: issued!.issuedAt, issuedBy: f.ids.adminId, report: { ...issued!.report, termName: `Released ${i}` } });
        const publicationId = await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId, releasedAt: i + 2, releasedBy: f.ids.adminId, reviewKey: `released-${i}`, eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
        await ctx.db.insert("classResultPublicationStudents", { schoolId: f.ids.schoolId, publicationId, studentId: f.ids.studentId, classId: f.ids.classId, sessionId: f.ids.sessionId, termId, releasedAt: i + 2, issuedReportCardId: copyId });
      }
    });
    const selected = await f.workspace(f.ids.oldTermId, 4);
    expect(selected.selectedResultState).toBe("released");
    expect(selected.selectedTermId).toBe(f.ids.oldTermId);
    expect(selected.selectedReportCard?.termName).toBe("First");
    expect(selected.history).toHaveLength(4);
    expect(selected.history.every(row => row.termId !== f.ids.oldTermId)).toBe(true);
    const history = [];
    let cursor: string | null = null;
    for (let count = 0; count < 20; count++) {
      const page: FunctionReturnType<typeof api.functions.portal.listSessionResults> = await f.parent.query(api.functions.portal.listSessionResults, { studentId: f.ids.studentId, sessionId: f.ids.sessionId, resultKind: "end_of_term", paginationOpts: { numItems: 6, cursor } });
      if (count === 0) expect(page.page.map(row => row.termName)).toEqual(Array.from({ length: 6 }, (_, i) => `Released ${i}`));
      history.push(...page.page);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(history.map(row => row.termName)).toEqual([...Array.from({ length: 55 }, (_, i) => `Released ${i}`), "First"]);
    expect(history).toHaveLength(56);
    expect(new Set(history.map(row => row.termId)).size).toBe(56);
    expect(history.find(row => row.termId === f.ids.oldTermId)).toMatchObject({ issued: true, classId: f.ids.classId, resultKind: "end_of_term" });
    expect(history.every(row => row.href.includes("resultKind=end_of_term"))).toBe(true);
    await f.t.run(async ctx => { await ctx.db.patch(f.ids.studentId, { classId: f.ids.nextClassId }); await ctx.db.patch(f.ids.classId, { isArchived: true }); await ctx.db.patch(f.ids.sessionId, { isArchived: true, isActive: false }); });
    const archived = await f.parent.query(api.functions.portal.listSessionResults, { studentId: f.ids.studentId, sessionId: f.ids.sessionId, resultKind: "end_of_term", paginationOpts: { numItems: 6, cursor: null } });
    expect(archived.page).toHaveLength(6);
    expect(archived.page.every(row => row.mode !== "needs_review" && row.classId === f.ids.classId)).toBe(true);
  });

  it("fails closed for two frozen classes in one term", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    await f.t.run(async ctx => {
      const original = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.oldTermId)).unique();
      const secondId = await ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, issuedAt: original!.issuedAt, issuedBy: f.ids.adminId, report: { ...original!.report, classId: f.ids.nextClassId } });
      const publicationId = await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, releasedAt: 2, releasedBy: f.ids.adminId, reviewKey: "second", eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
      await ctx.db.insert("classResultPublicationStudents", { schoolId: f.ids.schoolId, publicationId, studentId: f.ids.studentId, classId: f.ids.nextClassId, sessionId: f.ids.sessionId, termId: f.ids.oldTermId, releasedAt: 2, issuedReportCardId: secondId });
    });
    expect(await f.workspace()).toMatchObject({ selectedResultState: "withheld", selectedReportCard: null, history: [] });
  });

  it("keeps an older pinned card after hundreds of newer withheld terms", async () => {
    const f = await fixture();
    await f.certify();
    await f.release();
    await f.t.run(async ctx => {
      for (let i = 0; i < 260; i++) await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, name: `Term ${i}`, startDate: 10 + i, endDate: 100 + i, isActive: false, createdAt: 1, updatedAt: 1 });
    });
    const selected = await f.workspace();
    expect(selected.selectedResultState).toBe("released");
    expect(selected.history.map(row => row.termId)).toContain(f.ids.oldTermId);
  });
});
