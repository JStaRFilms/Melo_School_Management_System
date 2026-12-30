import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

const modules = import.meta.glob("../../../**/*.ts");
const root = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://school.test|${subject}` });
const { historicalRecovery: recovery, reportCards, resultPublication, resultPartialRelease } = api.functions.academic;
const { getReleasedTermReportCards } = api.functions.portalResultViews;
const bands = [{ minScore: 0, maxScore: 100, gradeLetter: "B", remark: "Historical rules" }];
const confirmation = { allowInactivePeriodRecovery: true, reason: "Reconcile the approved term register without reopening the term." };
const fakeDigest = "0".repeat(64);

async function fixture() {
  const t = convexTest({ schema, modules: mapped });
  const ids = await t.run(async ({ db }) => {
    const stamp = { createdAt: 1, updatedAt: 1 };
    const school = (name: string) => db.insert("schools", { name, slug: name, status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...stamp });
    const schoolId = await school("historical-recovery");
    const foreignSchool = await school("foreign-branch");
    const user = (name: string, role: "admin" | "teacher" | "student" | "parent", branch = schoolId) => db.insert("users", {
      schoolId: branch, authId: name, authTokenIdentifier: identity(name).tokenIdentifier,
      name, email: `${name}@test.invalid`, role, ...stamp,
    });
    const adminId = await user("recovery-admin", "admin");
    const headId = await user("recovery-head", "teacher");
    const personId = await db.insert("persons", { authTokenIdentifier: identity("recovery-head").tokenIdentifier,
      email: "section-head@test.invalid", name: "Section Head", status: "active", primarySchoolId: schoolId, ...stamp });
    const membershipId = await db.insert("branchMemberships", { personId, schoolId, legacyUserId: headId, status: "active",
      isDefaultBranch: true, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
    const guardianId = await user("recovery-guardian", "parent");
    await user("unrelated-guardian", "parent");
    const foreignGuardian = await user("foreign-guardian", "parent", foreignSchool);
    await user("foreign-admin", "admin", foreignSchool);
    const klass = (name: string, branch = schoolId) => db.insert("classes", { schoolId: branch, name, level: "Junior", ...stamp });
    const classId = await klass("Original class");
    const otherClassId = await klass("Later class");
    const foreignClass = await klass("Foreign class", foreignSchool);
    const sectionId = await db.insert("classSections", { schoolId, name: "Original section", classIds: [classId],
      canCertifyReports: true, canPublishReports: true, isArchived: false, revision: 1, ...stamp });
    const assignmentId = await db.insert("academicLeadershipAssignments", {
      schoolId, membershipId, kind: "section", scopeId: sectionId,
    });
    const sessionId = await db.insert("academicSessions", { schoolId, name: "2021/22", startDate: 1,
      endDate: 100, isActive: false, ...stamp });
    const termId = await db.insert("academicTerms", { schoolId, sessionId, name: "First term", startDate: 1,
      endDate: 100, isActive: false, ...stamp });
    const subjectId = await db.insert("subjects", { schoolId, name: "Historical subject", code: "HIS", ...stamp });
    const missingSubject = await db.insert("subjects", { schoolId, name: "No scores", code: "MIS", ...stamp });
    const foreignSubject = await db.insert("subjects", { schoolId: foreignSchool, name: "Foreign subject", code: "FOR", ...stamp });
    const familyId = await db.insert("families", { schoolId, name: "Linked family", createdBy: adminId, updatedBy: adminId, ...stamp });
    for (const [branch, parentUserId] of [[schoolId, guardianId], [foreignSchool, foreignGuardian]] as const) {
      await db.insert("familyMembers", { schoolId: branch, familyId, parentUserId, isPrimaryContact: true,
        createdBy: adminId, updatedBy: adminId, ...stamp });
    }
    const studentUserId = await user("former-student", "student");
    const studentId = await db.insert("students", { schoolId, familyId, userId: studentUserId, classId: otherClassId,
      enrollmentStatus: "graduated", admissionNumber: "S-1", ...stamp });
    const foreignStudent = await db.insert("students", { schoolId: foreignSchool, classId: foreignClass,
      userId: await user("foreign-student", "student", foreignSchool), admissionNumber: "F1", ...stamp });
    const score = { schoolId, sessionId, termId, classId, subjectId, studentId, ca1: 10, ca2: 10, ca3: 10,
      examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "C", remark: "Original recorded grade",
      examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70, status: "draft" as const,
      enteredBy: adminId, updatedBy: adminId, ...stamp };
    const scoreId = await db.insert("assessmentRecords", score);
    const liveBandId = await db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A",
      remark: "Live grading", isActive: true, version: 4, updatedBy: adminId, ...stamp });
    return { schoolId, sessionId, termId, classId, otherClassId, foreignSchool, foreignClass, foreignStudent,
      subjectId, missingSubject, foreignSubject, liveBandId, studentId, adminId, scoreId, score, assignmentId, sectionId };
  });
  const tuple = { schoolId: ids.schoolId, classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
  const student = { ...tuple, studentId: ids.studentId };
  const portal = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
  const as = (name: string) => t.withIdentity(identity(name));
  const admin = as("recovery-admin");
  const policy = { schoolId: ids.schoolId, sessionId: ids.sessionId, termId: ids.termId, bands,
    provenanceNote: "Approved grade schedule, page 2" };
  const enrollment = { ...student, subjectIds: [ids.subjectId], provenanceNote: "Signed class register, page 1" };
  const release = { ...tuple, reviewedRoster: [ids.studentId] };
  const savePolicy = async () => {
    const preview = await admin.query(recovery.previewHistoricalGradingPolicyRecovery, policy);
    expect(preview.reviewedDigest).toBeTruthy();
    const request = { ...policy, reviewedDigest: preview.reviewedDigest ?? "", idempotencyKey: "policy" };
    const saved = await admin.mutation(recovery.recordHistoricalGradingPolicyRecovery, request);
    return { request, saved };
  };
  const saveEnrollment = async (proposal = enrollment) => {
    const preview = await admin.query(recovery.previewHistoricalEnrollmentRecovery, proposal);
    expect(preview.blockers).toEqual([]);
    const request = { ...proposal, reviewedDigest: preview.reviewedDigest ?? "", idempotencyKey: "enrollment" };
    const saved = await admin.mutation(recovery.confirmHistoricalEnrollmentEvidence, request);
    return { request, saved };
  };
  const certify = async (actor = admin) => {
    const preview = await actor.query(recovery.previewHistoricalCertification, student);
    expect(preview.blockers).toEqual([]);
    const request = { ...student, ...confirmation, reviewedDigest: preview.reviewedDigest ?? "", idempotencyKey: "certification" };
    const saved = await actor.mutation(recovery.certifyHistoricalReport, request);
    return { request, saved, preview };
  };
  return { t, ids, tuple, student, portal, as, admin, policy, enrollment, release, savePolicy, saveEnrollment, certify };
}

describe("historical report recovery", () => {
  it("reviews original rules and a former student's evidence, then publishes only the frozen report to the linked guardian", async () => {
    const f = await fixture();
    const { admin, ids, t } = f;
    const guardian = f.as("recovery-guardian");
    const diagnostics = await admin.query(recovery.getHistoricalRecoveryDiagnostics, f.tuple);
    expect(diagnostics).toMatchObject({ counts: { candidates: 1, blockedStudents: 1, byCode: {
      policy_missing: 1, enrollment_missing: 1, subjects_missing: 1, confirmation_required: 1,
    } }, students: [{ studentId: ids.studentId, blockers: [
      { nextStep: "previewHistoricalEnrollmentRecovery" }, { nextStep: "previewHistoricalEnrollmentRecovery" },
    ] }] });
    expect((await guardian.query(getReleasedTermReportCards, f.portal)).fullTerm).toBeNull();
    const { request: policyRequest, saved: policy } = await f.savePolicy();
    expect(await admin.mutation(recovery.recordHistoricalGradingPolicyRecovery, policyRequest)).toEqual({ ...policy, replayed: true });
    await expect(admin.mutation(recovery.recordHistoricalGradingPolicyRecovery, { ...policyRequest, provenanceNote: "Different source" })).rejects.toThrow("different recovery request");
    const enrolled = await f.saveEnrollment();
    expect(await admin.mutation(recovery.confirmHistoricalEnrollmentEvidence, enrolled.request)).toEqual({ ...enrolled.saved, replayed: true });
    await expect(admin.mutation(reportCards.certifyStudentReportCard, { ...f.student, reviewedKey: "legacy", confirmation: "S-1" })).rejects.toThrow();
    expect(await t.run(({ db }) => db.query("issuedReportCards").collect())).toEqual([]);
    await expect(admin.query(resultPublication.getClassReadiness, f.tuple)).rejects.toThrow(/historical/i);
    await expect(admin.query(resultPartialRelease.previewPartialClassRelease, { ...f.tuple, studentIds: [ids.studentId] })).rejects.toThrow();
    await expect(admin.mutation(recovery.certifyHistoricalReport, { ...f.student, ...confirmation,
      allowInactivePeriodRecovery: false, reviewedDigest: fakeDigest, idempotencyKey: "implicit" })).rejects.toThrow("Confirm historical recovery");
    const cert = await f.certify();
    expect(cert.preview.report?.results[0]).toMatchObject({ total: 70, gradeLetter: "B", remark: "Historical rules" });
    expect(await admin.mutation(recovery.certifyHistoricalReport, cert.request)).toEqual({ ...cert.saved, replayed: true });
    expect((await guardian.query(getReleasedTermReportCards, f.portal)).fullTerm).toBeNull();
    const review = await admin.query(recovery.previewHistoricalRelease, f.release);
    expect(review.classBlockers).toEqual([]);
    expect(review.reviewedDigest).toBeTruthy();
    const releaseRequest = { ...f.release, ...confirmation, reviewedDigest: review.reviewedDigest ?? "", idempotencyKey: "release" };
    await expect(admin.mutation(recovery.releaseHistoricalClassResults, { ...releaseRequest, allowInactivePeriodRecovery: false })).rejects.toThrow("Confirm historical recovery");
    const issued = await admin.mutation(recovery.releaseHistoricalClassResults, releaseRequest);
    expect(await admin.mutation(recovery.releaseHistoricalClassResults, releaseRequest)).toEqual({ ...issued, replayed: true });
    const { fullTerm, midtermCa } = await guardian.query(getReleasedTermReportCards, f.portal);
    expect(midtermCa).toBeNull();
    expect(fullTerm).toMatchObject({ classId: ids.classId, gradingPolicy: { source: "snapshot", bands }, results: [{ gradeLetter: "B", total: 70 }] });
    expect(JSON.stringify(fullTerm)).not.toMatch(/provenanceNote|reviewedDigest|Historical rules have not|nextStep|signed class register|approved grade schedule/i);
    for (const caller of [f.as("unrelated-guardian"), f.as("foreign-guardian")]) {
      await expect(caller.query(getReleasedTermReportCards, f.portal)).rejects.toThrow();
    }
    const stored = await t.run(async ({ db }) => ({
      score: await db.get(ids.scoreId), liveBand: await db.get(ids.liveBandId), term: await db.get(ids.termId),
      issued: await db.query("issuedReportCards").collect(),
      audit: (await db.query("auditEvents").collect()).filter(row => row.action.startsWith("historical_report_recovery.")),
      receipts: await db.query("historicalReportRecoveryReceipts").collect(),
    }));
    expect(stored.score).toMatchObject(ids.score);
    expect(stored.liveBand).toMatchObject({ gradeLetter: "A", isActive: true, version: 4 });
    expect(stored.term?.isActive).toBe(false);
    expect(stored.issued).toHaveLength(1);
    expect(stored.audit).toHaveLength(4);
    expect(stored.receipts).toHaveLength(4);
    expect(JSON.stringify(stored.audit)).not.toMatch(/Former-student|Signed class register|Approved grade schedule|S-1|Original recorded grade/i);
    await admin.mutation(resultPublication.revokeClassRelease, { ...f.tuple, reason: "School review requested",
      confirmation: "I understand that revoking this release hides these reports from families and cancels unsent parent emails." });
    expect((await guardian.query(getReleasedTermReportCards, f.portal)).fullTerm).toBeNull();
    expect(await admin.mutation(recovery.releaseHistoricalClassResults, releaseRequest)).toEqual({ ...issued, replayed: true });
    expect((await guardian.query(getReleasedTermReportCards, f.portal)).fullTerm).toBeNull();
  }, 20_000);

  it("blocks missing subjects, conflicting classes, cross-school records and stale enrollment reviews", async () => {
    const f = await fixture();
    const { admin, ids } = f;
    for (const subjectIds of [[], [ids.foreignSubject], [ids.subjectId, ids.subjectId]]) {
      const denied = await admin.query(recovery.previewHistoricalEnrollmentRecovery, { ...f.enrollment, subjectIds });
      expect(denied).toMatchObject({ reviewedDigest: null, blockers: [{ code: "subjects_missing" }] });
    }
    const foreign = { ...f.enrollment, studentId: ids.foreignStudent };
    expect(await admin.query(recovery.previewHistoricalEnrollmentRecovery, foreign)).toMatchObject({ reviewedDigest: null,
      scoreSubjectIds: [], blockers: [{ code: "enrollment_conflict" }] });
    await expect(f.as("foreign-admin").query(recovery.getHistoricalRecoveryDiagnostics, f.tuple)).rejects.toThrow();
    await expect(admin.query(recovery.getHistoricalRecoveryDiagnostics, { ...f.tuple, classId: ids.foreignClass })).rejects.toThrow();
    const preview = await admin.query(recovery.previewHistoricalEnrollmentRecovery, f.enrollment);
    expect(await f.t.run(({ db }) => db.query("historicalReportEnrollments").collect())).toEqual([]);
    await f.t.run(({ db }) => db.patch(ids.scoreId, { total: 71 }));
    await expect(admin.mutation(recovery.confirmHistoricalEnrollmentEvidence, { ...f.enrollment,
      reviewedDigest: preview.reviewedDigest ?? "", idempotencyKey: "stale" })).rejects.toThrow("changed since review");
    await f.saveEnrollment();
    await f.t.run(({ db }) => db.insert("assessmentRecords", { ...ids.score, classId: ids.otherClassId }));
    const wrongClass = await admin.query(recovery.previewHistoricalEnrollmentRecovery, { ...f.enrollment, classId: ids.otherClassId });
    expect(wrongClass.blockers).toMatchObject([{ code: "enrollment_conflict" }]);
    expect((await admin.query(recovery.getHistoricalRecoveryDiagnostics, f.tuple)).students[0].blockers).toMatchObject([{ code: "enrollment_conflict" }]);
  });

  it("keeps certification possible for an archived student in an inactive term without reopening it", async () => {
    const f = await fixture();
    await f.t.run(async ({ db }) => {
      await db.patch(f.ids.sessionId, { isActive: true });
      await db.patch(f.ids.studentId, { isArchived: true, enrollmentStatus: "transferred_out" });
      await db.patch(f.ids.termId, { isArchived: true });
    });
    await f.savePolicy();
    await f.saveEnrollment();
    await f.certify();
    const review = await f.admin.query(recovery.previewHistoricalRelease, f.release);
    expect(review.reviewedDigest).toBeTruthy();
    await f.t.run(({ db }) => db.patch(f.ids.scoreId, { total: 72 }));
    await expect(f.admin.mutation(recovery.releaseHistoricalClassResults, { ...f.release, ...confirmation,
      reviewedDigest: review.reviewedDigest ?? "", idempotencyKey: "stale-release" })).rejects.toThrow("does not match");
    expect(await f.t.run(({ db }) => db.query("classResultPublications").collect())).toEqual([]);
  });

  it("preserves explicitly reviewed recorded grades, rejects changed evidence and never replaces an issued copy", async () => {
    const f = await fixture();
    await f.savePolicy();
    const proposal = { ...f.enrollment, useRecordedGradeFor: [f.ids.subjectId] };
    const preview = await f.admin.query(recovery.previewHistoricalEnrollmentRecovery, proposal);
    expect(preview.recordedGrades[0]).toMatchObject({ gradeLetter: "C", total: 70 });
    await f.saveEnrollment(proposal);
    const cert = await f.certify();
    expect(cert.preview.report?.results[0]).toMatchObject({ gradeLetter: "C", remark: "Original recorded grade" });
    await f.t.run(({ db }) => db.patch(f.ids.scoreId, { gradeLetter: "D" }));
    const release = await f.admin.query(recovery.previewHistoricalRelease, f.release);
    expect(release).toMatchObject({ reviewedDigest: null, students: [{ blockers: [{ code: "recorded_grade_changed" }] }] });
    await expect(f.admin.mutation(recovery.certifyHistoricalReport, { ...cert.request, idempotencyKey: "second-cert" })).rejects.toThrow();
    const snapshots = await f.t.run(({ db }) => db.query("issuedReportCards").collect());
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].report.results[0].gradeLetter).toBe("C");
  });

  it("requires exact roster review and refuses to treat a known student without scores as ready", async () => {
    const f = await fixture();
    const noScores = await f.t.run(async ({ db }) => {
      const userId = await db.insert("users", { schoolId: f.ids.schoolId, authId: "no-scores", role: "student",
        name: "No scores", email: "noscores@test.invalid", createdAt: 1, updatedAt: 1 });
      return db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.otherClassId, userId,
        admissionNumber: "S-2", isArchived: true, createdAt: 1, updatedAt: 1 });
    });
    await f.savePolicy();
    await f.saveEnrollment({ ...f.enrollment, studentId: noScores });
    const omitted = await f.admin.query(recovery.previewHistoricalRelease, f.release);
    expect(omitted.classBlockers).toMatchObject([{ code: "roster_not_confirmed" }]);
    const complete = await f.admin.query(recovery.previewHistoricalRelease, { ...f.release, reviewedRoster: [...f.release.reviewedRoster, noScores] });
    expect(complete.classBlockers).toEqual([]);
    expect(complete.students.find(row => row.studentId === noScores)?.blockers).toMatchObject([{ code: "scores_incomplete" }]);
    expect(complete.reviewedDigest).toBeNull();
  });

  it("rejects active periods, missing provenance, invalid bands and stale policy reviews", async () => {
    const f = await fixture();
    const { ids, admin, t } = f;
    await expect(admin.query(recovery.previewHistoricalGradingPolicyRecovery, { ...f.policy, provenanceNote: " " })).rejects.toThrow("source reference");
    await expect(admin.query(recovery.previewHistoricalGradingPolicyRecovery, { ...f.policy, bands: [] })).rejects.toThrow("grading bands");
    const preview = await admin.query(recovery.previewHistoricalGradingPolicyRecovery, f.policy);
    const request = { ...f.policy, reviewedDigest: preview.reviewedDigest ?? "", idempotencyKey: "stale-policy" };
    await t.run(({ db }) => db.patch(ids.termId, { name: "Renamed term" }));
    await expect(admin.mutation(recovery.recordHistoricalGradingPolicyRecovery, request)).rejects.toThrow("changed since review");
    await f.savePolicy();
    expect((await admin.query(recovery.previewHistoricalGradingPolicyRecovery, f.policy)).reviewedDigest).toBeNull();
    await expect(admin.mutation(recovery.recordHistoricalGradingPolicyRecovery, request)).rejects.toThrow("will not replace");
    await t.run(async ({ db }) => {
      await db.patch(ids.termId, { isActive: true });
      await db.patch(ids.sessionId, { isActive: true });
    });
    await expect(admin.query(recovery.getHistoricalRecoveryDiagnostics, f.tuple)).rejects.toThrow("inactive or completed");
    await expect(admin.query(recovery.previewHistoricalEnrollmentRecovery, f.enrollment)).rejects.toThrow("inactive or completed");
  });

  it("keeps section head authority class-scoped and rechecks it on replay", async () => {
    const f = await fixture();
    const head = f.as("recovery-head");
    await expect(head.query(recovery.previewHistoricalGradingPolicyRecovery, f.policy)).rejects.toThrow();
    await expect(head.query(recovery.previewHistoricalEnrollmentRecovery, f.enrollment)).rejects.toThrow();
    await expect(head.query(recovery.getHistoricalRecoveryDiagnostics, { ...f.tuple, classId: f.ids.otherClassId })).rejects.toThrow();
    await f.savePolicy();
    await f.saveEnrollment();
    const cert = await f.certify(head);
    const review = await head.query(recovery.previewHistoricalRelease, f.release);
    expect(review.reviewedDigest).toBeTruthy();
    const request = { ...f.release, ...confirmation, reviewedDigest: review.reviewedDigest ?? "", idempotencyKey: "scoped-release" };
    await f.t.run(({ db }) => db.patch(f.ids.sectionId, { canPublishReports: false }));
    await expect(head.mutation(recovery.releaseHistoricalClassResults, request)).rejects.toThrow();
    await f.t.run(({ db }) => db.patch(f.ids.sectionId, { canPublishReports: true }));
    await head.mutation(recovery.releaseHistoricalClassResults, request);
    await f.t.run(({ db }) => db.delete(f.ids.assignmentId));
    await expect(head.mutation(recovery.certifyHistoricalReport, cert.request)).rejects.toThrow();
    await expect(head.mutation(recovery.releaseHistoricalClassResults, request)).rejects.toThrow();
  });
});
