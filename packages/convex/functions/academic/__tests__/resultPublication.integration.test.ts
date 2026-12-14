declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as auditBackend from "../audit";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api, internal } from "../../../_generated/api";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import schema from "../../../schema";
import { getReleasedGradedReport } from "../resultPublication";
import { MAX_REVISIONS_PER_PERIOD, resolveStudentTermIssuedReports } from "../issuedReportRevisions";
import { CLASS_RESULT_READ_LIMITS } from "../resultReadBudget";
import { assertStorageUnclaimed, collectStorageClaimInventory, getSafeReportImageUrl } from "../assetStorageBoundary";

const modules = import.meta.glob("../../../**/*.ts");
const convexRoot = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module]));
const adminIdentity = { subject: "release-admin", tokenIdentifier: "https://school.test|release-admin" };
const officerIdentity = { subject: "release-officer", tokenIdentifier: "https://school.test|release-officer" };
const confirmation = "I reviewed this roster and understand that releasing it makes these reports visible to families.";

async function fixture(transactionLimits?: true | typeof CLASS_RESULT_READ_LIMITS) {
  const t = convexTest({ schema, modules: mapped, transactionLimits });
  const ids = await t.run(async ctx => {
    const now = 1;
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "release-test", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other-release", status: "active", createdAt: now, updatedAt: now });
    const adminId = await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject,
      authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin", email: "release-admin@test.invalid", role: "admin", isSchoolAdmin: true, createdAt: now, updatedAt: now });
    const officerId = await ctx.db.insert("users", { schoolId, authId: officerIdentity.subject,
      authTokenIdentifier: officerIdentity.tokenIdentifier, name: "Officer", email: "release-officer@test.invalid", role: "staff", createdAt: now, updatedAt: now });
    const personId = await ctx.db.insert("persons", { authTokenIdentifier: officerIdentity.tokenIdentifier,
      email: "release-officer@test.invalid", name: "Officer", status: "active", primarySchoolId: schoolId, createdAt: now, updatedAt: now });
    const membershipId = await ctx.db.insert("branchMemberships", { personId, schoolId, status: "active", isDefaultBranch: true,
      legacyUserId: officerId, joinedAt: now, updatedAt: now });
    for (const capability of ["academic.report_cards.preview", "academic.report_cards.publish_final"]) {
      await ctx.db.insert("membershipDirectGrants", { membershipId, capability, grantedAt: now });
    }
    const studentUserId = await ctx.db.insert("users", { schoolId, authId: "student-release", name: "Student", email: "student-release@test.invalid", role: "student", createdAt: now, updatedAt: now });
    const classId = await ctx.db.insert("classes", { schoolId, name: "JSS 1", level: "Junior", createdAt: now, updatedAt: now });
    const otherClassId = await ctx.db.insert("classes", { schoolId: otherSchoolId, name: "Other", level: "Junior", createdAt: now, updatedAt: now });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/27", startDate: 1, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First", startDate: 2, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Math", code: "MAT", createdAt: now, updatedAt: now });
    await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
    const studentId = await ctx.db.insert("students", { schoolId, classId, userId: studentUserId, admissionNumber: "STU-1", createdAt: now, updatedAt: now });
    await ctx.db.insert("studentSubjectSelections", { schoolId, studentId, classId, sessionId, subjectId, createdAt: now, updatedAt: now });
    await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, createdAt: now, updatedAt: now, updatedBy: adminId });
    await ctx.db.insert("assessmentRecords", { schoolId, studentId, classId, sessionId, termId, subjectId, ca1: 10, ca2: 10, ca3: 10,
      examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70,
      status: "draft", enteredBy: adminId, updatedBy: adminId, createdAt: now, updatedAt: now });
    return { schoolId, otherSchoolId, adminId, officerId, classId, otherClassId, sessionId, termId, studentId, subjectId, studentUserId };
  });
  const admin = t.withIdentity(adminIdentity);
  const officer = t.withIdentity(officerIdentity);
  const tuple = { classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
  const read = () => t.run(ctx => getReleasedGradedReport(ctx, { ...tuple, schoolId: ids.schoolId, studentId: ids.studentId }));
  const readiness = () => officer.query(api.functions.academic.resultPublication.getClassReadiness, tuple);
  const certify = async () => {
    const report = await admin.query(api.functions.academic.reportCards.getStudentReportCard, { ...tuple, studentId: ids.studentId });
    await admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, {
      ...tuple, studentId: ids.studentId, confirmation: "STU-1", reviewedKey: reportCardReviewKey(report),
    });
  };
  return { t, ids, admin, officer, tuple, read, readiness, certify };
}

describe("midterm and exam coverage", () => {
  const { assessmentRecords, bulkReportCertification, midtermReportSettings, reportCards, resultPublication } = api.functions.academic;
  const { getReleasedTermReportCards } = api.functions.portalResultViews;

  it("keeps exam values out of the midterm and releases both frozen cards to the linked family", async () => {
    const f = await fixture();
    const { schoolId, studentId, subjectId, termId, sessionId } = f.ids;
    const midterm = { ...f.tuple, schoolId, releaseKind: "midterm_ca" as const };
    const portalArgs = { studentId, termId, sessionId };
    const parentIdentity = { subject: "midterm-parent", tokenIdentifier: "https://school.test|midterm-parent" };
    const parent = f.t.withIdentity(parentIdentity);
    await f.t.run(async ctx => {
      const parentUserId = await ctx.db.insert("users", {
        schoolId, authId: parentIdentity.subject, authTokenIdentifier: parentIdentity.tokenIdentifier,
        name: "Parent", email: "midterm-parent@test.invalid", role: "parent", createdAt: 1, updatedAt: 1,
      });
      const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, isPrimaryContact: true,
        createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.patch(studentId, { familyId });
      const band = await ctx.db.query("gradingBands").first();
      if (!band) throw new Error("Missing grading fixture");
      await ctx.db.patch(band._id, { minScore: 60 });
      await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 59.99, gradeLetter: "B", remark: "Keep practising", isActive: true, version: 1, createdAt: 1, updatedAt: 1, updatedBy: f.ids.adminId });
    });
    const readFamily = () => parent.query(getReleasedTermReportCards, portalArgs);
    const readMidterm = () => f.admin.query(reportCards.getStudentReportCard, { ...midterm, studentId });
    expect(await readFamily()).toEqual({ midtermCa: null, fullTerm: null });
    await expect(f.t.query(getReleasedTermReportCards, portalArgs)).rejects.toThrow();
    expect(await f.admin.query(midtermReportSettings.getMidtermReportSettings, { termId })).toMatchObject({
      isCustomized: false, settings: { reportTitle: "Midterm / CA Progress Report", includedCaSlots: ["ca1", "ca2", "ca3"], midtermGradingMode: "raw_ca_only" },
    });
    const raw = await readMidterm();
    expect(raw.gradingPolicy).toBeUndefined();
    expect(raw.results[0]).toMatchObject({ ca1: 10, ca2: 10, ca3: 10, examScore: null, total: 30, caEarned: 30, caMax: 60, scaledPercentage: null, gradeLetter: "-" });

    const config = { termId, settings: { includedCaSlots: (["ca2", "ca1"] satisfies ("ca1" | "ca2")[]), midtermGradingMode: "scaled_100" as const,
      reportTitle: "CA Progress", reportSubtitle: "First half" } };
    await expect(f.officer.mutation(midtermReportSettings.saveMidtermReportSettings, { ...config, idempotencyKey: "officer-cannot-save" })).rejects.toThrow();
    expect(await f.admin.query(midtermReportSettings.previewMidtermReportSettings, config)).toMatchObject({ after: { includedCaSlots: ["ca1", "ca2"] } });
    const save = { ...config, idempotencyKey: "set-midterm" };
    expect((await f.admin.mutation(midtermReportSettings.saveMidtermReportSettings, save)).replayed).toBe(false);
    expect((await f.admin.mutation(midtermReportSettings.saveMidtermReportSettings, save)).replayed).toBe(true);
    await expect(f.admin.mutation(midtermReportSettings.saveMidtermReportSettings, { ...save, settings: null })).rejects.toThrow("different request");
    await expect(f.admin.query(midtermReportSettings.previewMidtermReportSettings, { termId, settings: { includedCaSlots: [] } })).rejects.toThrow("Choose one or more");
    const report = await readMidterm();
    expect(report).toMatchObject({ releaseKind: "midterm_ca", excludesFinalExam: true, reportTitle: "CA Progress", reportSubtitle: "First half" });
    expect(report.results[0]).toMatchObject({ ca3: null, examScore: null, caEarned: 20, caMax: 40, scaledPercentage: 50, total: 50, gradeLetter: "B" });
    const { rows } = await f.officer.query(bulkReportCertification.previewClassCertification, midterm);
    const selected = rows.flatMap(row => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    expect(selected).toHaveLength(1);
    expect((await f.officer.mutation(bulkReportCertification.certifyClassReports, { ...midterm, selected, idempotencyKey: "certify-midterm" })).outcomes[0]?.status).toBe("certified");
    expect(await readFamily()).toEqual({ midtermCa: null, fullTerm: null });
    const reviewed = await f.officer.query(resultPublication.getClassReadiness, midterm);
    expect(reviewed).toMatchObject({ ready: true, examCoverageSummary: null });

    const writeScore = (examRawScore: number, examScoreEntered?: boolean) => f.admin.mutation(assessmentRecords.upsertAssessmentRecordsBulk, {
      ...f.tuple, subjectId, records: [{ studentId, ca1: 10, ca2: 10, ca3: 10, examRawScore, examScoreEntered }],
    });
    const readScore = async () => (await f.admin.query(assessmentRecords.getExamEntrySheet, { ...f.tuple, subjectId })).roster[0]?.assessmentRecord;
    expect(await writeScore(0, true)).toMatchObject({ updated: 1, errors: [] });
    expect(await readScore()).toMatchObject({ examScoreEntered: true, examRawScore: 0 });
    expect(await writeScore(999, false)).toMatchObject({ updated: 1, errors: [] });
    expect(await readScore()).toMatchObject({ examScoreEntered: false, examRawScore: 0, examScaledScore: 0, total: 30 });
    expect((await f.officer.query(resultPublication.getClassReadiness, midterm)).reviewKey).toBe(reviewed.reviewKey);
    const publishedMidterm = await f.officer.mutation(resultPublication.releaseClassResults, { ...midterm, reviewedKey: reviewed.reviewKey!, confirmation });
    const midtermOnly = await readFamily();
    expect(midtermOnly.midtermCa?.results[0]).toMatchObject({ examScore: null, total: 50 });
    expect(midtermOnly.fullTerm).toBeNull();
    const historyArgs = { studentId, sessionId, resultKind: "end_of_term" as const, paginationOpts: { cursor: null, numItems: 5 } };
    expect((await parent.query(api.functions.portal.listSessionResults, historyArgs)).page).toEqual([]);
    expect((await parent.query(api.functions.portal.listSessionResults, { ...historyArgs, releaseKind: "midterm_ca" })).page)
      .toMatchObject([{ termId, releaseKind: "midterm_ca", excludesFinalExam: true, reportTitle: "CA Progress" }]);
    expect(await f.read()).toBeNull();
    expect(await writeScore(0)).toMatchObject({ updated: 1, errors: [] });
    expect(await readScore()).toMatchObject({ examScoreEntered: true, examRawScore: 0 });
    await writeScore(0, false);
    await f.certify();
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, examCoverageSummary: { status: "none_entered", totalExams: 1, examsBlankCount: 1 } });
    const fullTerm = await f.officer.mutation(resultPublication.releaseClassResults, { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation, acknowledgeIncompleteExams: true });
    expect(fullTerm._id).not.toBe(publishedMidterm._id);
    expect(await readFamily()).toMatchObject({ fullTerm: { releaseKind: "full_term", excludesFinalExam: false, results: [{ examScore: 0, total: 30 }] } });
    expect((await readFamily()).midtermCa).toEqual(midtermOnly.midtermCa);
    expect(await f.t.run(async ctx => (await ctx.db.query("auditEvents").collect()).find(event => event.targetId === fullTerm._id)))
      .toMatchObject({ action: "result_release.publish", afterSummary: expect.stringContaining("acknowledgeIncompleteExams=true; 0 of 1") });
    await f.admin.mutation(midtermReportSettings.saveMidtermReportSettings, { ...config, idempotencyKey: "rename-midterm",
      settings: { ...config.settings, reportTitle: "Updated CA Progress" } });
    const state = await f.admin.query(reportCards.getStudentReportCardCertificationState, { ...midterm, studentId });
    expect(state).toMatchObject({ drift: "outdated", canRecertify: true, changedAreas: ["term_settings"],
      publication: { publicationId: publishedMidterm._id, isIncluded: true } });
    await f.admin.mutation(reportCards.recertifyStudentReportCard, { ...midterm, studentId,
      expectedIssuedReportCardId: state.issued!.id, expectedPublicationId: publishedMidterm._id, liveReviewedKey: state.liveReviewedKey!,
      confirmation: "STU-1", reason: "Update the midterm title", acknowledgeFamilyVisibility: true });
    expect(await readFamily()).toMatchObject({ midtermCa: { revision: 2, reportTitle: "Updated CA Progress" }, fullTerm: { revision: 1 } });
    await f.admin.mutation(resultPublication.revokeClassRelease, { ...midterm,
      confirmation: "I understand that revoking this release hides these reports from families and cancels unsent parent emails.", reason: "Withdraw the midterm release" });
    expect(await readFamily()).toMatchObject({ midtermCa: null, fullTerm: { releaseKind: "full_term" } });
  });

  it("certifies and releases raw CA without a grade band or a final exam", async () => {
    const f = await fixture();
    const { schoolId, studentId, subjectId } = f.ids;
    await f.t.run(async ctx => { for (const band of await ctx.db.query("gradingBands").collect()) await ctx.db.delete(band._id); });
    const saved = await f.admin.mutation(assessmentRecords.upsertAssessmentRecordsBulk, { ...f.tuple, subjectId,
      records: [{ studentId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 0, examScoreEntered: false }] });
    expect(saved).toMatchObject({ updated: 1, errors: [] });
    const tuple = { ...f.tuple, schoolId, releaseKind: "midterm_ca" as const };
    const report = await f.admin.query(reportCards.getStudentReportCard, { ...tuple, studentId });
    await f.admin.mutation(reportCards.certifyStudentReportCard, { ...tuple, studentId, confirmation: "STU-1", reviewedKey: reportCardReviewKey(report) });
    const reviewed = await f.officer.query(resultPublication.getClassReadiness, tuple);
    expect(reviewed.ready).toBe(true);
    await f.officer.mutation(resultPublication.releaseClassResults, { ...tuple, confirmation, reviewedKey: reviewed.reviewKey! });
    const frozen = await f.t.run(ctx => getReleasedGradedReport(ctx, { ...tuple, studentId }));
    expect(frozen?.report).toMatchObject({ excludesFinalExam: true, midtermGradingMode: "raw_ca_only",
      results: [{ caEarned: 30, caMax: 60, scaledPercentage: null, examScore: null, gradeLetter: "-" }] });
    expect(frozen?.report.gradingPolicy).toBeUndefined();
  });

  it("counts missing rows and real zeros per subject without making coverage a release gate", async () => {
    const f = await fixture(true);
    const marks = await f.t.run(async ctx => {
      const mark = await ctx.db.query("assessmentRecords").first();
      if (!mark) throw new Error("Missing fixture mark");
      const { _id, _creationTime, ...fields } = mark;
      await ctx.db.patch(_id, { examScoreEntered: true, examRawScore: 0, examScaledScore: 0, total: 30 });
      const marks = [_id];
      for (let n = 2; n <= 30; n++) {
        const userId = await ctx.db.insert("users", { schoolId: mark.schoolId, authId: `coverage-${n}`, name: `Student ${n}`,
          email: `coverage-${n}@test.invalid`, role: "student", createdAt: 1, updatedAt: 1 });
        const studentId = await ctx.db.insert("students", { schoolId: mark.schoolId, classId: mark.classId, userId,
          admissionNumber: `CA-${n}`, createdAt: 1, updatedAt: 1 });
        await ctx.db.insert("studentSubjectSelections", { schoolId: mark.schoolId, studentId, classId: mark.classId, sessionId: mark.sessionId,
          subjectId: mark.subjectId, createdAt: 1, updatedAt: 1 });
        if (n < 30) marks.push(await ctx.db.insert("assessmentRecords", { ...fields, studentId, examScoreEntered: false, examRawScore: 0, examScaledScore: 0, total: 30 }));
      }
      return marks;
    });
    expect((await f.readiness()).examCoverageSummary).toMatchObject({ totalStudents: 30, totalExams: 30, status: "partial", examsEnteredCount: 1, examsBlankCount: 29,
      subjects: [{ subjectId: f.ids.subjectId, subjectName: "Math", totalStudents: 30, status: "partial", examsEnteredCount: 1, examsBlankCount: 29 }] });
    await f.t.run(async ctx => {
      const missing = await ctx.db.query("students").order("desc").first();
      const existing = await ctx.db.get(marks[0]);
      if (!missing || !existing) throw new Error("Missing fixture student or mark");
      const { _id, _creationTime, ...fields } = existing;
      marks.push(await ctx.db.insert("assessmentRecords", { ...fields, studentId: missing._id, examScoreEntered: false }));
      for (const id of marks.slice(1)) await ctx.db.patch(id, { examScoreEntered: undefined });
    });
    expect((await f.readiness()).examCoverageSummary).toMatchObject({ status: "complete", examsEnteredCount: 30, examsBlankCount: 0 });
    await f.t.run(async ctx => { for (const id of marks.slice(1)) await ctx.db.patch(id, { examScoreEntered: false }); });
    const tuple = { ...f.tuple, schoolId: f.ids.schoolId };
    const certify = async (page?: { source: "students" | "promotions"; cursor: string | null }, batch = 1): Promise<void> => {
      const preview = await f.officer.query(bulkReportCertification.previewClassCertification, { ...tuple, page });
      const selected = preview.rows.flatMap(row => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
      if (selected.length) await f.officer.mutation(bulkReportCertification.certifyClassReports, { ...tuple, selected, idempotencyKey: `coverage-${batch}` });
      if (preview.nextPage) await certify(preview.nextPage, batch + 1);
    };
    await certify();
    const reviewed = await f.readiness();
    expect(reviewed).toMatchObject({ ready: true, certifiedCount: 30, examCoverageSummary: { status: "partial", examsEnteredCount: 1, examsBlankCount: 29 } });
    await expect(f.officer.mutation(resultPublication.releaseClassResults, { ...tuple, reviewedKey: reviewed.reviewKey!, confirmation }))
      .resolves.toMatchObject({ status: "released", certifiedCount: 30 });
  });
});

describe("bulk initial report certification", () => {
  const bulk = api.functions.academic.bulkReportCertification;

  it("revalidates each reviewed report, writes only ready snapshots and returns the original outcomes on replay", async () => {
    const f = await fixture(true);
    const tuple = { ...f.tuple, schoolId: f.ids.schoolId };
    const { otherReady, blockedId, otherMark } = await f.t.run(async (ctx) => {
      async function student(name: string) {
        const userId = await ctx.db.insert("users", { schoolId: tuple.schoolId, authId: name, name, email: `${name}@school.test`, role: "student", createdAt: 1, updatedAt: 1 });
        return ctx.db.insert("students", { schoolId: tuple.schoolId, classId: tuple.classId, userId, admissionNumber: name, createdAt: 1, updatedAt: 1 });
      }
      const otherReady = await student("Second");
      const blockedId = await student("Missing");
      const original = await ctx.db.query("assessmentRecords").first();
      if (!original) throw new Error("Missing fixture mark");
      const { _id, _creationTime, ...fields } = original;
      const otherMark = await ctx.db.insert("assessmentRecords", { ...fields, studentId: otherReady });
      return { otherReady, blockedId, otherMark };
    });
    const preview = await f.officer.query(bulk.previewClassCertification, tuple);
    expect(preview.rows).toHaveLength(3);
    expect(preview.rows).toContainEqual(expect.objectContaining({ studentId: blockedId, status: "blocked", blockers: ["missing_scores"] }));
    expect(await f.t.run((ctx) => ctx.db.query("issuedReportCards").first())).toBeNull();
    const ready = preview.rows.flatMap((row) => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    expect(ready).toHaveLength(2);
    await f.t.run((ctx) => ctx.db.patch(otherMark, { ca1: 11, total: 71 }));
    const selected = [...ready, { studentId: blockedId, reviewedKey: ready[0].reviewedKey }];
    const request = { ...tuple, selected, idempotencyKey: "certify-class" };
    const [first, retry] = await Promise.all([
      f.officer.mutation(bulk.certifyClassReports, request), f.officer.mutation(bulk.certifyClassReports, request),
    ]);
    expect([first.replayed, retry.replayed].sort()).toEqual([false, true]);
    expect(first.outcomes).toEqual(retry.outcomes);
    expect(first.outcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ studentId: f.ids.studentId, status: "certified" }),
      { studentId: otherReady, status: "changed" },
      { studentId: blockedId, status: "blocked", blockers: ["missing_scores"] },
    ]));
    await expect(f.officer.mutation(bulk.certifyClassReports, { ...request, selected: ready })).rejects.toThrow("different request");
    await expect(f.admin.mutation(bulk.certifyClassReports, request)).rejects.toThrow("different request");
    const issued = await f.t.run((ctx) => ctx.db.query("issuedReportCards").collect());
    expect(issued).toEqual([expect.objectContaining({ studentId: f.ids.studentId, issuedBy: f.ids.officerId, revision: 1,
      report: expect.objectContaining({ gradingPolicy: expect.objectContaining({ source: "snapshot" }) }) })]);
    expect(await f.read()).toBeNull();
    expect(await f.t.run((ctx) => ctx.db.query("classResultPublications").first())).toBeNull();
    expect(await f.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter(({ action }) => action === "report_card.certify")))
      .toEqual([expect.objectContaining({ targetId: f.ids.studentId, actorMembershipId: expect.any(String) })]);
    expect((await f.officer.query(bulk.previewClassCertification, tuple)).rows).toContainEqual(expect.objectContaining({
      studentId: f.ids.studentId, status: "already_certified", issuedByName: "Officer", issuedAt: issued[0].issuedAt,
    }));
    const previous = ready.find(({ studentId }) => studentId === f.ids.studentId);
    if (!previous) throw new Error("Missing reviewed key");
    await expect(f.officer.mutation(bulk.certifyClassReports, { ...tuple, selected: [previous], idempotencyKey: "after-issued" }))
      .resolves.toMatchObject({ outcomes: [{ studentId: f.ids.studentId, status: "already_certified" }] });
    await f.t.run((ctx) => ctx.db.patch(issued[0]._id, { issuedAt: issued[0].issuedAt + 1 }));
    expect((await f.officer.query(bulk.previewClassCertification, tuple)).rows).toContainEqual(expect.objectContaining({
      studentId: f.ids.studentId, status: "blocked", blockers: ["report_conflict"],
    }));
    await f.t.run((ctx) => ctx.db.patch(tuple.termId, { isActive: false }));
    await expect(f.officer.mutation(bulk.certifyClassReports, request)).resolves.toEqual({ replayed: true, outcomes: first.outcomes });
    await expect(f.officer.mutation(bulk.certifyClassReports, { ...request, idempotencyKey: "closed" })).rejects.toThrow("active class");
  });

  it("pages the active roster without skipping rows and rejects an oversized or duplicate selection", async () => {
    const f = await fixture(true);
    const tuple = { ...f.tuple, schoolId: f.ids.schoolId };
    const placed = await f.t.run(async (ctx) => {
      const fromClassId = await ctx.db.insert("classes", { schoolId: tuple.schoolId, name: "Previous class", level: "Junior", createdAt: 1, updatedAt: 1 });
      const fromSessionId = await ctx.db.insert("academicSessions", { schoolId: tuple.schoolId, name: "Previous", startDate: 0, endDate: 1, isActive: false, createdAt: 1, updatedAt: 1 });
      let promotedId = f.ids.studentId;
      for (let i = 0; i < 10; i++) {
        const name = `Roster ${i}`;
        const userId = await ctx.db.insert("users", { schoolId: tuple.schoolId, authId: name, name, email: `roster${i}@school.test`, role: "student", createdAt: 1, updatedAt: 1 });
        const studentId = await ctx.db.insert("students", { schoolId: tuple.schoolId, classId: i === 9 ? fromClassId : tuple.classId, userId, admissionNumber: `R-${i}`, createdAt: 1, updatedAt: 1 });
        if (i !== 9) continue;
        promotedId = studentId;
        for (const createdAt of [1, 2]) await ctx.db.insert("studentPromotions", {
          schoolId: tuple.schoolId, studentId, fromClassId, toClassId: tuple.classId, fromSessionId, toSessionId: tuple.sessionId,
          subjectEnrollmentMode: "none", subjectEnrollmentCount: 0, batchKey: `promotion-${createdAt}`, createdAt, createdBy: f.ids.adminId,
        });
      }
      return promotedId;
    });
    const first = await f.admin.query(bulk.previewClassCertification, tuple);
    const rows = [...first.rows];
    let next = first.nextPage;
    for (let i = 0; next && i < 5; i++) {
      const page = await f.admin.query(bulk.previewClassCertification, { ...tuple, page: next });
      rows.push(...page.rows);
      next = page.nextPage;
    }
    expect(first.rows).toHaveLength(first.maxBatchSize);
    expect(next).toBeNull();
    expect(rows).toHaveLength(11);
    expect(new Set(rows.map(({ studentId }) => studentId)).size).toBe(11);
    expect(rows).toContainEqual(expect.objectContaining({ studentId: placed }));
    const selection = rows.map(({ studentId }) => ({ studentId, reviewedKey: "1".repeat(64) }));
    for (const selected of [selection, [selection[0], selection[0]]]) {
      await expect(f.admin.mutation(bulk.certifyClassReports, { ...tuple, selected, idempotencyKey: "invalid-selection" })).rejects.toThrow("distinct reports");
    }
  });

  it("aborts a write on a read-budget error instead of returning or saving a student blocker", async () => {
    const f = await fixture();
    const tuple = { ...f.tuple, schoolId: f.ids.schoolId };
    const [row] = (await f.officer.query(bulk.previewClassCertification, tuple)).rows;
    if (row?.status !== "ready") throw new Error("Missing reviewed row");
    const limit = CLASS_RESULT_READ_LIMITS.databaseQueries;
    try {
      CLASS_RESULT_READ_LIMITS.databaseQueries = 20;
      await expect(f.officer.mutation(bulk.certifyClassReports, { ...tuple, idempotencyKey: "over-budget",
        selected: [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] })).rejects.toThrow("Retry with fewer reports");
    } finally {
      CLASS_RESULT_READ_LIMITS.databaseQueries = limit;
    }
    await expect(f.t.run(async (ctx) => [await ctx.db.query("issuedReportCards").first(), await ctx.db.query("reportCardCertificationBatches").first()])).resolves.toEqual([null, null]);
  });

  it("rejects foreign classes and rechecks the final certification capability on submit", async () => {
    const f = await fixture();
    const tuple = { ...f.tuple, schoolId: f.ids.schoolId };
    await expect(f.t.query(bulk.previewClassCertification, tuple)).rejects.toThrow("Unauthorized");
    await expect(f.officer.query(bulk.previewClassCertification, { ...tuple, classId: f.ids.otherClassId })).rejects.toThrow("Class not found");
    const [row] = (await f.officer.query(bulk.previewClassCertification, tuple)).rows;
    if (row?.status !== "ready") throw new Error("Missing reviewed row");
    const request = { ...tuple, idempotencyKey: "denied", selected: [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] };
    for (const role of ["parent", "student"] as const) {
      await f.t.run((ctx) => ctx.db.patch(f.ids.officerId, { role }));
      await expect(f.officer.query(bulk.previewClassCertification, tuple)).rejects.toThrow("School staff access");
      await expect(f.officer.mutation(bulk.certifyClassReports, request)).rejects.toThrow("School staff access");
    }
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.ids.officerId, { role: "staff" });
      const grant = (await ctx.db.query("membershipDirectGrants").collect()).find(({ capability }) => capability === "academic.report_cards.publish_final");
      if (!grant) throw new Error("Missing approver grant");
      await ctx.db.delete(grant._id);
    });
    await expect(f.officer.query(bulk.previewClassCertification, tuple)).rejects.toThrow("capability");
    await expect(f.officer.mutation(bulk.certifyClassReports, { ...tuple, idempotencyKey: "denied",
      selected: [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] })).rejects.toThrow("capability");
  });
});

describe("graded report certification state", () => {
  const reportCards = api.functions.academic.reportCards;
  const stateQuery = reportCards.getStudentReportCardCertificationState;
  const releaseFn = api.functions.academic.resultPublication.releaseClassResults;

  it("reports staff-only eligibility before and after release, and omits the live preview outside the window", async () => {
    const f = await fixture();
    const args = { ...f.tuple, studentId: f.ids.studentId };
    const getState = () => f.admin.query(stateQuery, { ...args, schoolId: f.ids.schoolId });
    const initial = await getState();
    expect(initial).toMatchObject({ drift: "not_certified", issued: null, publication: null, livePreview: null,
      liveReviewedKey: null, canRecertify: false, requiresFamilyVisibilityAck: false });
    await expect(f.t.query(stateQuery, args)).rejects.toThrow("Unauthorized");
    await expect(f.admin.query(stateQuery, { ...args, schoolId: f.ids.otherSchoolId })).rejects.toThrow();

    await f.t.run(ctx => ctx.db.patch(f.ids.officerId, { role: "teacher" }));
    await expect(f.officer.query(stateQuery, args)).rejects.toThrow("Not assigned to this class");
    await f.t.run(ctx => ctx.db.patch(f.ids.classId, { formTeacherId: f.ids.officerId }));
    await f.certify();
    const ready = await f.readiness();
    await f.t.run(async ctx => {
      const mark = await ctx.db.query("assessmentRecords").first();
      await ctx.db.patch(mark!._id, { ca1: 11, total: 71 });
    });
    const preRelease = await f.officer.query(stateQuery, args);
    expect(preRelease).toMatchObject({ drift: "outdated", changedAreas: ["scores"], canRecertify: true,
      publication: null, requiresFamilyVisibilityAck: false, canSaveDraftComments: false });
    expect(preRelease.liveReviewedKey).toMatch(/^[a-f0-9]{64}$/);
    const currentReady = await f.readiness();
    expect(currentReady.reviewKey).not.toEqual(ready.reviewKey);
    expect(currentReady).toMatchObject({ ready: false, rows: [{ status: "blocked", reasonCode: "certification_outdated",
      changedAreas: preRelease.changedAreas, issuedRevision: 1, issuedAt: preRelease.issued?.issuedAt, canExclude: true }] });
    for (const reviewedKey of [ready.reviewKey!, currentReady.reviewKey!]) {
      await expect(f.officer.mutation(releaseFn, { ...f.tuple, confirmation, reviewedKey })).rejects.toThrow("Roster changed or is not ready");
    }
    const revised = await f.officer.mutation(reportCards.recertifyStudentReportCard, {
      ...args, expectedIssuedReportCardId: preRelease.issued!.id, expectedPublicationId: null,
      liveReviewedKey: preRelease.liveReviewedKey!, confirmation: "STU-1", reason: "Corrected the first assessment",
    });
    expect(revised).toMatchObject({ revision: 2, updatedPublishedRelease: false });
    const reviewed = await f.readiness();
    expect(reviewed).toMatchObject({ ready: true, rows: [{ status: "certified", changedAreas: [], issuedRevision: 2 }] });
    const release = await f.officer.mutation(releaseFn, { ...f.tuple, confirmation, reviewedKey: reviewed.reviewKey! });
    expect(await f.read()).toMatchObject({ _id: revised.issuedReportCardId, revision: 2 });
    await f.admin.mutation(reportCards.saveStudentReportCardComments, {
      studentId: args.studentId, sessionId: args.sessionId, termId: args.termId, classTeacherComment: "Updated draft",
    });

    const after = await getState();
    expect(after).toMatchObject({ issued: { revision: 2, issuedByName: "Officer", amendmentReason: "Corrected the first assessment" },
      publication: { publicationId: release._id, isIncluded: true, amendmentCount: 0, originalIssuedReportCardId: null },
      changedAreas: ["comments"], canRecertify: true, requiresFamilyVisibilityAck: true });
    const replacement = { ...args, expectedIssuedReportCardId: revised.issuedReportCardId,
      liveReviewedKey: after.liveReviewedKey!, confirmation: "STU-1", reason: "Corrected the teacher comment",
      acknowledgeFamilyVisibility: true };
    await expect(f.admin.mutation(reportCards.recertifyStudentReportCard, { ...replacement, expectedPublicationId: null }))
      .rejects.toThrow("The class release changed since review");
    await expect(f.officer.mutation(reportCards.recertifyStudentReportCard, { ...replacement, expectedPublicationId: release._id }))
      .rejects.toThrow("Admin access required");
    expect(await f.officer.query(stateQuery, args)).toMatchObject({ canRecertify: false,
      liveReadinessBlockers: ["post_release_admin_required"], requiresFamilyVisibilityAck: true });
    const audit = auditBackend.recordAuditEventHelper;
    const failAmendmentAudit = vi.spyOn(auditBackend, "recordAuditEventHelper").mockImplementation(async (ctx, event) => {
      const result = await audit(ctx, event);
      if (event.action === "result_release.amend_report") throw new Error("Injected amendment audit failure");
      return result;
    });
    try {
      await expect(f.admin.mutation(reportCards.recertifyStudentReportCard, { ...replacement, expectedPublicationId: release._id }))
        .rejects.toThrow("Injected amendment audit failure");
    } finally { failAmendmentAudit.mockRestore(); }
    expect(await f.read()).toMatchObject({ _id: revised.issuedReportCardId, revision: 2 });
    expect(await f.t.run(ctx => ctx.db.query("issuedReportCards").collect())).toHaveLength(2);
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused, {
      releasesPaused: true, reason: "Reconcile released reports",
    });
    expect(await getState()).toMatchObject({ releasesPaused: true, canRecertify: false,
      liveReadinessBlockers: ["releases_paused"] });
    await expect(f.admin.mutation(reportCards.recertifyStudentReportCard, { ...replacement, expectedPublicationId: release._id }))
      .rejects.toThrow("Class result releases are paused");
    expect(await f.readiness()).toMatchObject({ ready: false, reviewKey: null, certifiedCount: 1,
      rows: [{ status: "certified", liveDrift: "outdated", changedAreas: ["comments"], issuedRevision: 2 }] });
    await f.t.run(ctx => ctx.db.patch(f.ids.termId, { isArchived: true }));
    expect(await getState()).toMatchObject({ drift: "unavailable", livePreview: null, liveReviewedKey: null,
      liveReadinessBlockers: ["historical_period", "releases_paused"], canSaveDraftComments: false, canRecertify: false });
  });

  it("saves certified comments only as drafts and authorizes against the issued class", async () => {
    const f = await fixture();
    const { schoolId, classId, sessionId, termId, studentId, officerId, adminId } = f.ids;
    await f.certify();
    const original = await f.t.run(ctx => ctx.db.query("issuedReportCards").unique());
    const draftArgs = { studentId, sessionId, termId, classTeacherComment: "  More practice with fractions  " };
    await f.t.run(async ctx => {
      await ctx.db.patch(officerId, { role: "teacher" });
      const membership = await ctx.db.query("branchMemberships").first();
      if (!membership) throw new Error("Missing officer membership");
      await ctx.db.insert("membershipDirectGrants", { membershipId: membership._id, capability: "academic.assessments.enter", grantedAt: 1 });
      const wrongClass = await ctx.db.insert("classes", { schoolId, name: "JSS 2", level: "Junior",
        formTeacherId: officerId, createdAt: 1, updatedAt: 1 });
      await ctx.db.patch(studentId, { classId: wrongClass });
      const mark = await ctx.db.query("assessmentRecords").first();
      await ctx.db.patch(mark!._id, { classId: wrongClass });
    });
    await expect(f.officer.mutation(reportCards.saveStudentReportCardComments, draftArgs)).rejects.toThrow("Not assigned to this class");
    await f.t.run(ctx => ctx.db.patch(classId, { formTeacherId: officerId }));
    await expect(f.officer.mutation(reportCards.saveStudentReportCardComments, { ...draftArgs, headTeacherComment: "Not allowed" }))
      .rejects.toThrow("Admin access required");
    await f.officer.mutation(reportCards.saveStudentReportCardComments, draftArgs);
    expect(await f.t.run(ctx => ctx.db.query("reportCardComments").unique())).toMatchObject({
      studentId, classTeacherComment: "More practice with fractions", updatedBy: officerId,
    });
    expect(await f.t.run(ctx => ctx.db.query("issuedReportCards").unique())).toEqual(original);
    const modeId = await f.t.run(ctx => ctx.db.insert("classSessionReportModes", {
      schoolId, classId, sessionId, mode: "narrative", updatedAt: 1, updatedBy: adminId,
    }));
    await expect(f.admin.mutation(reportCards.saveStudentReportCardComments, draftArgs)).rejects.toThrow("narrative reports");
    await f.t.run(async ctx => {
      await ctx.db.delete(modeId);
      await ctx.db.patch(termId, { isActive: false });
    });
    await expect(f.admin.mutation(reportCards.saveStudentReportCardComments, draftArgs)).rejects.toThrow("outside the active correction window");
    expect(await f.t.run(ctx => ctx.db.query("issuedReportCards").unique())).toEqual(original);
  });

  it("reviews and replaces live comments, extras, attendance, and policies after an active term's end date", async () => {
    const f = await fixture();
    const { schoolId, classId, sessionId, termId, studentId, adminId } = f.ids;
    const args = { ...f.tuple, studentId };
    const draftArgs = { studentId, sessionId, termId };
    const extrasApi = api.functions.academic.reportCardExtras;
    const bundleId = await f.admin.mutation(extrasApi.saveReportCardExtraBundle, {
      name: "Conduct and attendance", sections: [{ id: "daily", label: "Daily", fields: [
        { id: "conduct", label: "Conduct", type: "text" },
        { id: "times-present", label: "Times present", type: "number" },
      ] }],
    });
    await f.admin.mutation(extrasApi.setClassReportCardExtraBundles, { classId, bundleIds: [bundleId] });
    await f.certify();
    const original = await f.t.run(ctx => ctx.db.query("issuedReportCards").unique());
    if (!original) throw new Error("Missing report");
    const getState = () => f.admin.query(stateQuery, args);
    const current = await getState();
    const request = { ...args, expectedIssuedReportCardId: original._id, expectedPublicationId: null,
      confirmation: "STU-1", liveReviewedKey: current.liveReviewedKey!, reason: "  Checked updated term records  " };
    const recertify = (overrides: Partial<typeof request> = {}) =>
      f.admin.mutation(reportCards.recertifyStudentReportCard, { ...request, ...overrides });
    await expect(recertify()).rejects.toThrow("Report card already matches the latest saved records");
    const readiness = await f.readiness();
    await f.t.run(ctx => ctx.db.patch(termId, { endDate: Date.now() - 1 }));
    await f.admin.mutation(reportCards.saveStudentReportCardComments, { ...draftArgs, classTeacherComment: "Read the notes" });
    const firstDraft = await f.readiness();
    await f.admin.mutation(reportCards.saveStudentReportCardComments, { ...draftArgs, classTeacherComment: "Review your fractions" });
    const secondDraft = await f.readiness();
    expect(secondDraft).toMatchObject({ ready: false, rows: [{ reasonCode: "certification_outdated", changedAreas: ["comments"] }] });
    expect(secondDraft.rows).toEqual(firstDraft.rows);
    expect(secondDraft.reviewKey).not.toBe(firstDraft.reviewKey);
    await expect(f.officer.mutation(releaseFn, { ...f.tuple, reviewedKey: readiness.reviewKey!, confirmation })).rejects.toThrow("Roster changed");
    await f.admin.mutation(extrasApi.saveStudentReportCardExtrasEntry, { ...args, bundleValues: [{ bundleId, values: [
      { fieldId: "conduct", textValue: "Helpful" }, { fieldId: "times-present", numberValue: 25 },
    ] }] });
    await f.t.run(async ctx => {
      const band = await ctx.db.query("gradingBands").first();
      await ctx.db.patch(band!._id, { remark: "Excellent", version: 2 });
      await ctx.db.insert("sessionScoringPolicies", { schoolId, sessionId, version: 1, ca1Max: 20, ca2Max: 20, ca3Max: 20,
        examRawMax: 80, examContributionMax: 40, updatedAt: 1, updatedBy: adminId });
      await ctx.db.patch(termId, { defaultTimesSchoolOpened: 30 });
    });
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused, {
      releasesPaused: true, reason: "Release is paused for review",
    });
    const live = await getState();
    expect(live).toMatchObject({ canSaveDraftComments: true, canRecertify: true, drift: "outdated", releasesPaused: true,
      changedAreas: ["comments", "extras", "attendance", "grading_policy", "scoring_policy"],
      livePreview: { gradingPolicy: { source: "current", version: 2 } } });
    expect(await f.readiness()).toMatchObject({ ready: false, rows: [{ changedAreas: live.changedAreas }] });
    await expect(recertify()).rejects.toThrow("Report changed since review");
    await expect(recertify({ confirmation: "WRONG" })).rejects.toThrow("admission number");
    await expect(recertify({ reason: " short " })).rejects.toThrow("10-500 characters");
    const replacement = await recertify({ liveReviewedKey: live.liveReviewedKey! });
    expect(replacement).toMatchObject({ revision: 2, updatedPublishedRelease: false });
    const [previous, next] = await f.t.run(ctx => Promise.all([
      ctx.db.get(original._id), ctx.db.get(replacement.issuedReportCardId),
    ]));
    expect(previous).toEqual({ ...original, supersededByReportCardId: replacement.issuedReportCardId });
    expect(next).toMatchObject({ amendmentReason: "Checked updated term records", supersedesReportCardId: original._id,
      scoringPolicyVersion: 1, report: { revision: 2, certifiedAt: replacement.issuedAt, classTeacherComment: "Review your fractions",
        gradingPolicy: { source: "snapshot", version: 2 } } });
    expect(await getState()).toMatchObject({ drift: "current", liveReviewedKey: live.liveReviewedKey, liveReadinessBlockers: ["already_current"] });
    await expect(recertify({ liveReviewedKey: live.liveReviewedKey! })).rejects.toThrow("The issued report changed since review");
  });

  it("cannot add a late student to a released roster or publish an excluded student's report through re-certification", async () => {
    const f = await fixture();
    const releases = api.functions.academic.resultPublication;
    await f.certify();
    const excluded = await archiveCandidate(f, true);
    const { schoolId, classId, sessionId, termId, subjectId } = f.ids;
    const certify = async (studentId: typeof f.ids.studentId, admissionNumber: string) => {
      await f.t.run(async ctx => {
        const original = await ctx.db.query("assessmentRecords").first();
        if (!original) throw new Error("Missing base assessment");
        const { _id, _creationTime, ...scores } = original;
        await ctx.db.insert("assessmentRecords", { ...scores, studentId });
      });
      const args = { ...f.tuple, studentId };
      const preview = await f.admin.query(reportCards.getStudentReportCard, args);
      await f.admin.mutation(reportCards.certifyStudentReportCard, { ...args,
        confirmation: admissionNumber, reviewedKey: reportCardReviewKey(preview) });
    };
    await certify(excluded.studentId, "POLICY");
    await f.admin.mutation(releases.excludeStudent, { ...f.tuple, studentId: excluded.studentId,
      reason: "Reviewed the student's individual circumstances" });
    const ready = await f.readiness();
    const release = await f.officer.mutation(releaseFn, { ...f.tuple, confirmation, reviewedKey: ready.reviewKey! });
    const lateId = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", { schoolId, authId: "late-pupil", name: "Late pupil", role: "student",
        email: "late@test.invalid", createdAt: 1, updatedAt: 1 });
      const studentId = await ctx.db.insert("students", { schoolId, userId, classId, admissionNumber: "LATE", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("studentSubjectSelections", { schoolId, studentId, classId, sessionId, subjectId, createdAt: 1, updatedAt: 1 });
      return studentId;
    });
    await certify(lateId, "LATE");
    for (const [studentId, admissionNumber] of [[excluded.studentId, "POLICY"], [lateId, "LATE"]] as const) {
      await f.admin.mutation(reportCards.saveStudentReportCardComments, { studentId, sessionId, termId, classTeacherComment: "Later draft" });
      const reviewed = await f.admin.query(stateQuery, { ...f.tuple, studentId });
      const isLate = studentId === lateId;
      expect(reviewed).toMatchObject({ drift: "outdated", canRecertify: !isLate, requiresFamilyVisibilityAck: false,
        publication: { isIncluded: false }, liveReadinessBlockers: isLate ? ["not_included_in_release"] : [] });
      const args = { ...f.tuple, studentId, confirmation: admissionNumber, expectedPublicationId: release._id,
        expectedIssuedReportCardId: reviewed.issued!.id, liveReviewedKey: reviewed.liveReviewedKey!, reason: "Reviewed the updated comment" };
      const recertify = f.admin.mutation(reportCards.recertifyStudentReportCard, args);
      if (isLate) await expect(recertify).rejects.toThrow("not included in this class release");
      else await expect(recertify).resolves.toMatchObject({ revision: 2, updatedPublishedRelease: false });
    }
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").collect())).toHaveLength(1);
    expect(await f.t.run(ctx => ctx.db.query("issuedReportCards").collect())).toHaveLength(4);
    expect(await f.readiness()).toMatchObject({ ready: false, eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
  });

  it("classifies grading band edits and clears drift after reverting to the same content", async () => {
    const f = await fixture();
    await f.certify();
    const getState = () => f.admin.query(stateQuery, { ...f.tuple, studentId: f.ids.studentId });
    const original = await getState();
    expect(original).toMatchObject({ drift: "current", changedAreas: [], liveReadinessBlockers: ["already_current"] });
    await f.t.run(async ctx => {
      const band = await ctx.db.query("gradingBands").first();
      await ctx.db.patch(band!._id, { remark: "Excellent", version: 2 });
    });
    const changed = await getState();
    expect(changed).toMatchObject({ drift: "outdated", changedAreas: ["grading_policy"], canRecertify: true });
    expect(changed.livePreview?.results[0].remark).toBe("Excellent");
    expect(changed.liveReviewedKey).not.toBe(original.liveReviewedKey);
    await f.t.run(async ctx => {
      const band = await ctx.db.query("gradingBands").first();
      const issued = await ctx.db.query("issuedReportCards").first();
      await ctx.db.patch(band!._id, { remark: "Pass", version: 3 });
      await ctx.db.patch(issued!._id, { report: {
        ...issued!.report, templateId: undefined, generatedAt: 0, revision: 99,
        headTeacherSignatureUrl: "https://example.test/expired", scoringPolicyWarning: "Old warning",
      } });
    });
    expect(await getState()).toMatchObject({ drift: "current", changedAreas: [],
      liveReviewedKey: original.liveReviewedKey, canRecertify: false });
  });

  it("detects a cumulative change in an earlier term without changing the certified copy", async () => {
    const f = await fixture();
    const priorTermRecord = await f.t.run(async ctx => {
      const mark = await ctx.db.query("assessmentRecords").first();
      if (!mark) throw new Error("Missing current assessment");
      const { _id, _creationTime, ...scores } = mark;
      await ctx.db.patch(f.ids.termId, { startDate: 9, reportCardCalculationMode: "cumulative_annual" });
      const addTerm = (startDate: number, name: string) => ctx.db.insert("academicTerms", {
        schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, name, startDate, endDate: startDate + 1,
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const firstTerm = await addTerm(2, "First term");
      const secondTerm = await addTerm(4, "Second term");
      await ctx.db.insert("assessmentRecords", { ...scores, termId: secondTerm });
      return ctx.db.insert("assessmentRecords", { ...scores, termId: firstTerm });
    });
    await f.certify();
    await f.t.run(ctx => ctx.db.patch(priorTermRecord, { total: 73, ca1: 13 }));
    const args = { ...f.tuple, studentId: f.ids.studentId };
    const changed = await f.admin.query(stateQuery, args);
    expect(changed).toMatchObject({ drift: "outdated", changedAreas: ["scores"], canRecertify: true });
    expect(changed.livePreview?.results[0]).toMatchObject({ firstTermTotal: 73, currentTermTotal: 70 });
    expect((await f.admin.query(reportCards.getStudentReportCard, args)).results[0].firstTermTotal).toBe(70);

    await f.t.run(ctx => ctx.db.delete(priorTermRecord));
    const incomplete = await f.admin.query(stateQuery, args);
    expect(incomplete.liveReadinessBlockers).toContain("cumulative_incomplete");
    await expect(f.admin.mutation(api.functions.academic.reportCardManualAdjustments.saveManualAdjustmentsBulk, {
      ...args, entries: [{ subjectId: f.ids.subjectId, reset: false, includedTerms: ["first", "current"],
        reason: "Use the available marks" }],
    })).rejects.toThrow("Selected terms must have recorded scores");
  });

  it("resolves exactly 25 linked revisions but blocks overflow in staff and release reads", async () => {
    const f = await fixture();
    await f.certify();
    const args = { ...f.tuple, studentId: f.ids.studentId };
    const base = await f.t.run(async ctx => {
      const original = await ctx.db.query("issuedReportCards").first();
      if (!original) throw new Error("Missing original issuance");
      const { _id, _creationTime, ...snapshot } = original;
      await ctx.db.patch(_id, { revision: undefined });
      let previous = _id;
      for (let revision = 2; revision <= MAX_REVISIONS_PER_PERIOD; revision++) {
        const next = await ctx.db.insert("issuedReportCards", {
          ...snapshot, revision, supersedesReportCardId: previous, amendmentReason: "Private reason",
        });
        await ctx.db.patch(previous, { supersededByReportCardId: next });
        previous = next;
      }
      return { snapshot, tip: previous };
    });
    const resolved = await f.t.run(ctx => resolveStudentTermIssuedReports(ctx, {
      ...args, expectedSchoolId: f.ids.schoolId, expectedClassId: f.ids.classId,
    }));
    expect(resolved).toMatchObject({ status: "active", revision: 25, active: { _id: base.tip } });
    expect(await f.readiness()).toMatchObject({ ready: true, certifiedCount: 1 });
    expect(await f.admin.query(stateQuery, args)).toMatchObject({ issued: { id: base.tip, revision: 25, amendmentReason: "Private reason" },
      canRecertify: false, liveReadinessBlockers: expect.arrayContaining(["revision_limit_reached"]) });
    await expect(f.admin.mutation(reportCards.recertifyStudentReportCard, {
      ...args, expectedIssuedReportCardId: base.tip, expectedPublicationId: null, liveReviewedKey: "reviewed",
      confirmation: "STU-1", reason: "Correct a record after review",
    })).rejects.toThrow("revision limit has been reached");
    await f.t.run(async ctx => {
      const next = await ctx.db.insert("issuedReportCards", {
        ...base.snapshot, revision: 26, supersedesReportCardId: base.tip,
      });
      await ctx.db.patch(base.tip, { supersededByReportCardId: next });
    });
    await expect(f.admin.query(reportCards.getStudentReportCard, args)).rejects.toThrow("Conflicting report records");
    expect(await f.admin.query(stateQuery, args)).toMatchObject({ issued: null, drift: "unavailable", livePreview: null,
      liveReadinessBlockers: ["report_conflict", "revision_limit_reached"] });
    expect(await f.readiness()).toMatchObject({ ready: false, rows: [expect.objectContaining({ reasonCode: "report_conflict" })] });
  });
});

describe("report card sign-off assets", () => {
  const branding = api.functions.academic.schoolBranding;
  const reports = api.functions.academic.reportCards;
  const png = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer, fileName: "sign-off.png", contentType: "image/png" };
  const signature = "head_teacher_signature";
  const stamp = "school_stamp";

  it("validates bytes and access, proves ownership at apply, and deletes unused replacements", async () => {
    const f = await fixture();
    const target = { schoolId: f.ids.schoolId, assetKind: signature } as const;
    const save = (file = png) => f.admin.action(branding.saveSchoolReportAsset, { ...file, ...target });
    await expect(save({ ...png, bytes: new ArrayBuffer(8) })).rejects.toThrow(/valid PNG/);
    await expect(save({ ...png, bytes: new ArrayBuffer(768 * 1024 + 1) })).rejects.toThrow(/768 KB/);
    await expect(save({ ...png, contentType: "image/jpeg" })).rejects.toThrow(/valid PNG/);
    await expect(f.officer.action(branding.saveSchoolReportAsset, { ...png, ...target })).rejects.toThrow(/capability|Forbidden/);
    await expect(f.officer.mutation(branding.removeSchoolReportAsset, target)).rejects.toThrow(/capability|Forbidden/);
    await expect(f.admin.action(branding.saveSchoolReportAsset, { ...png, ...target, schoolId: f.ids.otherSchoolId })).rejects.toThrow(/Forbidden|membership/i);

    await save();
    const readSchool = () => f.t.run(ctx => ctx.db.get("schools", f.ids.schoolId));
    const initial = (await readSchool())?.headTeacherSignatureStorageId;
    if (!initial) throw new Error("Missing uploaded signature");
    await expect(f.t.run(ctx => assertStorageUnclaimed(ctx, initial))).rejects.toThrow(/owning purpose/);
    expect(await f.t.run(ctx => getSafeReportImageUrl(ctx, initial))).toBeNull();
    const apply = internal.functions.academic.schoolBranding.applySchoolReportAsset;
    await expect(f.admin.mutation(apply, {
      ...target, assetKind: stamp, userId: f.ids.adminId, storageId: initial,
      fileName: png.fileName, contentType: png.contentType,
    })).rejects.toThrow(/owning purpose/);
    await expect(f.officer.mutation(apply, {
      ...target, userId: f.ids.adminId, storageId: initial, fileName: png.fileName, contentType: png.contentType,
    })).rejects.toThrow(/capability|Forbidden/);

    await save({ ...png, fileName: "replacement.png" });
    const replacement = await readSchool();
    expect(replacement).toMatchObject({ headTeacherSignatureFileName: "replacement.png", headTeacherSignatureContentType: "image/png" });
    expect(replacement?.headTeacherSignatureStorageId).not.toBe(initial);
    expect(await f.t.run(ctx => ctx.db.system.get("_storage", initial))).toBeNull();

    await f.admin.mutation(branding.removeSchoolReportAsset, target);
    expect((await readSchool())?.headTeacherSignatureStorageId).toBeUndefined();
    expect(await f.admin.query(branding.getCurrentSchoolBranding, { schoolId: f.ids.schoolId })).toMatchObject({ headTeacherSignatureUrl: null });
  });

  it("hydrates live and released reports and retains both original images after replacement and removal", async () => {
    const f = await fixture();
    const { schoolId, studentId } = f.ids;
    const parentIdentity = { subject: "asset-parent", tokenIdentifier: "https://school.test|asset-parent" };
    await f.t.run(async ctx => {
      const parentUserId = await ctx.db.insert("users", {
        schoolId, authId: parentIdentity.subject, authTokenIdentifier: parentIdentity.tokenIdentifier,
        name: "Parent", email: "asset-parent@test.invalid", role: "parent", createdAt: 1, updatedAt: 1,
      });
      const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, isPrimaryContact: true,
        createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.patch("students", studentId, { familyId });
    });
    const parent = f.t.withIdentity(parentIdentity);
    const readParent = async () => (await parent.query(api.functions.portal.getWorkspaceData, {
      studentId, sessionId: f.ids.sessionId, termId: f.ids.termId, resultKind: "end_of_term",
    })).selectedReportCard;

    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", headTeacherName: "  Ada James " });
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School" });
    await f.admin.action(branding.saveSchoolReportAsset, { ...png, schoolId, assetKind: signature });
    await f.admin.action(branding.saveSchoolReportAsset, {
      ...png, schoolId, assetKind: stamp, bytes: new Uint8Array([...new Uint8Array(png.bytes), 1]).buffer,
    });
    const preview = await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId });
    const { headTeacherName, headTeacherSignatureUrl, schoolStampUrl } = preview;
    const original = { headTeacherName, headTeacherSignatureUrl, schoolStampUrl };
    expect(headTeacherName).toBe("Ada James");
    expect(headTeacherSignatureUrl).toMatch(/^https?:/);
    expect(schoolStampUrl).toMatch(/^https?:/);
    expect(schoolStampUrl).not.toBe(headTeacherSignatureUrl);
    expect(await f.admin.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject(original);
    expect(await parent.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject({ headTeacherSignatureUrl: null, schoolStampUrl: null });

    await f.certify();
    expect(await readParent()).toBeNull();
    const snapshot = await f.t.run(ctx => ctx.db.query("issuedReportCards")
      .withIndex("by_student_session_term", q => q.eq("studentId", studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique());
    if (!snapshot?.headTeacherSignatureStorageId || !snapshot.schoolStampStorageId) throw new Error("Missing issued assets");
    const { headTeacherSignatureStorageId: signatureId, schoolStampStorageId: stampId } = snapshot;
    expect(snapshot.report).toMatchObject({ headTeacherName: "Ada James", headTeacherSignatureUrl: null, schoolStampUrl: null });

    await f.admin.action(branding.saveSchoolReportAsset, {
      ...png, schoolId, assetKind: signature, fileName: "later-signature.png",
      bytes: new Uint8Array([...new Uint8Array(png.bytes), 2]).buffer,
    });
    await f.admin.mutation(branding.removeSchoolReportAsset, { schoolId, assetKind: stamp });
    const current = await f.admin.query(branding.getCurrentSchoolBranding, { schoolId });
    expect(current?.headTeacherSignatureUrl).not.toBe(headTeacherSignatureUrl);
    expect(current?.schoolStampUrl).toBeNull();
    for (const storageId of [signatureId, stampId]) {
      expect(await f.t.run(ctx => ctx.db.system.get("_storage", storageId))).not.toBeNull();
      await expect(f.t.run(ctx => assertStorageUnclaimed(ctx, storageId))).rejects.toThrow(/owning purpose/);
    }
    expect(await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId })).toMatchObject(original);
    expect((await f.admin.query(reports.getClassReportCards, f.tuple))[0]).toMatchObject(original);
    await f.t.run(async (ctx) => {
      const claims = await collectStorageClaimInventory(ctx, [signatureId, stampId]);
      expect(claims.get(signatureId)).toMatchObject([{ schoolId, purpose: "issuedReportSignatureReference" }]);
      expect(claims.get(stampId)).toMatchObject([{ schoolId, purpose: "issuedReportStampReference" }]);
    });

    const reviewed = await f.readiness();
    expect(reviewed).toMatchObject({ ready: true, rows: [{ changedAreas: [] }] });
    expect(await f.admin.query(reports.getStudentReportCardCertificationState, { ...f.tuple, studentId }))
      .toMatchObject({ drift: "current", changedAreas: [] });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: reviewed.reviewKey!, confirmation,
    });
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", headTeacherName: "" });
    expect(await readParent()).toMatchObject(original);

    await f.t.run(ctx => ctx.db.patch("schools", f.ids.otherSchoolId, { schoolStampStorageId: stampId }));
    expect(await f.t.query(internal.functions.academic.tenantPurge.collectRetainedSchoolStorageInternal, {
      deletedSchoolId: schoolId, candidateStorageIds: [signatureId, stampId],
    })).toEqual([stampId]);
    expect(await readParent()).toMatchObject({ ...original, schoolStampUrl: null });
    expect(await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId })).toMatchObject({ ...original, schoolStampUrl: null });
  }, 15_000);

  it("persists the school report card template and freezes it on certified and released reports", async () => {
    const f = await fixture();
    const { schoolId, studentId } = f.ids;
    const parentIdentity = { subject: "template-parent", tokenIdentifier: "https://school.test|template-parent" };
    await f.t.run(async ctx => {
      const parentUserId = await ctx.db.insert("users", {
        schoolId, authId: parentIdentity.subject, authTokenIdentifier: parentIdentity.tokenIdentifier,
        name: "Parent", email: "template-parent@test.invalid", role: "parent", createdAt: 1, updatedAt: 1,
      });
      const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId, isPrimaryContact: true,
        createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.patch("students", studentId, { familyId });
    });
    const parent = f.t.withIdentity(parentIdentity);

    expect(await f.admin.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject({
      reportCardTemplateId: "classic",
    });
    expect(await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId })).toMatchObject({
      templateId: "classic",
    });

    await expect(
      f.officer.mutation(branding.updateSchoolProfile, { schoolId, name: "School", reportCardTemplateId: "modern" }),
    ).rejects.toThrow(/capability|Forbidden/);

    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", reportCardTemplateId: "modern" });
    // Calling updateSchoolProfile without reportCardTemplateId preserves the chosen template.
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School" });
    expect(await f.admin.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject({
      reportCardTemplateId: "modern",
    });
    expect(await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId })).toMatchObject({
      templateId: "modern",
    });

    await f.certify();
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", reportCardTemplateId: "classic" });
    expect(await f.admin.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject({
      reportCardTemplateId: "classic",
    });
    expect(await f.admin.query(reports.getStudentReportCard, { ...f.tuple, studentId })).toMatchObject({
      templateId: "modern",
    });

    expect(await f.readiness()).toMatchObject({ ready: false, rows: [{ reasonCode: "certification_outdated", changedAreas: ["presentation"] }] });
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", reportCardTemplateId: "modern" });
    const reviewed = await f.readiness();
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: reviewed.reviewKey!, confirmation,
    });
    await f.admin.mutation(branding.updateSchoolProfile, { schoolId, name: "School", reportCardTemplateId: "classic" });
    const workspace = await parent.query(api.functions.portal.getWorkspaceData, {
      studentId, sessionId: f.ids.sessionId, termId: f.ids.termId, resultKind: "end_of_term",
    });
    expect(workspace.selectedReportCard).toMatchObject({ templateId: "modern" });

    // An authorized class with no enrolled students returns an empty batch rather than throwing.
    const emptyClassId = await f.t.run((ctx) =>
      ctx.db.insert("classes", { schoolId, name: "Empty Class", level: "Junior", createdAt: 2, updatedAt: 2 }),
    );
    expect(
      await f.admin.query(reports.getClassReportCards, {
        schoolId, classId: emptyClassId, sessionId: f.ids.sessionId, termId: f.ids.termId,
      }),
    ).toEqual([]);
  }, 15_000);
});

async function multiSubjectClass(cumulative = false) {
  const f = await fixture(cumulative ? CLASS_RESULT_READ_LIMITS : undefined);
  const earlierTerms = cumulative ? await f.t.run(async ctx => {
    const first = await ctx.db.query("assessmentRecords").first();
    if (!first) throw new Error("Missing current assessment");
    const { _id, _creationTime, ...scores } = first;
    await ctx.db.patch(f.ids.termId, { startDate: 6, reportCardCalculationMode: "cumulative_annual" });
    const earlier = [];
    for (const [name, startDate] of [["First", 2], ["Second", 4]] as const) {
      const termId = await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId,
        name, startDate, endDate: startDate + 1, isActive: false, createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("assessmentRecords", { ...scores, termId });
      earlier.push(termId);
    }
    return earlier;
  }) : [];
  await f.certify();
  const studentIds = await f.t.run(async ctx => {
    const snapshot = (await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q =>
      q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique())!;
    const assessment = (await ctx.db.query("assessmentRecords").withIndex("by_student_and_session", q =>
      q.eq("schoolId", f.ids.schoolId).eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId)).first())!;
    const { _id: _recordId, _creationTime: _recordTime, ...record } = assessment;
    const { _id: _snapshotId, _creationTime: _snapshotTime, ...issued } = snapshot;
    const subjectIds = [f.ids.subjectId];
    for (let i = 1; i < 11; i++) {
      const subjectId = await ctx.db.insert("subjects", { schoolId: f.ids.schoolId,
        name: `Subject ${i}`, code: `SUB${i}`, createdAt: 1, updatedAt: 1 });
      subjectIds.push(subjectId);
      await ctx.db.insert("classSubjects", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        subjectId, createdAt: 1, updatedAt: 1 });
    }
    const students = [f.ids.studentId];
    for (let i = 1; i < (cumulative ? 80 : 50); i++) {
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: `capacity-${i}`,
        name: `Student ${i}`, email: `capacity-${i}@test.invalid`, role: "student", createdAt: 1, updatedAt: 1 });
      students.push(await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        userId, admissionNumber: `CAP-${i}`, createdAt: 1, updatedAt: 1 }));
    }
    for (const [i, studentId] of students.entries()) {
      for (const [j, subjectId] of subjectIds.entries()) {
        if (i === 0 && j === 0) continue;
        await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId,
          classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId, createdAt: 1, updatedAt: 1 });
        for (const termId of [f.ids.termId, ...earlierTerms]) {
          await ctx.db.insert("assessmentRecords", { ...record, studentId, subjectId, termId });
        }
      }
      const name = i ? `Student ${i}` : "Student";
      const report = { ...issued.report,
        student: { ...issued.report.student, _id: studentId, name, displayName: name, admissionNumber: i ? `CAP-${i}` : "STU-1" },
        results: subjectIds.map((subjectId, j) => ({ ...issued.report.results[0], subjectId,
          subjectName: j ? `Subject ${j}` : "Math", subjectCode: j ? `SUB${j}` : "MAT" })),
        summary: { ...issued.report.summary, totalSubjects: 11, recordedSubjects: 11,
          totalScore: 770, averageScore: 70, pendingSubjects: 0 },
      };
      if (i === 0) await ctx.db.patch(snapshot._id, { report });
      else await ctx.db.insert("issuedReportCards", { ...issued, studentId, report });
    }
    return students;
  });
  return { ...f, studentIds };
}

async function archiveCandidate(f: Awaited<ReturnType<typeof fixture>>, withSubject = false) {
  return f.t.run(async ctx => {
    const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "policy-pupil",
      name: "Policy pupil", email: "policy-pupil@test.invalid", role: "student", createdAt: 1, updatedAt: 1 });
    const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
      userId, admissionNumber: "POLICY", createdAt: 1, updatedAt: 1 });
    if (withSubject) await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId,
      classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
    return { studentId, userId };
  });
}

async function futureCandidate(f: Awaited<ReturnType<typeof fixture>>, withSubject = false) {
  const pupil = await archiveCandidate(f, withSubject);
  await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, { studentId: pupil.studentId });
  const archivedAt = await f.t.run(async ctx => {
    const student = await ctx.db.get(pupil.studentId);
    if (student?.archivedAt === undefined) throw new Error("Missing archive event");
    await ctx.db.patch(f.ids.termId, { startDate: student.archivedAt + 1, endDate: student.archivedAt + 100000 });
    return student.archivedAt;
  });
  return { ...pupil, archivedAt };
}

describe("class release lifecycle", () => {
  const releases = api.functions.academic.resultPublication;
  const jobs = internal.functions.academic.resultPublication;
  const revokeConfirmation = "I understand that revoking this release hides these reports from families and cancels unsent parent emails.";

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function releaseArgs(f: Awaited<ReturnType<typeof fixture>>) {
    const { reviewKey } = await f.readiness();
    if (!reviewKey) throw new Error("Missing review key");
    return { ...f.tuple, reviewedKey: reviewKey, confirmation };
  }

  it.each([["withdraw", "withdrawn", "Withdrawn"], ["suspend", "suspended", "Suspended"]] as const)(
    "freezes pre-term %s without marks or subjects, retains revoked evidence and allows re-release", async (action, status, label) => {
      const f = await fixture();
      const { studentId } = await archiveCandidate(f);
      const departureDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const termStartDate = Date.parse(`${departureDay}T23:59:59.999Z`) + 1;
      await f.t.run(ctx => ctx.db.patch(f.ids.termId, { startDate: termStartDate }));
      await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
        studentId, action, expectedRevision: 0, operationKey: action, reason: "Reviewed student departure", effectiveDay: departureDay,
      });
      await f.certify();
      const row = { studentId, status: "excluded", exclusionSource: "departed_before_term", reasonCode: "departed_before_term",
        reason: `${label} before this term began.`, departureStatus: status, departureDay, archivedAt: null,
        termStartDate, canExclude: false, canRestore: false, approvedByName: null };
      const readExclusions = () => f.t.run(ctx => ctx.db.query("classResultExclusions").collect());
      expect(await f.readiness()).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1,
        rows: expect.arrayContaining([expect.objectContaining(row)]) });
      expect(await readExclusions()).toEqual([]);
      const publication = await f.officer.mutation(releases.releaseClassResults, await releaseArgs(f));
      const [exclusion] = await readExclusions();
      expect(exclusion).toMatchObject({ source: "departed_before_term", publicationId: publication._id,
        frozenAt: publication.releasedAt, policyVersion: 1, departureStatus: status, departureDay, termStartDate,
        departurePeriodId: expect.any(String), departureEventId: expect.any(String) });
      expect(exclusion).not.toHaveProperty("approvedBy");
      expect((await f.readiness()).rows).toEqual(expect.arrayContaining([expect.objectContaining({ ...row, activeExclusionId: null })]));
      const individualArgs = { ...f.tuple, exclusionId: exclusion._id };
      expect(await f.admin.query(releases.getIndividualReleaseReview, individualArgs)).toMatchObject({
        unavailableReason: "Only students manually excluded from this live class release can be released individually.",
      });
      await expect(f.admin.mutation(releases.releaseExcludedStudent, {
        ...individualArgs, reviewedKey: "not-a-usable-key", reason: "Reviewed the student's clearance",
        confirmation: true, notifyFamily: false,
      })).rejects.toThrow("Only students manually excluded");
      await f.admin.mutation(releases.revokeClassRelease, { ...f.tuple, confirmation: revokeConfirmation,
        reason: "Review and release the class again" });
      await expect(f.admin.mutation(releases.restoreExcludedStudent, { ...f.tuple, studentId,
        exclusionId: exclusion._id, reason: "Attempt to restore frozen departure",
        confirmation: "I reviewed this student and want to restore them to the class release roster." }))
        .rejects.toThrow("Policy exclusions cannot be restored");
      expect(await f.readiness()).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1,
        rows: expect.arrayContaining([expect.objectContaining(row)]) });
      const next = await f.officer.mutation(releases.releaseClassResults, await releaseArgs(f));
      expect(next._id).not.toBe(publication._id);
      expect((await readExclusions()).map(record => record.source === "departed_before_term" && record.publicationId))
        .toEqual([publication._id, next._id]);
      expect((await f.readiness()).rows).toEqual(expect.arrayContaining([expect.objectContaining(row)]));
    });

  it.each(["same day", "after start", "with marks", "with an issued report", "without a date", "without a matching closing event"] as const)(
    "leaves a departure %s blocked and reviewable", async scenario => {
      const f = await fixture();
      const { studentId } = await archiveCandidate(f);
      const departureDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const startOfDay = Date.parse(departureDay);
      const termStartDate = scenario === "same day" ? startOfDay + 18 * 3_600_000 :
        scenario === "after start" ? startOfDay - 1 : startOfDay + 86_400_000;
      await f.t.run(ctx => ctx.db.patch(f.ids.termId, { startDate: termStartDate }));
      if (scenario === "without a date") {
        await f.t.run(ctx => ctx.db.patch(studentId, { enrollmentStatus: "suspended" }));
      } else {
        await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
          studentId, action: "suspend", expectedRevision: 0, operationKey: "suspend", reason: "Reviewed suspension", effectiveDay: departureDay,
        });
      }
      await f.t.run(async ctx => {
        if (scenario === "without a matching closing event") {
          const event = await ctx.db.query("studentEnrollmentEvents").unique();
          if (!event) throw new Error("Missing departure fixture");
          await ctx.db.patch(event._id, { effectiveDay: "2000-01-01" });
        }
        if (scenario === "with marks") {
          const record = await ctx.db.query("assessmentRecords").unique();
          if (!record) throw new Error("Missing marks fixture");
          const { _id, _creationTime, ...marks } = record;
          await ctx.db.insert("assessmentRecords", { ...marks, studentId });
        }
      });
      await f.certify();
      if (scenario === "with an issued report") await f.t.run(async ctx => {
        const issued = await ctx.db.query("issuedReportCards").unique();
        if (!issued) throw new Error("Missing issued report fixture");
        const { _id, _creationTime, report, ...record } = issued;
        await ctx.db.insert("issuedReportCards", { ...record, studentId, report: { ...report,
          student: { ...report.student, _id: studentId, admissionNumber: "POLICY" } } });
      });
      expect(await f.readiness()).toMatchObject({ ready: false, excludedCount: 0, rows: expect.arrayContaining([
        expect.objectContaining({ studentId, status: "blocked", reason: "Enrollment status needs review", canExclude: true,
          exclusionSource: null, departureDay: null, departureStatus: null }),
      ]) });
    });

  it("validates scheduled times, cancels cooldown jobs without freezing or emailing, and allows a new release", async () => {
    const f = await fixture();
    await f.certify();
    const archived = await futureCandidate(f);
    const args = await releaseArgs(f);
    for (const scheduledFor of [undefined, Date.now(), NaN, Date.now() + 366 * 86_400_000]) {
      await expect(f.officer.mutation(releases.releaseClassResults, { ...args, mode: "scheduled", scheduledFor }))
        .rejects.toThrow("Choose a release time in the future");
    }
    const endsAt = Date.now() + 10 * 60_000;
    const scheduled = await f.officer.mutation(releases.releaseClassResults, { ...args, mode: "cooldown", notifyParents: true });
    expect(scheduled).toMatchObject({ status: "scheduled", cooldownEndsAt: endsAt, scheduledFor: endsAt, excludedCount: 1 });
    await expect(f.officer.mutation(releases.releaseClassResults, args)).rejects.toThrow("Cancel the existing scheduled release");
    expect(await f.read()).toBeNull();
    await f.officer.mutation(releases.cancelScheduledClassRelease, f.tuple);
    vi.setSystemTime(endsAt);
    await f.t.mutation(jobs.executeScheduledClassRelease, { publicationId: scheduled._id });
    const data = await f.t.run(async ctx => ({
      publication: await ctx.db.get(scheduled._id),
      job: scheduled.scheduledJobId ? await ctx.db.system.get(scheduled.scheduledJobId) : null,
      pins: await ctx.db.query("classResultPublicationStudents").collect(),
      exclusions: await ctx.db.query("classResultExclusions").collect(),
      campaigns: await ctx.db.query("commsCampaigns").collect(),
      audits: (await ctx.db.query("auditEvents").collect()).filter(row => row.targetId === scheduled._id),
    }));
    expect(data).toMatchObject({ publication: { status: "cancelled" }, job: { state: { kind: "canceled" } },
      pins: [], exclusions: [], campaigns: [] });
    expect(data.publication?.scheduledJobId).toBeUndefined();
    expect(data.audits).toMatchObject([
      { action: "result_release.schedule", alertTier: "tier1_critical" },
      { action: "result_release.cancel_schedule", alertTier: "tier1_critical" },
    ]);
    const active = await f.officer.mutation(releases.releaseClassResults, await releaseArgs(f));
    expect(active).toMatchObject({ status: "released", excludedCount: 1 });
    expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").unique()))
      .toMatchObject({ publicationId: active._id, studentId: archived.studentId });
    expect((await f.officer.query(releases.listReleasedClasses, { paginationOpts: { cursor: null, numItems: 8 } })).page)
      .toMatchObject([{ id: active._id, status: "released" }]);
  });

  it.each(["marks changed", "re-certified", "paused", "archived"] as const)("fails closed when the scheduled release is %s", async change => {
    const f = await fixture();
    await f.certify();
    const scheduledFor = Date.now() + 30_000;
    const scheduled = await f.officer.mutation(releases.releaseClassResults, {
      ...await releaseArgs(f), mode: "scheduled", scheduledFor, notifyParents: true,
    });
    if (change === "marks changed" || change === "re-certified") await f.t.run(async ctx => {
      const row = await ctx.db.query("assessmentRecords").unique();
      if (!row) throw new Error("Missing assessment fixture");
      await ctx.db.patch(row._id, { ca1: 11, total: 71 });
    });
    if (change === "re-certified") {
      const reportCards = api.functions.academic.reportCards;
      const student = { ...f.tuple, studentId: f.ids.studentId };
      const state = await f.admin.query(reportCards.getStudentReportCardCertificationState, student);
      await f.admin.mutation(reportCards.recertifyStudentReportCard, { ...student, expectedPublicationId: null,
        expectedIssuedReportCardId: state.issued!.id, liveReviewedKey: state.liveReviewedKey!,
        confirmation: "STU-1", reason: "Corrected the assessment before release" });
    }
    if (change === "paused") await f.admin.mutation(releases.setReleasesPaused, {
      releasesPaused: true, reason: "Pause publication for review",
    });
    if (change === "archived") await f.t.run(ctx => ctx.db.patch(f.ids.termId, { isArchived: true }));
    vi.setSystemTime(scheduledFor);
    await f.t.mutation(jobs.executeScheduledClassRelease, { publicationId: scheduled._id });
    const data = await f.t.run(async ctx => ({
      publication: await ctx.db.get(scheduled._id), pins: await ctx.db.query("classResultPublicationStudents").collect(),
      campaigns: await ctx.db.query("commsCampaigns").collect(), deliveries: await ctx.db.query("commsDeliveries").collect(),
      audits: (await ctx.db.query("auditEvents").collect()).filter(row => row.targetId === scheduled._id),
    }));
    const reason = change === "paused" ? /paused/ : /changed or are no longer ready/;
    expect(data).toMatchObject({ publication: { status: "cancelled", autoReleaseBlockedReason: expect.stringMatching(reason) },
      pins: [], campaigns: [], deliveries: [] });
    expect(data.publication?.scheduledJobId).toBeUndefined();
    expect(data.audits).toContainEqual(expect.objectContaining({ action: "result_release.auto_release_blocked", outcome: "failed", alertTier: "tier1_critical" }));
    expect(await f.readiness()).toMatchObject({ activePublication: null, released: null, ready: change === "paused" || change === "re-certified",
      latestBlockedScheduledRelease: { _id: scheduled._id, autoReleaseBlockedReason: expect.stringMatching(reason) } });
    expect(await f.read()).toBeNull();
  });

  it("requeues a missed due job once and does not enqueue a future release", async () => {
    const f = await fixture();
    await f.certify();
    const scheduledFor = Date.now() + 30_000;
    const scheduled = await f.officer.mutation(releases.releaseClassResults, {
      ...await releaseArgs(f), mode: "scheduled", scheduledFor,
    });
    await f.t.run(async ctx => {
      if (!scheduled.scheduledJobId) throw new Error("Missing release job");
      await ctx.scheduler.cancel(scheduled.scheduledJobId);
    });
    await f.t.mutation(jobs.recoverScheduledClassReleases, {});
    expect((await f.t.run(ctx => ctx.db.get(scheduled._id)))?.scheduledJobId).toBe(scheduled.scheduledJobId);
    vi.setSystemTime(scheduledFor + 1);
    await f.t.mutation(jobs.recoverScheduledClassReleases, {});
    const recovered = await f.t.run(ctx => ctx.db.get(scheduled._id));
    expect(recovered?.scheduledJobId).toEqual(expect.any(String));
    expect(recovered?.scheduledJobId).not.toBe(scheduled.scheduledJobId);
    await f.t.mutation(jobs.recoverScheduledClassReleases, {});
    expect((await f.t.run(ctx => ctx.db.get(scheduled._id)))?.scheduledJobId).toBe(recovered?.scheduledJobId);
    await vi.advanceTimersByTimeAsync(0);
    await f.t.finishInProgressScheduledFunctions();
    expect((await f.t.run(ctx => ctx.db.get(scheduled._id)))?.status).toBe("released");
    expect(await f.read()).not.toBeNull();
  });

  it("checks revoke authority and confirmation, stops the linked email, and recertifies and freezes a new release", async () => {
    const f = await fixture();
    await f.certify();
    const pupil = await futureCandidate(f);
    await f.t.run(async ctx => {
      const schoolId = f.ids.schoolId;
      const actor = { schoolId, createdBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1 };
      for (const [label, studentId] of [["included", f.ids.studentId], ["excluded", pupil.studentId]] as const) {
        const familyId = await ctx.db.insert("families", { ...actor, name: label });
        const parentUserId = await ctx.db.insert("users", { schoolId, createdAt: 1, updatedAt: 1, role: "parent",
          authId: label, name: label, email: `${label}@school.test` });
        await ctx.db.insert("familyMembers", { ...actor, familyId, parentUserId, isPrimaryContact: true });
        await ctx.db.patch(studentId, { familyId });
      }
    });
    const options = { ...f.tuple, reason: "  Marks require another review  ", confirmation: revokeConfirmation };
    const previous = await f.officer.mutation(releases.releaseClassResults, { ...await releaseArgs(f), notifyParents: true });
    expect(await f.officer.query(releases.getReleaseContext, {})).toMatchObject({
      canRevokeRelease: false, canSendParentEmails: true, schoolTimezone: "Africa/Lagos", defaultReleaseTime: "08:00",
    });
    expect(await f.t.run(ctx => ctx.db.query("commsDeliveries").collect())).toMatchObject([
      { recipientEmail: "included@school.test", campaignId: previous.emailCampaignId, state: "pending" },
    ]);
    await expect(f.officer.mutation(releases.revokeClassRelease, options)).rejects.toThrow("academic.report_cards.revoke_release");
    await expect(f.admin.mutation(releases.revokeClassRelease, { ...options, reason: "short" })).rejects.toThrow("10-500 characters");
    await expect(f.admin.mutation(releases.revokeClassRelease, { ...options, confirmation: "yes" })).rejects.toThrow("Confirm revoking");
    await f.admin.mutation(releases.revokeClassRelease, options);
    const data = await f.t.run(async ctx => ({
      revoked: await ctx.db.get(previous._id), campaign: await ctx.db.query("commsCampaigns").unique(),
      delivery: await ctx.db.query("commsDeliveries").unique(),
      audit: (await ctx.db.query("auditEvents").collect()).find(row => row.action === "result_release.revoke"),
    }));
    expect(data).toMatchObject({
      revoked: { status: "revoked", revokedBy: f.ids.adminId, revocationReason: "Marks require another review" },
      campaign: { status: "cancelled" }, delivery: { state: "cancelled" },
      audit: { alertTier: "tier1_critical", targetId: previous._id, outcome: "success" },
    });
    expect(await f.read()).toBeNull();
    expect(await f.readiness()).toMatchObject({ latestRevokedRelease: { _id: previous._id }, activePublication: null, ready: true });

    const reports = api.functions.academic.reportCards;
    const student = { ...f.tuple, studentId: f.ids.studentId };
    await f.admin.mutation(reports.saveStudentReportCardComments, { studentId: student.studentId,
      sessionId: student.sessionId, termId: student.termId, classTeacherComment: "Updated after recall" });
    const state = await f.admin.query(reports.getStudentReportCardCertificationState, student);
    expect(state).toMatchObject({ publication: null, drift: "outdated", canRecertify: true });
    const correction = { ...student, expectedPublicationId: null, expectedIssuedReportCardId: state.issued!.id,
      liveReviewedKey: state.liveReviewedKey!, reason: "Corrected the teacher comment", confirmation: "STU-1" };
    await expect(f.admin.mutation(reports.recertifyStudentReportCard, { ...correction, notifyParents: true }))
      .rejects.toThrow("Release the class results before notifying parents");
    const revision = await f.admin.mutation(reports.recertifyStudentReportCard, correction);
    expect(revision).toMatchObject({ revision: 2, updatedPublishedRelease: false });
    expect(revision.emailCampaignId).toBeUndefined();
    const again = await f.officer.mutation(releases.releaseClassResults, await releaseArgs(f));
    expect(again._id).not.toBe(previous._id);
    expect(await f.read()).toMatchObject({ _id: revision.issuedReportCardId, revision: 2 });
    expect(await f.readiness()).toMatchObject({ latestRevokedRelease: null, activePublication: { _id: again._id },
      rows: expect.arrayContaining([expect.objectContaining({ studentId: pupil.studentId, status: "excluded" })]) });
    const history = await f.t.run(async ctx => ({
      previous: await ctx.db.get(previous._id), pins: await ctx.db.query("classResultPublicationStudents").collect(),
      exclusions: await ctx.db.query("classResultExclusions").collect(),
    }));
    expect(history.previous).toEqual(data.revoked);
    expect(history.pins).toMatchObject([{ publicationId: previous._id, issuedReportCardId: state.issued!.id },
      { publicationId: again._id, issuedReportCardId: revision.issuedReportCardId }]);
    expect(history.exclusions).toMatchObject([{ publicationId: previous._id }, { publicationId: again._id }]);

    // Revoking a release also cancels queued post-release amendment emails and blocks retrying them.
    await f.admin.mutation(reports.saveStudentReportCardComments, {
      studentId: student.studentId, sessionId: student.sessionId, termId: student.termId,
      classTeacherComment: "Post-release correction before recall",
    });
    const postState = await f.admin.query(reports.getStudentReportCardCertificationState, student);
    const amended = await f.admin.mutation(reports.recertifyStudentReportCard, {
      ...student,
      expectedPublicationId: again._id,
      expectedIssuedReportCardId: postState.issued!.id,
      liveReviewedKey: postState.liveReviewedKey!,
      reason: "Corrected remark after second release",
      confirmation: "STU-1",
      acknowledgeFamilyVisibility: true,
      notifyParents: true,
    });
    expect(amended.emailCampaignId).toBeDefined();
    await f.admin.mutation(releases.revokeClassRelease, options);
    const amendmentCampaign = await f.t.run(ctx => ctx.db.get(amended.emailCampaignId!));
    expect(amendmentCampaign).toMatchObject({
      status: "cancelled",
      sourceType: "classResultPublications",
      sourceId: String(again._id),
    });
    await f.t.run(ctx => ctx.db.patch(amended.emailCampaignId!, { status: "completed_with_errors", failedCount: 1 }));
    await expect(
      f.admin.mutation(api.functions.academic.comms.retryFailedCommsDeliveries, {
        schoolId: f.ids.schoolId,
        campaignId: amended.emailCampaignId!,
      }),
    ).rejects.toThrow("released result");
  });
});

const archiveContext = api.functions.academic.studentEnrollment.getStudentArchiveContext;
const archiveStudent = api.functions.academic.studentEnrollment.archiveStudent;

describe("archive and result release policy", () => {
  it.each([false, true])("atomically archives and manually excludes with subjects=%s", async withSubject => {
    const f = await fixture(); await f.certify();
    const pupil = await archiveCandidate(f, withSubject);
    await f.t.run(ctx => ctx.db.insert("schoolEnrollmentCounts", { schoolId: f.ids.schoolId, currentStudentCount: 2, updatedAt: 1 }));
    const context = await f.admin.query(archiveContext, { schoolId: f.ids.schoolId, studentId: pupil.studentId });
    expect(context).toMatchObject({ canArchiveAndExclude: true, offer: { ...f.tuple } });
    expect(JSON.stringify(context)).not.toContain("totalScore");
    await f.admin.mutation(archiveStudent, { schoolId: f.ids.schoolId, studentId: pupil.studentId,
      resultExclusion: { ...f.tuple, reviewedKey: context.offer!.reviewedKey!, reason: "  Left school during the current term  " } });
    const state = await f.t.run(async ctx => ({ student: await ctx.db.get(pupil.studentId), user: await ctx.db.get(pupil.userId),
      counts: await ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).unique(),
      exclusions: await ctx.db.query("classResultExclusions").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
      audits: await ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect() }));
    expect(state.student).toMatchObject({ isArchived: true, archivedBy: f.ids.adminId });
    expect(state.user).toMatchObject({ isArchived: true, archivedAt: state.student?.archivedAt, archivedBy: f.ids.adminId });
    expect(state.counts?.currentStudentCount).toBe(1);
    expect(state.exclusions).toEqual([expect.objectContaining({ source: "manual", studentId: pupil.studentId,
      approvedBy: f.ids.adminId, reason: "Left school during the current term" })]);
    expect(state.audits.filter(a => a.targetId === pupil.studentId).map(a => a.action).sort())
      .toEqual(["result_release.exclude", "student.archive"]);
    expect((await f.readiness()).rows.find(r => r.studentId === pupil.studentId))
      .toMatchObject({ status: "excluded", exclusionSource: "manual", approvedByName: "Admin" });
    expect(await f.readiness()).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1 });
  });

  it.each(["short reason", "long reason", "stale account", "stale class", "stale term", "released", "already excluded", "officer", "foreign school", "counter failure", "late audit failure"])(
    "rejects combined %s without partial archive, count, exclusion or audit writes", async failure => {
      const f = await fixture(); await f.certify();
      const pupil = await archiveCandidate(f, true);
      const context = await f.admin.query(archiveContext, { studentId: pupil.studentId });
      const reviewedKey = context.offer!.reviewedKey!;
      await f.t.run(async ctx => {
        await ctx.db.insert("schoolEnrollmentCounts", { schoolId: f.ids.schoolId,
          currentStudentCount: failure === "counter failure" ? 0 : 2, updatedAt: 1 });
        if (failure === "stale account") await ctx.db.patch(pupil.userId, { updatedAt: 99 });
        if (failure === "stale class") await ctx.db.patch(pupil.studentId, { classId: f.ids.otherClassId });
        if (failure === "stale term") await ctx.db.patch(f.ids.termId, { startDate: 3 });
        if (failure === "released") await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId,
          ...f.tuple, releasedAt: Date.now(), releasedBy: f.ids.adminId, reviewKey: "other", eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
        if (failure === "already excluded") await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId,
          ...f.tuple, studentId: pupil.studentId, reason: "Previously reviewed exclusion", approvedBy: f.ids.adminId, approvedAt: 1 });
      });
      const snapshot = () => f.t.run(async ctx => ({ student: await ctx.db.get(pupil.studentId), user: await ctx.db.get(pupil.userId),
        counts: await ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
        exclusions: await ctx.db.query("classResultExclusions").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
        audits: await ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect() }));
      const before = await snapshot();
      const originalAudit = auditBackend.recordAuditEventHelper;
      const injectedFailure = failure === "late audit failure" ? vi.spyOn(auditBackend, "recordAuditEventHelper")
        .mockImplementation(async (ctx, args) => {
          const result = await originalAudit(ctx, args);
          if (args.action === "result_release.exclude") throw new Error("Injected exclusion audit failure");
          return result;
        }) : null;
      try {
        await expect((failure === "officer" ? f.officer : f.admin).mutation(archiveStudent, {
          schoolId: failure === "foreign school" ? f.ids.otherSchoolId : f.ids.schoolId, studentId: pupil.studentId,
          resultExclusion: { ...f.tuple, reviewedKey,
            reason: failure === "short reason" ? "too short" : failure === "long reason" ? "x".repeat(501) : "Reviewed departure during this term" },
        })).rejects.toThrow(failure === "late audit failure" ? "Injected exclusion audit failure" : undefined);
        expect(await snapshot()).toEqual(before);
      } finally { injectedFailure?.mockRestore(); }
    });

  it.each([false, true])("computes future policy without writes with session subjects=%s and freezes truthful provenance", async withSubject => {
    const f = await fixture(); await f.certify();
    const pupil = await futureCandidate(f, withSubject);
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
    expect(ready.rows.find(r => r.studentId === pupil.studentId)).toMatchObject({ status: "excluded", reasonCode: "archived_before_term",
      exclusionSource: "archived_before_term", approvedByName: null, canExclude: false, archivedAt: pupil.archivedAt,
      termStartDate: pupil.archivedAt + 1 });
    expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").collect())).toEqual([]);
    const args = { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation };
    const [publication, repeated] = await Promise.all([
      f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, args),
      f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, args),
    ]);
    expect(repeated._id).toBe(publication._id);
    const exclusions = await f.t.run(ctx => ctx.db.query("classResultExclusions").collect());
    expect(exclusions).toEqual([expect.objectContaining({ source: "archived_before_term", policyVersion: 1,
      publicationId: publication._id, frozenAt: publication.releasedAt, archivedAt: pupil.archivedAt,
      archivedBy: f.ids.adminId, archivedUserId: pupil.userId, termStartDate: pupil.archivedAt + 1 })]);
    expect(exclusions[0]).not.toHaveProperty("approvedBy");
    expect(exclusions[0]).not.toHaveProperty("approvedAt");
    await f.admin.mutation(api.functions.academic.studentEnrollment.restoreStudent, { studentId: pupil.studentId });
    await f.t.run(ctx => ctx.db.patch(f.ids.termId, { startDate: 2 }));
    const frozen = await f.readiness();
    expect(frozen.rows).toEqual(ready.rows.map(row => ({ ...row, canExclude: false,
      liveDrift: row.status === "certified" ? "current" : null })));
    expect(frozen).toMatchObject({ eligibleCount: 1, excludedCount: 1 });
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { schoolId: f.ids.schoolId, ...f.tuple, studentId: pupil.studentId }))).toBeNull();
    expect(await f.read()).not.toBeNull();
    await f.admin.mutation(archiveStudent, { studentId: pupil.studentId });
    expect((await f.readiness()).rows).toEqual(frozen.rows);
  });

  it("rolls back the publication, policy and inclusions if the release audit fails", async () => {
    const f = await fixture(); await f.certify();
    await futureCandidate(f);
    const ready = await f.readiness();
    const originalAudit = auditBackend.recordAuditEventHelper;
    const injectedFailure = vi.spyOn(auditBackend, "recordAuditEventHelper").mockImplementation(async (ctx, args) => {
      const result = await originalAudit(ctx, args);
      if (args.action === "result_release.publish") throw new Error("Injected publication audit failure");
      return result;
    });
    try {
      await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
        { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("Injected publication audit failure");
      expect(await f.t.run(ctx => ctx.db.query("classResultPublications").collect())).toEqual([]);
      expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").collect())).toEqual([]);
      expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").collect())).toEqual([]);
      expect((await f.t.run(ctx => ctx.db.query("auditEvents").collect())).filter(a => a.action === "result_release.publish")).toEqual([]);
      expect(await f.readiness()).toEqual(ready);
    } finally { injectedFailure.mockRestore(); }
  });

  it.each(["one millisecond before", "equal", "missing student date", "missing account date", "missing actor", "mismatched date", "mismatched actor", "nonfinite archive", "nonfinite start", "inverted term", "before creation", "student restored", "account restored", "foreign account", "wrong account role", "foreign selection", "single other class", "multiple classes", "term marks", "issued card", "duplicate cards", "duplicate exclusions", "unfrozen policy"])(
    "does not automatically omit %s", async conflict => {
      const f = await fixture(); await f.certify();
      const pupil = await futureCandidate(f);
      await f.t.run(async ctx => {
        if (conflict === "one millisecond before") await ctx.db.patch(f.ids.termId, { startDate: pupil.archivedAt - 1 });
        if (conflict === "equal") await ctx.db.patch(f.ids.termId, { startDate: pupil.archivedAt });
        if (conflict === "missing student date") await ctx.db.patch(pupil.studentId, { archivedAt: undefined });
        if (conflict === "missing account date") await ctx.db.patch(pupil.userId, { archivedAt: undefined });
        if (conflict === "missing actor") await ctx.db.patch(pupil.studentId, { archivedBy: undefined });
        if (conflict === "mismatched date") await ctx.db.patch(pupil.userId, { archivedAt: pupil.archivedAt - 1 });
        if (conflict === "mismatched actor") await ctx.db.patch(pupil.userId, { archivedBy: pupil.userId });
        if (conflict === "nonfinite archive") {
          await ctx.db.patch(pupil.studentId, { archivedAt: NaN }); await ctx.db.patch(pupil.userId, { archivedAt: NaN });
        }
        if (conflict === "nonfinite start") await ctx.db.patch(f.ids.termId, { startDate: Infinity });
        if (conflict === "inverted term") await ctx.db.patch(f.ids.termId, { endDate: pupil.archivedAt });
        if (conflict === "before creation") await ctx.db.patch(pupil.studentId, { createdAt: pupil.archivedAt + 1 });
        if (conflict === "student restored") await ctx.db.patch(pupil.studentId, { isArchived: false });
        if (conflict === "account restored") await ctx.db.patch(pupil.userId, { isArchived: false });
        if (conflict === "foreign account") await ctx.db.patch(pupil.userId, { schoolId: f.ids.otherSchoolId });
        if (conflict === "wrong account role") await ctx.db.patch(pupil.userId, { role: "parent" });
        if (["foreign selection", "single other class", "multiple classes"].includes(conflict)) {
          await ctx.db.insert("studentSubjectSelections", { schoolId: conflict === "foreign selection" ? f.ids.otherSchoolId : f.ids.schoolId,
            studentId: pupil.studentId, classId: conflict === "foreign selection" ? f.ids.classId : f.ids.otherClassId,
            sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
          if (conflict === "multiple classes") await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId,
            studentId: pupil.studentId, classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
        }
        if (conflict === "term marks") {
          const record = (await ctx.db.query("assessmentRecords").first())!;
          const { _id, _creationTime, ...data } = record;
          await ctx.db.insert("assessmentRecords", { ...data, studentId: pupil.studentId });
        }
        if (["issued card", "duplicate cards"].includes(conflict)) {
          const report = (await ctx.db.query("issuedReportCards").first())!;
          const { _id, _creationTime, ...data } = report;
          for (let i = 0; i < (conflict === "duplicate cards" ? 2 : 1); i++)
            await ctx.db.insert("issuedReportCards", { ...data, studentId: pupil.studentId });
        }
        if (conflict === "duplicate exclusions") for (let i = 0; i < 2; i++) await ctx.db.insert("classResultExclusions", {
          schoolId: f.ids.schoolId, ...f.tuple, studentId: pupil.studentId, reason: "Conflicting legacy approvals", approvedBy: f.ids.adminId, approvedAt: 1 });
        if (conflict === "unfrozen policy") {
          const publicationId = await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId, ...f.tuple,
            classId: f.ids.otherClassId, releasedAt: 1, releasedBy: f.ids.adminId, reviewKey: "wrong", eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
          await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, ...f.tuple, studentId: pupil.studentId,
            source: "archived_before_term", reason: "Invalid unfrozen policy", policyVersion: 1, publicationId, frozenAt: 1,
            archivedAt: pupil.archivedAt, archivedBy: f.ids.adminId, archivedUserId: pupil.userId, termStartDate: pupil.archivedAt + 1 });
        }
      });
      const ready = await f.readiness();
      expect(ready.ready).toBe(false);
      expect(ready.rows.find(r => r.studentId === pupil.studentId)).toMatchObject({ status: "blocked", exclusionSource: null });
      await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
        { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow();
    });

  it("invalidates unfrozen policy on restore and uses a new archive event, with legacy manual precedence", async () => {
    const f = await fixture(); await f.certify();
    const pupil = await futureCandidate(f);
    const ready = await f.readiness();
    await f.admin.mutation(api.functions.academic.studentEnrollment.restoreStudent, { studentId: pupil.studentId });
    const restored = await f.readiness();
    expect(restored.rows.find(r => r.studentId === pupil.studentId)).toMatchObject({ status: "blocked", exclusionSource: null });
    expect(restored.reviewKey).not.toBe(ready.reviewKey);
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("Roster changed");
    await f.admin.mutation(archiveStudent, { studentId: pupil.studentId });
    const rearchived = (await f.t.run(ctx => ctx.db.get(pupil.studentId)))!;
    expect(rearchived.archivedAt).toBeGreaterThanOrEqual(pupil.archivedAt);
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.termId, { startDate: rearchived.archivedAt! + 1, endDate: rearchived.archivedAt! + 100000 });
      await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, ...f.tuple, studentId: pupil.studentId,
        reason: "Legacy explicit review takes precedence", approvedBy: f.ids.adminId, approvedAt: 1 });
    });
    const manual = await f.readiness();
    expect(manual.rows.find(r => r.studentId === pupil.studentId)).toMatchObject({ exclusionSource: "manual",
      approvedByName: "Admin", reason: "Legacy explicit review takes precedence", archivedAt: null });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: manual.reviewKey!, confirmation });
    await f.admin.mutation(api.functions.academic.studentEnrollment.restoreStudent, { studentId: pupil.studentId });
    expect((await f.readiness()).rows).toEqual(manual.rows.map(row => ({
      ...row, canExclude: false, canRestore: false,
      liveDrift: row.status === "certified" ? "current" : null,
    })));
  });

  it("checks all 512 student evidence rows before policy, rejects row 513, and invalidates combined review", async () => {
    const f = await fixture(); await f.certify();
    const pupil = await futureCandidate(f);
    await f.t.run(async ctx => {
      for (let i = 0; i < 512; i++) await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId,
        studentId: pupil.studentId, classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId,
        createdAt: i, updatedAt: i });
    });
    const ready = await f.readiness();
    expect(ready.rows.find(r => r.studentId === pupil.studentId)).toMatchObject({ exclusionSource: "archived_before_term" });
    const activePupil = await archiveCandidate(f);
    const context = await f.admin.query(archiveContext, { studentId: activePupil.studentId });
    expect(context.canArchiveAndExclude).toBe(true);
    await f.t.run(ctx => ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: pupil.studentId,
      classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 513, updatedAt: 513 }));
    await expect(f.readiness()).rejects.toThrow("Roster exceeds atomic review limit");
    await expect(f.admin.mutation(archiveStudent, { studentId: activePupil.studentId, resultExclusion: {
      ...f.tuple, reviewedKey: context.offer!.reviewedKey!, reason: "Must not bypass oversized evidence" } })).rejects.toThrow("Roster exceeds atomic review limit");
    expect((await f.t.run(ctx => ctx.db.get(activePupil.studentId)))?.isArchived).not.toBe(true);
    expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").collect())).toEqual([]);
    await f.admin.mutation(archiveStudent, { studentId: activePupil.studentId });
  });

  it("does not discard 81 archived candidates before the roster capacity check", async () => {
    const f = await fixture();
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.termId, { startDate: 101 });
      for (let i = 0; i < 80; i++) {
        const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: `over-capacity-${i}`,
          name: `Archived ${i}`, email: `over-capacity-${i}@test.invalid`, role: "student", createdAt: 1, updatedAt: 1,
          isArchived: true, archivedAt: 100, archivedBy: f.ids.adminId });
        await ctx.db.insert("students", { schoolId: f.ids.schoolId, userId, classId: f.ids.classId,
          admissionNumber: `OVER-${i}`, createdAt: 1, updatedAt: 1, isArchived: true, archivedAt: 100, archivedBy: f.ids.adminId });
      }
    });
    await expect(f.readiness()).rejects.toThrow("Roster exceeds atomic review limit");
    expect(await f.admin.query(archiveContext, { studentId: f.ids.studentId }))
      .toMatchObject({ canArchiveAndExclude: false, offer: null, unavailableReason: expect.stringContaining("Roster exceeds") });
    await f.admin.mutation(archiveStudent, { studentId: f.ids.studentId });
    expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").collect())).toEqual([]);
  });

  it.each(["publication", "freeze timestamp", "duplicate exclusion", "inclusion overlap"])("rejects frozen policy %s conflicts", async conflict => {
    const f = await fixture(); await f.certify();
    const pupil = await futureCandidate(f);
    const ready = await f.readiness();
    const release = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    await f.t.run(async ctx => {
      const exclusion = (await ctx.db.query("classResultExclusions").unique())!;
      if (exclusion.source !== "archived_before_term") throw new Error("Missing frozen policy");
      if (conflict === "publication") {
        const { _id, _creationTime, ...data } = release;
        const other = await ctx.db.insert("classResultPublications", { ...data, classId: f.ids.otherClassId });
        await ctx.db.patch(exclusion._id, { publicationId: other });
      }
      if (conflict === "freeze timestamp") await ctx.db.patch(exclusion._id, { frozenAt: release.releasedAt + 1 });
      if (conflict === "duplicate exclusion") {
        const { _id, _creationTime, ...data } = exclusion;
        await ctx.db.insert("classResultExclusions", data);
      }
      if (conflict === "inclusion overlap") {
        const included = (await ctx.db.query("classResultPublicationStudents").unique())!;
        await ctx.db.patch(included._id, { studentId: pupil.studentId });
      }
    });
    await expect(f.readiness()).rejects.toThrow("Frozen roster requires reconciliation");
  });

  it("refuses publication when every pupil is policy-excluded", async () => {
    const f = await fixture();
    await f.t.run(async ctx => {
      for (const row of await ctx.db.query("assessmentRecords").collect()) await ctx.db.delete(row._id);
      await ctx.db.patch(f.ids.studentId, { isArchived: true, archivedAt: 100, archivedBy: f.ids.adminId });
      await ctx.db.patch(f.ids.studentUserId, { isArchived: true, archivedAt: 100, archivedBy: f.ids.adminId });
      await ctx.db.patch(f.ids.termId, { startDate: 101 });
    });
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: false, eligibleCount: 0, certifiedCount: 0, excludedCount: 1 });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow();
  });
});

describe("graded result release", () => {
  it("reviews and releases 50 certified students with 550 rows per subject evidence source", async () => {
    const f = await multiSubjectClass();
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, eligibleCount: 50, certifiedCount: 50 });
    const published = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(published.eligibleCount).toBe(50);
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents")
      .withIndex("by_publication_and_student", q => q.eq("publicationId", published._id)).take(81)))
      .toHaveLength(50);
  });

  it("verifies and releases an 80-student cumulative class within the shared read budget", async () => {
    const f = await multiSubjectClass(true);
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, certifiedCount: 80, eligibleCount: 80, excludedCount: 0 });
    expect(ready.rows.every(row => row.issuedRevision === 1 && row.changedAreas.length === 0)).toBe(true);
    const published = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: ready.reviewKey!, confirmation,
    });
    expect(published).toMatchObject({ eligibleCount: 80, certifiedCount: 80 });
    const frozen = await f.readiness();
    expect(frozen).toMatchObject({ released: { _id: published._id }, ready: false, reviewKey: null, certifiedCount: 80 });
    expect(frozen.rows.every(row => row.liveDrift === "current")).toBe(true);
  }, 30_000);

  it("blocks release on an oversized live calculation without hiding an already frozen roster", async () => {
    const f = await fixture(true);
    await f.certify();
    const ready = await f.readiness();
    const addHeavyComments = () => f.t.run(async ctx => {
      const ids = [];
      for (let i = 0; i < Math.ceil(CLASS_RESULT_READ_LIMITS.bytesRead / 900_000); i++) {
        ids.push(await ctx.db.insert("reportCardComments", {
          schoolId: f.ids.schoolId, studentId: f.ids.studentId, sessionId: f.ids.sessionId, termId: f.ids.termId,
          classTeacherComment: "x".repeat(900_000), createdAt: 1, updatedAt: i, updatedBy: f.ids.adminId,
        }));
      }
      return ids;
    });
    const releaseArgs = { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation };
    const heavyIds = await addHeavyComments();
    const blocked = await f.readiness();
    expect(blocked).toMatchObject({ ready: false, certifiedCount: 0, rows: [{ status: "blocked", canExclude: true,
      reasonCode: "freshness_unverified", reason: "Live changes could not be verified; review student report card" }] });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, releaseArgs))
      .rejects.toThrow("Roster changed or is not ready");
    await f.t.run(async ctx => { for (const id of heavyIds) await ctx.db.delete(id); });
    const release = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, releaseArgs);
    await addHeavyComments();
    const frozen = { ready: false, reviewKey: null, certifiedCount: 1, eligibleCount: 1, excludedCount: 0,
      released: { _id: release._id, releasedAt: release.releasedAt, releasedByName: "Officer" } };
    expect(await f.readiness()).toMatchObject({ ...frozen, rows: [{ status: "certified", liveDrift: "unavailable", changedAreas: [] }] });
    await f.t.run(ctx => ctx.db.patch(f.ids.termId, { isArchived: true }));
    expect(await f.readiness()).toMatchObject({ ...frozen, rows: [{ status: "certified", liveDrift: null, changedAreas: [] }] });
  }, 15_000);

  it("does not verify live results while a session regrade is locked", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    const policy = { ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 70, examContributionMax: 40 };
    const args = { ...f.tuple, studentId: f.ids.studentId };
    const reports = api.functions.academic.reportCards;
    const state = await f.admin.query(reports.getStudentReportCardCertificationState, args);
    await f.t.run(ctx => ctx.db.insert("sessionScoringRegradeJobs", {
      schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, phase: "scanning", policy, before: policy,
      expectedVersion: 0, scanned: 0, batchSize: 40, invalidCount: 0, invalidExamples: [], updated: 0,
      startedAt: 1, updatedAt: 1, updatedBy: f.ids.adminId,
    }));
    expect(await f.readiness()).toMatchObject({ ready: false, rows: [{ status: "blocked", reasonCode: "freshness_unverified" }] });
    await expect(f.admin.mutation(reports.recertifyStudentReportCard, { ...args, expectedIssuedReportCardId: state.issued!.id,
      expectedPublicationId: null, liveReviewedKey: state.liveReviewedKey!, confirmation: "STU-1", reason: "Update after scoring review",
    })).rejects.toThrow("Session scoring regrade");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: ready.reviewKey!, confirmation,
    })).rejects.toThrow("Roster changed or is not ready");
  });

  it("checks candidates beyond subject row 512 and refuses a stale or oversized unique roster", async () => {
    const f = await multiSubjectClass();
    const ready = await f.readiness();
    await f.t.run(async ctx => {
      const outsideClass = await ctx.db.insert("classes", { schoolId: f.ids.schoolId,
        name: "Other active class", level: "Junior", createdAt: 1, updatedAt: 1 });
      for (let i = 0; i < 31; i++) {
        const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId,
          classId: outsideClass, userId: f.ids.studentUserId, admissionNumber: `LATE-EVIDENCE-${i}`,
          createdAt: 1, updatedAt: 1 });
        await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId,
          classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 2, updatedAt: 2 });
      }
    });
    await expect(f.readiness()).rejects.toThrow("Roster exceeds atomic review limit");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("Roster exceeds atomic review limit");
    expect(await f.t.run(ctx => ctx.db.query("classResultPublications").withIndex("by_school", q =>
      q.eq("schoolId", f.ids.schoolId)).take(2))).toHaveLength(0);
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").withIndex("by_school", q =>
      q.eq("schoolId", f.ids.schoolId)).take(2))).toHaveLength(0);
  });

  it("keeps a separate subject-evidence budget without publishing a truncated class", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    await f.t.run(async ctx => {
      for (let i = 0; i < 4096; i++) await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
      });
    });
    await expect(f.readiness()).rejects.toThrow("Class subject evidence exceeds the atomic read budget");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("Class subject evidence exceeds the atomic read budget");
    expect(await f.read()).toBeNull();
  });
  it("opens a non-default branch release blocker in staff preview and certifies only that branch", async () => {
    const f = await fixture();
    const foreignSchoolId = await f.t.run(async ctx => {
      const now = 1;
      const personId = await ctx.db.insert("persons", { authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin", email: "admin-default@test.invalid", status: "active", primarySchoolId: f.ids.otherSchoolId,
        createdAt: now, updatedAt: now });
      await ctx.db.insert("branchMemberships", { personId, schoolId: f.ids.schoolId,
        status: "active", isDefaultBranch: false, legacyUserId: f.ids.adminId, joinedAt: now, updatedAt: now });
      const otherUserId = await ctx.db.insert("users", { schoolId: f.ids.otherSchoolId,
        authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin Default", email: "admin-default@test.invalid", role: "admin", createdAt: now, updatedAt: now });
      await ctx.db.insert("branchMemberships", { personId, schoolId: f.ids.otherSchoolId,
        status: "active", isDefaultBranch: true, legacyUserId: otherUserId, joinedAt: now, updatedAt: now });
      return await ctx.db.insert("schools", { name: "Foreign", slug: "foreign-preview",
        status: "active", createdAt: now, updatedAt: now });
    });
    const args = { schoolId: f.ids.schoolId, ...f.tuple, studentId: f.ids.studentId };
    expect((await f.officer.query(api.functions.academic.resultPublication.getClassReadiness,
      { schoolId: f.ids.schoolId, ...f.tuple })).rows[0].status).toBe("blocked");
    const report = await f.admin.query(api.functions.academic.reportCards.getStudentReportCard, args);
    expect(report.student._id).toBe(f.ids.studentId);
    expect(await f.admin.query(api.functions.academic.reportCards.getStudentsForReportCardBatch,
      { schoolId: f.ids.schoolId, ...f.tuple })).toHaveLength(1);
    expect(await f.admin.query(api.functions.academic.reportCards.getClassReportCards,
      { schoolId: f.ids.schoolId, ...f.tuple })).toHaveLength(1);
    await expect(f.admin.query(api.functions.academic.reportCards.getStudentReportCard,
      { ...args, schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.admin.query(api.functions.academic.reportCards.getStudentsForReportCardBatch,
      { ...f.tuple, schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.admin.query(api.functions.academic.reportCards.getClassReportCards,
      { ...f.tuple, schoolId: foreignSchoolId })).rejects.toThrow();
    const certifyArgs = { ...args, confirmation: "STU-1", reviewedKey: reportCardReviewKey(report) };
    await expect(f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard,
      { ...certifyArgs, schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard,
      { ...certifyArgs, schoolId: foreignSchoolId })).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, certifyArgs);
    const ready = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness,
      { schoolId: f.ids.schoolId, ...f.tuple });
    expect(ready.ready).toBe(true);
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { schoolId: f.ids.schoolId, ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect((await f.read())?.report.student._id).toBe(f.ids.studentId);
  });
  it("binds selectors, pause, exclusions and release to a selected non-default branch", async () => {
    const f = await fixture();
    await f.certify();
    const foreignSchoolId = await f.t.run(async ctx => {
      const now = 1;
      const foreign = await ctx.db.insert("schools", { name: "Foreign", slug: "foreign-release", status: "active", createdAt: now, updatedAt: now });
      for (const identity of [adminIdentity, officerIdentity]) {
        const isAdmin = identity === adminIdentity;
        const existingUser = await ctx.db.query("users").withIndex("by_auth_token_identifier_and_archived", q =>
          q.eq("authTokenIdentifier", identity.tokenIdentifier).eq("isArchived", undefined)).unique();
        const person = isAdmin
          ? await ctx.db.insert("persons", { authTokenIdentifier: identity.tokenIdentifier, email: "admin@branch.test",
            name: "Admin", status: "active", primarySchoolId: f.ids.otherSchoolId, createdAt: now, updatedAt: now })
          : (await ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", identity.tokenIdentifier)).unique())!._id;
        await ctx.db.patch(person, { primarySchoolId: f.ids.otherSchoolId });
        const original = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
          q.eq("personId", person).eq("schoolId", f.ids.schoolId)).unique();
        if (original) await ctx.db.patch(original._id, { isDefaultBranch: false });
        else await ctx.db.insert("branchMemberships", { personId: person, schoolId: f.ids.schoolId, status: "active",
          isDefaultBranch: false, legacyUserId: existingUser!._id, joinedAt: now, updatedAt: now });
        const otherUser = await ctx.db.insert("users", { schoolId: f.ids.otherSchoolId,
          authId: identity.subject, name: isAdmin ? "Admin B" : "Officer B", email: `${identity.subject}@branch.test`,
          role: isAdmin ? "admin" : "staff", isSchoolAdmin: isAdmin, createdAt: now, updatedAt: now });
        const otherMembership = await ctx.db.insert("branchMemberships", { personId: person,
          schoolId: f.ids.otherSchoolId, status: "active", isDefaultBranch: true, legacyUserId: otherUser, joinedAt: now, updatedAt: now });
        if (!isAdmin) {
          for (const capability of ["academic.report_cards.preview", "academic.report_cards.publish_final"])
            await ctx.db.insert("membershipDirectGrants", { membershipId: otherMembership, capability, grantedAt: now });
        }
      }
      const second = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        userId: f.ids.studentUserId, admissionNumber: "REVIEW-EXCLUSION", createdAt: now, updatedAt: now });
      await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: second,
        classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: now, updatedAt: now });
      return { foreign, second };
    });
    const schoolId = f.ids.schoolId;
    await f.t.run(async ctx => {
      const person = await ctx.db.query("persons").withIndex("by_token_identifier", q =>
        q.eq("authTokenIdentifier", officerIdentity.tokenIdentifier)).unique();
      const otherMembership = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q =>
        q.eq("personId", person!._id).eq("schoolId", f.ids.otherSchoolId)).unique();
      for (const capability of ["academic.report_cards.preview", "academic.report_cards.publish_final"])
        await ctx.db.insert("membershipDirectRestrictions", { membershipId: otherMembership!._id,
          capability, restrictedAt: 1 });
    });
    await expect(f.officer.query(api.functions.academic.resultPublication.getReleaseContext,
      { schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    // Legacy calls without schoolId may still resolve the user's legacy school;
    // the workspace always supplies the selected branch instead.
    const paginationOpts = { numItems: 10, cursor: null };
    expect((await f.officer.query(api.functions.academic.resultPublication.getReleaseContext, { schoolId })).schoolId).toBe(schoolId);
    expect((await f.officer.query(api.functions.academic.resultPublication.listReleaseSessions, { schoolId, paginationOpts })).page[0].id).toBe(f.ids.sessionId);
    expect((await f.officer.query(api.functions.academic.resultPublication.listReleaseTerms,
      { schoolId, sessionId: f.ids.sessionId, paginationOpts })).page[0].id).toBe(f.ids.termId);
    expect((await f.officer.query(api.functions.academic.resultPublication.listReleaseClasses, { schoolId, paginationOpts })).page[0].id).toBe(f.ids.classId);
    expect((await f.officer.query(api.functions.academic.resultPublication.getReleaseSelection, { schoolId, ...f.tuple }))?.klass.id).toBe(f.ids.classId);
    await expect(f.officer.query(api.functions.academic.resultPublication.getClassReadiness,
      { schoolId: foreignSchoolId.foreign, ...f.tuple })).rejects.toThrow();
    await expect(f.officer.query(api.functions.academic.resultPublication.listReleasedClasses,
      { schoolId: foreignSchoolId.foreign, paginationOpts })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { schoolId: foreignSchoolId.foreign, releasesPaused: true, reason: "Unauthorized branch attempt" })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { schoolId: foreignSchoolId.foreign, ...f.tuple, studentId: foreignSchoolId.second, reason: "Unauthorized branch attempt" })).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { schoolId, releasesPaused: true, reason: "School roster needs review" });
    const paused = await f.officer.query(api.functions.academic.resultPublication.getReleaseContext, { schoolId });
    expect(paused.releasesPaused).toBe(true);
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { schoolId, releasesPaused: false, reason: "School roster reviewed" });
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { schoolId, ...f.tuple, studentId: foreignSchoolId.second, reason: "No scores after enrollment review" });
    const ready = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, { schoolId, ...f.tuple });
    expect(ready).toMatchObject({ ready: true, excludedCount: 1 });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { schoolId: foreignSchoolId.foreign, ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow();
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { schoolId, ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect((await f.officer.query(api.functions.academic.resultPublication.listReleasedClasses,
      { schoolId, paginationOpts })).page).toHaveLength(1);
    expect(await f.read()).not.toBeNull();
  });

  it("withholds drafts and certified reports until an atomic, idempotent release", async () => {
    const f = await fixture();
    expect(await f.read()).toBeNull();
    expect((await f.readiness()).rows[0].reason).toBe("Report not certified");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: (await f.readiness()).reviewKey!, confirmation })).rejects.toThrow();
    await f.certify();
    expect(await f.read()).toBeNull();
    const ready = await f.readiness();
    expect(ready.ready).toBe(true);
    expect(ready.certifiedCount).toBe(1);
    const release = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    const retry = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(retry._id).toEqual(release._id);
    const staffView = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, f.tuple);
    expect(staffView.released?.releasedByName).toBe("Officer");
    await f.t.run(async ctx => {
      const officer = await ctx.db.query("users").withIndex("by_auth_token_identifier_and_archived", q =>
        q.eq("authTokenIdentifier", officerIdentity.tokenIdentifier).eq("isArchived", undefined)).unique();
      await ctx.db.patch(officer!._id, { name: " " });
    });
    expect((await f.admin.query(api.functions.academic.resultPublication.getClassReadiness, f.tuple)).released?.releasedByName).toBe("Staff member");
    expect((await f.read())?.report.summary.totalScore).toBeGreaterThan(0);
    expect(await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect()
      .then(events => events.filter(e => e.action === "result_release.publish")))).toHaveLength(1);
    // Newly added students are not included even if a snapshot appears later.
    const added = await f.t.run(ctx => ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
      userId: f.ids.studentUserId, admissionNumber: "LATE", createdAt: Date.now(), updatedAt: Date.now() }));
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.schoolId, studentId: added }))).toBeNull();
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: "stale", confirmation })).rejects.toThrow();
  });

  it("keeps the pinned issued card visible after draft changes and class archival", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    const issued = await f.read();
    expect(issued).not.toBeNull();
    await f.t.run(async ctx => {
      const record = await ctx.db.query("assessmentRecords").withIndex("by_student_and_term", q =>
        q.eq("schoolId", f.ids.schoolId).eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique();
      await ctx.db.patch(record!._id, { total: 1, remark: "Changed after release" });
      const selection = await ctx.db.query("studentSubjectSelections").withIndex("by_student_and_session", q =>
        q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId)).unique();
      const newClassId = await ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: "JSS 2", level: "Junior", createdAt: 2, updatedAt: 2 });
      await ctx.db.patch(selection!._id, { classId: newClassId });
      // A later card cannot replace the ID selected at release either.
      await ctx.db.insert("issuedReportCards", { schoolId: issued!.schoolId, studentId: issued!.studentId,
        classId: issued!.classId, sessionId: issued!.sessionId, termId: issued!.termId,
        issuedAt: issued!.issuedAt, issuedBy: issued!.issuedBy, report: issued!.report });
      await ctx.db.patch(f.ids.classId, { isArchived: true });
    });
    expect(await f.read()).toEqual(issued);
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.sessionId, { isArchived: true, isActive: false });
      await ctx.db.patch(f.ids.termId, { isArchived: true, isActive: false });
    });
    const inspected = await f.admin.query(api.functions.academic.resultPublication.getClassReadiness, f.tuple);
    expect(inspected.released?._id).toBeDefined();
    expect(inspected.rows[0].status).toBe("certified");
    expect((await f.admin.query(api.functions.academic.resultPublication.listReleaseClasses,
      { paginationOpts: { numItems: 24, cursor: null } })).page)
      .toContainEqual({ id: f.ids.classId, name: "JSS 1", isArchived: true });
    expect(await f.read()).toEqual(issued);
    const late = await f.t.run(ctx => ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
      userId: f.ids.studentUserId, admissionNumber: "LATE", createdAt: 2, updatedAt: 2 }));
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.schoolId, studentId: late }))).toBeNull();
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.otherSchoolId, studentId: f.ids.studentId }))).toBeNull();
    const otherClass = await f.t.run(ctx => ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: "JSS 3", level: "Junior", createdAt: 2, updatedAt: 2 }));
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, classId: otherClass,
      schoolId: f.ids.schoolId, studentId: f.ids.studentId }))).toBeNull();
  });

  it("serializes competing releases to one audit and frozen roster", async () => {
    const f = await fixture();
    await f.certify();
    const reviewedKey = (await f.readiness()).reviewKey!;
    const attempts = await Promise.allSettled([f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey, confirmation }), f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey, confirmation })]);
    expect(attempts.some(a => a.status === "fulfilled")).toBe(true);
    expect(await f.t.run(ctx => ctx.db.query("classResultPublications").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect())).toHaveLength(1);
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect())).toHaveLength(1);
    expect(await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect()
      .then(events => events.filter(e => e.action === "result_release.publish")))).toHaveLength(1);
  });

  it("rejects cross-school tuple and denies officer exclusion; admin reasoned exclusion is audited", async () => {
    const f = await fixture();
    await expect(f.admin.query(api.functions.academic.resultPublication.getClassReadiness,
      { ...f.tuple, classId: f.ids.otherClassId })).rejects.toThrow();
    await expect(f.officer.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...f.tuple, studentId: f.ids.studentId, reason: "Reviewed student omission" })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...f.tuple, studentId: f.ids.studentId, reason: " " })).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...f.tuple, studentId: f.ids.studentId, reason: "Reviewed student omission" });
    const ready = await f.readiness();
    expect(ready.excludedCount).toBe(1);
    expect(ready.ready).toBe(false); // no eligible certified student
    expect(await f.read()).toBeNull();
  });

  it("freezes admin-reviewed exclusions and refuses incomplete historical evidence", async () => {
    const f = await fixture();
    await f.certify();
    const second = await f.t.run(async ctx => {
      const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        userId: f.ids.studentUserId, admissionNumber: "STU-2", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
      const record = await ctx.db.query("assessmentRecords").withIndex("by_student_and_term", q =>
        q.eq("schoolId", f.ids.schoolId).eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique();
      const { _id: recordId, _creationTime: created, ...recordData } = record!;
      await ctx.db.insert("assessmentRecords", { ...recordData, studentId });
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q =>
        q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique();
      await ctx.db.insert("issuedReportCards", { schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, termId: f.ids.termId, issuedAt: issued!.issuedAt, issuedBy: f.ids.adminId,
        report: { ...issued!.report, student: { ...issued!.report.student, _id: studentId, admissionNumber: "STU-2" } } });
      return studentId;
    });
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, { ...f.tuple,
      studentId: f.ids.studentId, reason: "School administrator approved this omission" });
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, certifiedCount: 1, excludedCount: 1 });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(await f.read()).toBeNull();
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.schoolId, studentId: second }))).not.toBeNull();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...f.tuple, studentId: second, reason: "Late change not permitted" })).rejects.toThrow();
    expect(await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect()
      .then(events => events.filter(e => e.action === "result_release.exclude")))).toHaveLength(1);
  });

  it("blocks ambiguous class, duplicate cards, and a stale review", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    await f.t.run(ctx => ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: f.ids.studentId,
      classId: f.ids.otherClassId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 2, updatedAt: 2 }));
    expect((await f.readiness()).ready).toBe(false);
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow();
    await f.t.run(async ctx => {
      const selections = await ctx.db.query("studentSubjectSelections")
        .withIndex("by_student_and_session", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId)).collect();
      await ctx.db.delete(selections[1]._id);
      const issued = await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q => q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique();
      await ctx.db.insert("issuedReportCards", { schoolId: issued!.schoolId, studentId: issued!.studentId, classId: issued!.classId,
        sessionId: issued!.sessionId, termId: issued!.termId, issuedAt: issued!.issuedAt, issuedBy: issued!.issuedBy, report: issued!.report });
    });
    expect((await f.readiness()).rows[0].reason).toBe("Conflicting report records");
    expect(await f.read()).toBeNull();
  });

  it("blocks inactive terms and sessions even when an old no-evidence student is absent from the current class", async () => {
    const f = await fixture();
    await f.certify();
    await f.t.run(async ctx => {
      const oldClass = await ctx.db.insert("classes", { schoolId: f.ids.schoolId, name: "Former", level: "Junior", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: oldClass,
        userId: f.ids.studentUserId, admissionNumber: "UNKNOWN-HISTORY", createdAt: 1, updatedAt: 1 });
      await ctx.db.patch(f.ids.termId, { isActive: false });
    });
    await expect(f.readiness()).rejects.toThrow("Historical roster needs authoritative reconciliation");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: "forged", confirmation })).rejects.toThrow("Historical roster needs authoritative reconciliation");
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.termId, { isActive: true });
      await ctx.db.patch(f.ids.sessionId, { isActive: false });
    });
    await expect(f.readiness()).rejects.toThrow("Historical roster needs authoritative reconciliation");
    expect(await f.read()).toBeNull();
  });

  it("blocks a no-score current student until an admin reviews an explicit exclusion", async () => {
    const f = await fixture();
    await f.certify();
    const second = await f.t.run(async ctx => {
      const studentId = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        userId: f.ids.studentUserId, admissionNumber: "NO-SCORE", createdAt: 1, updatedAt: 1 });
      return studentId;
    });
    expect((await f.readiness()).rows.find(r => r.studentId === second))
      .toMatchObject({ status: "blocked", canExclude: false });
    await f.t.run(ctx => ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId,
      studentId: second, classId: f.ids.classId, sessionId: f.ids.sessionId,
      subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 }));
    const blocked = await f.readiness();
    expect(blocked.ready).toBe(false);
    expect(blocked.rows.find(r => r.studentId === second)).toMatchObject({ status: "blocked", canExclude: true, reasonCode: "evidence_missing" });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: blocked.reviewKey!, confirmation })).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...f.tuple, studentId: second, reason: "No scores after reviewed class enrollment" });
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1 });
    expect(ready.rows.find(r => r.status === "excluded")?.approvedByName).toBe("Admin");
    await f.t.run(ctx => ctx.db.patch(f.ids.adminId, { name: "  " }));
    expect((await f.readiness()).rows.find(r => r.status === "excluded")?.approvedByName).toBe("Staff member");
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.schoolId, studentId: second }))).toBeNull();
  });

  it.each([false, true])("requires an audited exclusion after archiving a student with subjects=%s and no marks", async (withSubject) => {
    const f = await fixture();
    await f.certify();
    const studentId = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", { schoolId: f.ids.schoolId, authId: "archive-candidate",
        name: "Archived pupil", email: "archive-candidate@test.invalid", role: "student", createdAt: 1, updatedAt: 1 });
      const id = await ctx.db.insert("students", { schoolId: f.ids.schoolId, classId: f.ids.classId,
        userId, admissionNumber: "ARCHIVED", createdAt: 1, updatedAt: 1 });
      if (withSubject) await ctx.db.insert("studentSubjectSelections", { schoolId: f.ids.schoolId, studentId: id,
        classId: f.ids.classId, sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
      return id;
    });
    const beforeArchive = await f.readiness();
    if (!withSubject) {
      expect(beforeArchive.rows.find(r => r.studentId === studentId)?.canExclude).toBe(false);
      await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
        { ...f.tuple, studentId, reason: "Active pupil without enrollment evidence" })).rejects.toThrow("enrollment needs review");
    }
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, { studentId });
    expect((await f.t.run(ctx => ctx.db.get(studentId)))?.isArchived).toBe(true);
    const blocked = await f.readiness();
    expect(blocked).toMatchObject({ ready: false, eligibleCount: 2, certifiedCount: 1, excludedCount: 0 });
    expect(blocked.rows.find(r => r.studentId === studentId))
      .toMatchObject({ status: "blocked", canExclude: true, reasonCode: "evidence_missing" });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: blocked.reviewKey!, confirmation })).rejects.toThrow("not ready");
    const exclusionArgs = { ...f.tuple, studentId, reason: "Archived pupil has no marks for this term" };
    await expect(f.officer.mutation(api.functions.academic.resultPublication.excludeStudent, exclusionArgs)).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...exclusionArgs, schoolId: f.ids.otherSchoolId })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
      { ...exclusionArgs, reason: " " })).rejects.toThrow("specific reason");
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, exclusionArgs);
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
    expect(ready.rows.find(r => r.studentId === studentId)).toMatchObject({ status: "excluded",
      canExclude: false, reason: exclusionArgs.reason, approvedByName: "Admin" });
    const exclusions = await f.t.run(ctx => ctx.db.query("classResultExclusions").withIndex("by_school_and_student_and_session_and_term", q =>
      q.eq("schoolId", f.ids.schoolId).eq("studentId", studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).collect());
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]).toMatchObject({ approvedBy: f.ids.adminId, reason: exclusionArgs.reason });
    const audits = await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect());
    expect(audits.filter(e => e.action === "result_release.exclude"))
      .toEqual([expect.objectContaining({ targetId: studentId, actorKind: "user", actorEmailSnapshot: "admin", outcome: "success" })]);
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, exclusionArgs)).rejects.toThrow();
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: blocked.reviewKey!, confirmation })).rejects.toThrow("Roster changed");
    const published = await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(await f.t.run(ctx => ctx.db.query("classResultPublicationStudents")
      .withIndex("by_publication_and_student", q => q.eq("publicationId", published._id)).collect()))
      .toEqual([expect.objectContaining({ studentId: f.ids.studentId })]);
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, { ...f.tuple, schoolId: f.ids.schoolId, studentId }))).toBeNull();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, exclusionArgs)).rejects.toThrow("Released roster");
    await f.t.run(ctx => ctx.db.patch(studentId, { isArchived: false }));
    const frozen = await f.readiness();
    expect(frozen).toMatchObject({ eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
    expect(frozen.rows.find(r => r.studentId === studentId)).toMatchObject({ status: "excluded", canExclude: false });
  });

  it.each(["student tenant", "selection tenant", "promotion tenant", "different class", "multiple classes", "not current class", "late enrollment", "duplicate reports", "duplicate exclusions"])(
    "does not let archive exclusion bypass %s", async (conflict) => {
      const f = await fixture();
      await f.certify();
      await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, { studentId: f.ids.studentId });
      await f.t.run(async ctx => {
        const selections = await ctx.db.query("studentSubjectSelections").withIndex("by_student_and_session", q =>
          q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId)).collect();
        for (const s of selections) await ctx.db.delete(s._id);
        const records = await ctx.db.query("assessmentRecords").withIndex("by_student_and_term", q =>
          q.eq("schoolId", f.ids.schoolId).eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).collect();
        for (const r of records) await ctx.db.delete(r._id);
        const report = (await ctx.db.query("issuedReportCards").withIndex("by_student_session_term", q =>
          q.eq("studentId", f.ids.studentId).eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId)).unique())!;
        if (conflict !== "duplicate reports") await ctx.db.delete(report._id);
        if (conflict === "student tenant") await ctx.db.patch(f.ids.studentId, { schoolId: f.ids.otherSchoolId });
        if (conflict === "late enrollment") {
          const term = (await ctx.db.get(f.ids.termId))!;
          await ctx.db.patch(f.ids.studentId, { createdAt: term.endDate + 1 });
        }
        if (conflict === "not current class") await ctx.db.patch(f.ids.studentId, { classId: f.ids.otherClassId });
        if (["selection tenant", "different class", "multiple classes", "not current class"].includes(conflict)) {
          await ctx.db.insert("studentSubjectSelections", { schoolId: conflict === "selection tenant" ? f.ids.otherSchoolId : f.ids.schoolId,
            studentId: f.ids.studentId, classId: ["different class", "multiple classes"].includes(conflict) ? f.ids.otherClassId : f.ids.classId,
            sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1 });
          if (conflict === "multiple classes") await ctx.db.insert("studentSubjectSelections", {
            schoolId: f.ids.schoolId, studentId: f.ids.studentId, classId: f.ids.classId,
            sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
          });
        }
        if (conflict === "promotion tenant") await ctx.db.insert("studentPromotions", { schoolId: f.ids.otherSchoolId,
          studentId: f.ids.studentId, fromClassId: f.ids.classId, toClassId: f.ids.classId,
          fromSessionId: f.ids.sessionId, toSessionId: f.ids.sessionId, subjectEnrollmentMode: "none",
          subjectEnrollmentCount: 0, batchKey: "foreign", createdAt: 1, createdBy: f.ids.adminId });
        if (conflict === "duplicate reports") {
          const { _id, _creationTime, ...data } = report;
          await ctx.db.insert("issuedReportCards", data);
        }
        if (conflict === "duplicate exclusions") for (let i = 0; i < 2; i++) {
          await ctx.db.insert("classResultExclusions", { schoolId: f.ids.schoolId, ...f.tuple, studentId: f.ids.studentId,
            reason: "Duplicate legacy exclusion", approvedBy: f.ids.adminId, approvedAt: 1 });
        }
      });
      expect((await f.readiness()).rows.find(r => r.studentId === f.ids.studentId)).toMatchObject({ status: "blocked", canExclude: false });
      await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent,
        { ...f.tuple, studentId: f.ids.studentId, reason: "Archive must not bypass conflicting evidence" })).rejects.toThrow("enrollment needs review");
    });

  it("permits a small current class at a school with more than 512 students", async () => {
    const f = await fixture();
    const otherClass = await f.t.run(ctx => ctx.db.insert("classes", { schoolId: f.ids.schoolId,
      name: "Other class", level: "Junior", createdAt: 1, updatedAt: 1 }));
    for (let batch = 0; batch < 13; batch++) {
      await f.t.run(async ctx => {
        for (let i = 0; i < 40; i++) await ctx.db.insert("students", { schoolId: f.ids.schoolId,
          classId: otherClass, userId: f.ids.studentUserId, admissionNumber: `O-${batch}-${i}`, createdAt: 1, updatedAt: 1 });
      });
    }
    await f.certify();
    const ready = await f.readiness();
    expect(ready).toMatchObject({ ready: true, certifiedCount: 1 });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(await f.read()).not.toBeNull();
  });

  it("pages past 257 published and archived classes without blocking active release", async () => {
    const f = await fixture();
    const archived = await f.t.run(async ctx => {
      const sessionId = await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId, name: "Old session",
        startDate: 1, endDate: 2, isActive: false, isArchived: true, createdAt: 1, updatedAt: 1 });
      const termId = await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId, name: "Old term",
        startDate: 1, endDate: 2, isActive: false, isArchived: true, createdAt: 1, updatedAt: 1 });
      return { sessionId, termId };
    });
    for (let batch = 0; batch < 13; batch++) {
      await f.t.run(async ctx => {
        for (let i = 0; i < 20 && batch * 20 + i < 257; i++) {
          const classId = await ctx.db.insert("classes", { schoolId: f.ids.schoolId,
            name: `Old ${batch * 20 + i}`, level: "Junior", isArchived: true, createdAt: 1, updatedAt: 1 });
          await ctx.db.insert("classResultPublications", { schoolId: f.ids.schoolId, ...archived, classId,
            releasedAt: 1, releasedBy: f.ids.adminId, reviewKey: `old-${batch * 20 + i}`,
            eligibleCount: 0, certifiedCount: 0, excludedCount: 0 });
        }
      });
    }
    for (let batch = 0; batch < 13; batch++) {
      await f.t.run(async ctx => {
        for (let i = 0; i < 20 && batch * 20 + i < 257; i++) {
          await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId,
            name: `Older term ${batch * 20 + i}`, startDate: 1, endDate: 2,
            isActive: false, createdAt: 1, updatedAt: 1 });
        }
      });
    }
    for (let batch = 0; batch < 13; batch++) {
      await f.t.run(async ctx => {
        for (let i = 0; i < 20 && batch * 20 + i < 257; i++) {
          await ctx.db.insert("academicSessions", { schoolId: f.ids.schoolId,
            name: `Past session ${batch * 20 + i}`, startDate: 1, endDate: 2,
            isActive: false, createdAt: 1, updatedAt: 1 });
        }
      });
    }
    const context = await f.admin.query(api.functions.academic.resultPublication.getReleaseContext, {});
    expect(context.canRelease).toBe(true);
    await expect(f.t.query(api.functions.academic.resultPublication.listReleasedClasses,
      { paginationOpts: { numItems: 24, cursor: null } })).rejects.toThrow();
    const opts = { numItems: 24, cursor: null as string | null };
    const first = await f.admin.query(api.functions.academic.resultPublication.listReleasedClasses, { paginationOpts: opts });
    expect(first.page).toHaveLength(24);
    const archivedTuple = { sessionId: first.page[0].sessionId, termId: first.page[0].termId, classId: first.page[0].classId };
    const selected = await f.admin.query(api.functions.academic.resultPublication.getReleaseSelection, archivedTuple);
    expect(selected).toMatchObject({ released: true, session: { isArchived: true }, term: { isArchived: true }, klass: { isArchived: true } });
    expect((await f.admin.query(api.functions.academic.resultPublication.getClassReadiness, archivedTuple)).released).not.toBeNull();
    let cursor = first.continueCursor;
    let total = first.page.length;
    while (true) {
      const page = await f.admin.query(api.functions.academic.resultPublication.listReleasedClasses,
        { paginationOpts: { ...opts, cursor } });
      total += page.page.length;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(total).toBe(257);
    const classPage = await f.admin.query(api.functions.academic.resultPublication.listReleaseClasses, { paginationOpts: opts });
    expect(classPage.page).toHaveLength(24);
    expect(classPage.isDone).toBe(false);
    const termPage = await f.admin.query(api.functions.academic.resultPublication.listReleaseTerms,
      { sessionId: f.ids.sessionId, paginationOpts: opts });
    expect(termPage.page).toHaveLength(24);
    expect(termPage.isDone).toBe(false);
    const sessionPage = await f.admin.query(api.functions.academic.resultPublication.listReleaseSessions, { paginationOpts: opts });
    expect(sessionPage.page).toHaveLength(24);
    expect(sessionPage.isDone).toBe(false);
    expect((await f.admin.query(api.functions.academic.resultPublication.getReleaseSelection, f.tuple))?.session)
      .toMatchObject({ id: f.ids.sessionId, isActive: true });
    expect((await f.admin.query(api.functions.academic.resultPublication.getReleaseSelection, f.tuple))?.released).toBe(false);
    expect(await f.officer.query(api.functions.academic.resultPublication.getReleaseSelection,
      { ...f.tuple, classId: f.ids.otherClassId })).toBeNull();
    const otherSessionId = await f.t.run(ctx => ctx.db.insert("academicSessions", {
      schoolId: f.ids.otherSchoolId, name: "Other school session", startDate: 1, endDate: 2,
      isActive: true, createdAt: 1, updatedAt: 1 }));
    await expect(f.officer.query(api.functions.academic.resultPublication.listReleaseTerms,
      { sessionId: otherSessionId, paginationOpts: opts })).rejects.toThrow("Invalid session");
    await f.certify();
    const ready = await f.readiness();
    expect(ready.ready).toBe(true);
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    expect(await f.read()).not.toBeNull();
  });

  it("does not permit a new release for an archived tuple", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    await f.t.run(ctx => ctx.db.patch(f.ids.classId, { isArchived: true }));
    await expect(f.readiness()).rejects.toThrow("Archived class");
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("Archived class");
  });

  it("audits admin pause and blocks direct new releases without hiding existing issued results", async () => {
    const f = await fixture();
    await f.certify();
    const ready = await f.readiness();
    await expect(f.officer.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { releasesPaused: true, reason: "Emergency school rollback" })).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { releasesPaused: true, reason: "Emergency school rollback" });
    expect((await f.officer.query(api.functions.academic.resultPublication.getReleaseContext, {})).canRelease).toBe(false);
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation })).rejects.toThrow("paused");
    expect(await f.read()).toBeNull();
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { releasesPaused: false, reason: "Rollback review completed" });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults,
      { ...f.tuple, reviewedKey: ready.reviewKey!, confirmation });
    const issued = await f.read();
    await f.admin.mutation(api.functions.academic.resultPublication.setReleasesPaused,
      { releasesPaused: true, reason: "Stop further school releases" });
    expect(await f.read()).toEqual(issued);
    const events = await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect());
    expect(events.filter(e => e.action === "result_release.pause")).toHaveLength(2);
    expect(events.filter(e => e.action === "result_release.resume")).toHaveLength(1);
  });

  it("lets a school admin undo an exclusion before release, preserves history, invalidates stale reviews, and enforces blockers", async () => {
    const restoreConfirmation =
      "I reviewed this student and want to restore them to the class release roster.";
    const f = await fixture();
    await f.certify();
    const uncertifiedStudentId = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "student-restore", name: "Restore Student",
        email: "student-restore@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
        admissionNumber: "STU-RESTORE", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("assessmentRecords", {
        schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, termId: f.ids.termId, subjectId: f.ids.subjectId,
        ca1: 12, ca2: 12, ca3: 12, examRawScore: 40, examScaledScore: 40, total: 76,
        gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70,
        status: "draft", enteredBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1,
      });
      return studentId;
    });

    // Exclude the uncertified student so the roster becomes ready for release.
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, reason: "Excluded accidentally before review",
    });
    const beforeRestore = await f.readiness();
    expect(beforeRestore).toMatchObject({ ready: true, eligibleCount: 1, certifiedCount: 1, excludedCount: 1 });
    const excludedRow = beforeRestore.rows.find(r => r.studentId === uncertifiedStudentId);
    expect(excludedRow).toMatchObject({
      status: "excluded", canExclude: false, canRestore: true,
    });
    const exclusionId = excludedRow!.activeExclusionId!;
    expect(exclusionId).toBeTruthy();

    // Non-admin officer, missing confirmation, short reason, and cross-school attempts are rejected.
    await expect(f.officer.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, exclusionId, reason: "Officer cannot restore exclusion",
      confirmation: restoreConfirmation,
    })).rejects.toThrow();
    await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, exclusionId, reason: "Admin restoring accidental exclusion",
      confirmation: "wrong",
    })).rejects.toThrow("Confirm restoring");
    await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, exclusionId, reason: "too short",
      confirmation: restoreConfirmation,
    })).rejects.toThrow("10-500 characters");
    await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, classId: f.ids.otherClassId, studentId: uncertifiedStudentId, exclusionId,
      reason: "Cross-school class rejection test", confirmation: restoreConfirmation,
    })).rejects.toThrow();

    // Admin restores the excluded student.
    const restoredAt = await f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, exclusionId,
      reason: "Accidental exclusion corrected before class release",
      confirmation: restoreConfirmation,
    });
    expect(typeof restoredAt).toBe("number");

    // Re-restoring without an active exclusion is rejected.
    await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: uncertifiedStudentId, exclusionId,
      reason: "Duplicate restore should be refused",
      confirmation: restoreConfirmation,
    })).rejects.toThrow("does not have an active exclusion");

    // Restoring recomputes readiness, invalidates stale reviewKey, and never bypasses certification.
    const afterRestore = await f.readiness();
    expect(afterRestore.reviewKey).not.toBe(beforeRestore.reviewKey);
    expect(afterRestore).toMatchObject({ ready: false, eligibleCount: 2, certifiedCount: 1, excludedCount: 0 });
    expect(afterRestore.rows.find(r => r.studentId === uncertifiedStudentId)).toMatchObject({
      status: "blocked", reason: "Report not certified", canExclude: true, canRestore: false, activeExclusionId: null,
    });
    await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: beforeRestore.reviewKey!, confirmation,
    })).rejects.toThrow("Roster changed or is not ready");

    // Original exclusion record and audit trail preserve both exclusion and reversal history.
    const exclusionDocs = await f.t.run(ctx =>
      ctx.db.query("classResultExclusions")
        .withIndex("by_school_and_student_and_session_and_term", q =>
          q.eq("schoolId", f.ids.schoolId).eq("studentId", uncertifiedStudentId)
            .eq("sessionId", f.ids.sessionId).eq("termId", f.ids.termId))
        .collect(),
    );
    expect(exclusionDocs).toHaveLength(1);
    expect(exclusionDocs[0]).toMatchObject({
      reason: "Excluded accidentally before review",
      approvedBy: f.ids.adminId,
      restoredAt,
      restoredBy: f.ids.adminId,
      restorationReason: "Accidental exclusion corrected before class release",
    });
    const auditEvents = await f.t.run(ctx =>
      ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", f.ids.schoolId)).collect(),
    );
    expect(auditEvents.filter(e => e.action === "result_release.exclude")).toHaveLength(1);
    expect(auditEvents.filter(e => e.action === "result_release.restore_exclusion")).toHaveLength(1);

    // Certify the restored student and verify clean release + frozen inspection.
    const report = await f.admin.query(api.functions.academic.reportCards.getStudentReportCard, {
      ...f.tuple, studentId: uncertifiedStudentId,
    });
    await f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, {
      ...f.tuple, studentId: uncertifiedStudentId, confirmation: "STU-RESTORE",
      reviewedKey: reportCardReviewKey(report),
    });
    const readyForRelease = await f.readiness();
    expect(readyForRelease).toMatchObject({ ready: true, eligibleCount: 2, certifiedCount: 2, excludedCount: 0 });
    await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
      ...f.tuple, reviewedKey: readyForRelease.reviewKey!, confirmation,
    });
    const frozenView = await f.readiness();
    expect(frozenView.released).not.toBeNull();
    expect(frozenView).toMatchObject({ eligibleCount: 2, certifiedCount: 2, excludedCount: 0 });
    expect(frozenView.rows.every(r => r.canRestore === false && r.activeExclusionId === null)).toBe(true);
    expect(await f.t.run(ctx => getReleasedGradedReport(ctx, {
      ...f.tuple, schoolId: f.ids.schoolId, studentId: uncertifiedStudentId,
    }))).not.toBeNull();
  });

  it("rejects stale exclusion IDs on replacement exclusions and enforces both restore/release orderings", async () => {
    const restoreConfirmation =
      "I reviewed this student and want to restore them to the class release roster.";
    const setupTwoCertified = async () => {
      const f = await fixture();
      await f.certify();
      const secondStudentId = await f.t.run(async ctx => {
        const userId = await ctx.db.insert("users", {
          schoolId: f.ids.schoolId, authId: "student-race", name: "Race Student",
          email: "student-race@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
        });
        const studentId = await ctx.db.insert("students", {
          schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
          admissionNumber: "STU-RACE", createdAt: 1, updatedAt: 1,
        });
        await ctx.db.insert("studentSubjectSelections", {
          schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
          sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
        });
        await ctx.db.insert("assessmentRecords", {
          schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
          sessionId: f.ids.sessionId, termId: f.ids.termId, subjectId: f.ids.subjectId,
          ca1: 15, ca2: 15, ca3: 15, examRawScore: 40, examScaledScore: 40, total: 85,
          gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70,
          status: "draft", enteredBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1,
        });
        return studentId;
      });
      const secondReport = await f.admin.query(api.functions.academic.reportCards.getStudentReportCard, {
        ...f.tuple, studentId: secondStudentId,
      });
      await f.admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, {
        ...f.tuple, studentId: secondStudentId, confirmation: "STU-RACE",
        reviewedKey: reportCardReviewKey(secondReport),
      });
      return { f, secondStudentId };
    };

    // Ordering 1: Restore commits before a competing release with the pre-restore reviewKey,
    // and a stale exclusionId cannot undo a replacement exclusion.
    {
      const { f, secondStudentId } = await setupTwoCertified();
      await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
        ...f.tuple, studentId: secondStudentId, reason: "First exclusion before review",
      });
      const before = await f.readiness();
      const firstExclusionId = before.rows.find(r => r.studentId === secondStudentId)!.activeExclusionId!;
      await f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
        ...f.tuple, studentId: secondStudentId, exclusionId: firstExclusionId,
        reason: "Restored before competing release commits",
        confirmation: restoreConfirmation,
      });
      await expect(f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
        ...f.tuple, reviewedKey: before.reviewKey!, confirmation,
      })).rejects.toThrow("Roster changed or is not ready");

      // Re-exclude the student: the stale firstExclusionId must NOT undo the replacement exclusion.
      await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
        ...f.tuple, studentId: secondStudentId, reason: "Second reviewed exclusion for replacement check",
      });
      await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
        ...f.tuple, studentId: secondStudentId, exclusionId: firstExclusionId,
        reason: "Stale exclusion dialog must not undo replacement",
        confirmation: restoreConfirmation,
      })).rejects.toThrow("Exclusion changed since review");
    }

    // Ordering 2: Release commits first -> restore is refused and frozen roster stays intact.
    {
      const { f, secondStudentId } = await setupTwoCertified();
      await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
        ...f.tuple, studentId: secondStudentId, reason: "Reviewed exclusion frozen at release",
      });
      const ready = await f.readiness();
      const activeExclusionId = ready.rows.find(r => r.studentId === secondStudentId)!.activeExclusionId!;
      await f.officer.mutation(api.functions.academic.resultPublication.releaseClassResults, {
        ...f.tuple, reviewedKey: ready.reviewKey!, confirmation,
      });
      await expect(f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
        ...f.tuple, studentId: secondStudentId, exclusionId: activeExclusionId,
        reason: "Late undo after class release must fail",
        confirmation: restoreConfirmation,
      })).rejects.toThrow("Released roster cannot be changed");
      expect(await f.readiness()).toMatchObject({ eligibleCount: 1, excludedCount: 1 });
    }
  });

  it("refuses a 513th exclusion record before exceeding the retained history limit so undo and release stay available", async () => {
    const restoreConfirmation =
      "I reviewed this student and want to restore them to the class release roster.";
    const f = await fixture();
    await f.certify();
    const secondStudentId = await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "student-limit", name: "Limit Student",
        email: "student-limit@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
        admissionNumber: "STU-LIMIT", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.ids.schoolId, studentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
      });
      for (let i = 0; i < 511; i++) {
        await ctx.db.insert("classResultExclusions", {
          schoolId: f.ids.schoolId, ...f.tuple, studentId,
          reason: `Historical exclusion ${i}`, approvedBy: f.ids.adminId, approvedAt: i + 1,
          restoredAt: i + 2, restoredBy: f.ids.adminId, restorationReason: `Historical restore ${i}`,
        });
      }
      return studentId;
    });

    // 512th exclusion succeeds.
    await f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
      ...f.tuple, studentId: secondStudentId, reason: "512th active exclusion at history limit",
    });
    const atLimit = await f.readiness();
    expect(atLimit).toMatchObject({ ready: true, eligibleCount: 1, excludedCount: 1 });

    // Attempting a 513th exclusion is rejected before inserting so readiness/undo/release stay available.
    await expect(f.admin.mutation(api.functions.academic.resultPublication.excludeStudent, {
      ...f.tuple, studentId: f.ids.studentId, reason: "513th exclusion must be rejected before insert",
    })).rejects.toThrow("Exclusion history limit reached");

    const activeExclusionId = atLimit.rows.find(r => r.studentId === secondStudentId)!.activeExclusionId!;
    await f.admin.mutation(api.functions.academic.resultPublication.restoreExcludedStudent, {
      ...f.tuple, studentId: secondStudentId, exclusionId: activeExclusionId,
      reason: "Undo still works cleanly at the 512-row history cap",
      confirmation: restoreConfirmation,
    });
    expect(await f.readiness()).toMatchObject({ ready: false, eligibleCount: 2, excludedCount: 0 });
  });
});

describe("session-scoped release roster boundaries", () => {
  it("omits prior-session graduates (even >80 historical rows) while keeping current-session evidence reviewable", async () => {
    const f = await fixture();
    await f.certify();
    const { priorSessionId, strayGradId } = await f.t.run(async ctx => {
      const priorSessionId = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2025/26", startDate: 0, endDate: 1,
        isActive: false, createdAt: 0, updatedAt: 0,
      });
      // 85 prior-session graduates still holding student.classId === f.ids.classId
      for (let i = 0; i < 85; i++) {
        const userId = await ctx.db.insert("users", {
          schoolId: f.ids.schoolId, authId: `grad-old-${i}`, name: `Old Grad ${i}`,
          email: `grad-old-${i}@test.invalid`, role: "student", createdAt: 0, updatedAt: 0,
        });
        await ctx.db.insert("students", {
          schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
          admissionNumber: `GRAD-OLD-${i}`, enrollmentStatus: "graduated",
          graduatedAt: 1, graduatingSessionId: priorSessionId, graduatingClassId: f.ids.classId,
          createdAt: 0, updatedAt: 1,
        });
      }
      const strayUserId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "grad-stray", name: "Stray Grad",
        email: "grad-stray@test.invalid", role: "student", createdAt: 0, updatedAt: 0,
      });
      const strayGradId = await ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId: strayUserId,
        admissionNumber: "GRAD-STRAY", enrollmentStatus: "graduated",
        graduatedAt: 1, graduatingSessionId: priorSessionId, graduatingClassId: f.ids.classId,
        createdAt: 0, updatedAt: 1,
      });
      return { priorSessionId, strayGradId };
    });

    // All 86 prior-session graduates with zero 2026/27 evidence are omitted; active class releases cleanly.
    const clean = await f.readiness();
    expect(clean).toMatchObject({ ready: true, eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
    expect(clean.rows.map(r => r.studentId)).toEqual([f.ids.studentId]);

    // If a prior-session graduate DOES have current-session evidence in this class, they still surface for review.
    await f.t.run(ctx => ctx.db.insert("studentSubjectSelections", {
      schoolId: f.ids.schoolId, studentId: strayGradId, classId: f.ids.classId,
      sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 2, updatedAt: 2,
    }));
    const withStray = await f.readiness();
    expect(withStray.ready).toBe(false);
    expect(withStray.rows.find(r => r.studentId === strayGradId)).toMatchObject({
      status: "blocked",
      reasonCode: "evidence_missing",
    });

    // A student whose graduation session is upcoming (starts after the active session) must NOT be dropped from the active release.
    const upcomingGradId = await f.t.run(async ctx => {
      const upcomingSessionId = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2027/28", startDate: 10000, endDate: 20000,
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const userId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "grad-upcoming", name: "Upcoming Grad",
        email: "grad-upcoming@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
      });
      return ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
        admissionNumber: "GRAD-UPCOMING", enrollmentStatus: "graduated",
        graduatedAt: 20000, graduatingSessionId: upcomingSessionId, graduatingClassId: f.ids.classId,
        createdAt: 1, updatedAt: 1,
      });
    });
    const withUpcoming = await f.readiness();
    expect(withUpcoming.rows.find(r => r.studentId === upcomingGradId)).toMatchObject({
      status: "blocked",
    });
    expect(priorSessionId).toBeDefined();
  });

  it("omits promoted-out students from old class, includes them in destination class, and supports archived_before_term on promoted class", async () => {
    const f = await fixture();
    await f.certify();
    const { jss2Id, promotedStudentId, promotedUserId } = await f.t.run(async ctx => {
      const priorSessionId = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2025/26", startDate: 0, endDate: 1,
        isActive: false, createdAt: 0, updatedAt: 0,
      });
      const jss2Id = await ctx.db.insert("classes", {
        schoolId: f.ids.schoolId, name: "JSS 2 - Olive Best", level: "Junior", createdAt: 1, updatedAt: 1,
      });
      const promotedUserId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "promoted-sophia", name: "Sophia Ibekwe",
        email: "sophia@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
      });
      // Stored student.classId stays JSS 1 (f.ids.classId), promoted to JSS 2 for the active session
      const promotedStudentId = await ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId: promotedUserId,
        admissionNumber: "OBCA/25/0014", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("studentPromotions", {
        schoolId: f.ids.schoolId, studentId: promotedStudentId,
        fromClassId: f.ids.classId, toClassId: jss2Id,
        fromSessionId: priorSessionId, toSessionId: f.ids.sessionId,
        subjectEnrollmentMode: "none", subjectEnrollmentCount: 0,
        batchKey: "promo-2026", createdAt: 2, createdBy: f.ids.adminId,
      });
      return { jss2Id, promotedStudentId, promotedUserId };
    });

    // Old class (JSS 1) does NOT list promoted student as "Historical enrollment needs review".
    const jss1Ready = await f.readiness();
    expect(jss1Ready).toMatchObject({ ready: true, eligibleCount: 1, certifiedCount: 1, excludedCount: 0 });
    expect(jss1Ready.rows.map(r => r.studentId)).toEqual([f.ids.studentId]);

    // Destination class (JSS 2) DOES list promoted student.
    const jss2Tuple = { classId: jss2Id, sessionId: f.ids.sessionId, termId: f.ids.termId };
    const jss2BeforeArchive = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, jss2Tuple);
    expect(jss2BeforeArchive.rows.map(r => r.studentId)).toEqual([promotedStudentId]);

    // Archiving promoted student before a later term triggers automatic archived_before_term policy in JSS 2 (not JSS 1).
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, {
      schoolId: f.ids.schoolId, studentId: promotedStudentId,
    });
    const archivedAt = (await f.t.run(ctx => ctx.db.get(promotedStudentId)))!.archivedAt!;
    await f.t.run(ctx => ctx.db.patch(f.ids.termId, { startDate: archivedAt + 1, endDate: archivedAt + 100000 }));

    const jss1AfterArchive = await f.readiness();
    expect(jss1AfterArchive.rows.map(r => r.studentId)).toEqual([f.ids.studentId]);

    const jss2AfterArchive = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, jss2Tuple);
    expect(jss2AfterArchive.rows.find(r => r.studentId === promotedStudentId)).toMatchObject({
      status: "excluded",
      reasonCode: "archived_before_term",
      exclusionSource: "archived_before_term",
      archivedAt,
    });
    expect(promotedUserId).toBeDefined();

    // If the promoted student also has stray current-session evidence in the old class, BOTH classes flag a conflict.
    await f.t.run(ctx => ctx.db.insert("studentSubjectSelections", {
      schoolId: f.ids.schoolId, studentId: promotedStudentId, classId: f.ids.classId,
      sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 3, updatedAt: 3,
    }));
    const jss1Conflict = await f.readiness();
    expect(jss1Conflict.rows.find(r => r.studentId === promotedStudentId)).toMatchObject({
      status: "blocked",
      reasonCode: "class_conflict",
      canExclude: false,
    });
    const jss2Conflict = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, jss2Tuple);
    expect(jss2Conflict.rows.find(r => r.studentId === promotedStudentId)).toMatchObject({
      status: "blocked",
      reasonCode: "class_conflict",
      canExclude: false,
    });
  });

  it("omits students who completed a branch transfer before this term (even with retained selections/promotions), but keeps mid-term transfers and term marks for review", async () => {
    const f = await fixture();
    await f.certify();
    const { beforeTransferStudentId, promotedTransferStudentId, midTermTransferStudentId, jss2Id } = await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.termId, { startDate: 100, endDate: 200 });
      const priorSessionId = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2025/26", startDate: 0, endDate: 1,
        isActive: false, createdAt: 0, updatedAt: 0,
      });
      const jss2Id = await ctx.db.insert("classes", {
        schoolId: f.ids.schoolId, name: "JSS 2 Transfer Class", level: "Junior", createdAt: 1, updatedAt: 1,
      });
      const proprietorPersonId = (await ctx.db.query("persons").first())!._id;
      const groupId = await ctx.db.insert("schoolGroups", {
        name: "Olive Group", slug: "olive-group", proprietorPersonId, status: "active", createdAt: 1, updatedAt: 1,
      });
      const makeTransferred = async (suffix: string, acceptedAt: number) => {
        const userId = await ctx.db.insert("users", {
          schoolId: f.ids.schoolId, authId: `xfer-${suffix}`, name: `Transfer ${suffix}`,
          email: `xfer-${suffix}@test.invalid`, role: "student", isArchived: true,
          archivedAt: acceptedAt, archivedBy: f.ids.adminId, createdAt: 1, updatedAt: acceptedAt,
        });
        const studentId = await ctx.db.insert("students", {
          schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
          admissionNumber: `XFER-${suffix}`, enrollmentStatus: "transferred_out",
          createdAt: 1, updatedAt: acceptedAt,
        });
        await ctx.db.insert("studentTransfers", {
          groupId, sourceSchoolId: f.ids.schoolId, destinationSchoolId: f.ids.otherSchoolId,
          studentId, sourceStudentUserId: userId, studentName: `Transfer ${suffix}`,
          guardianConsentRecorded: true, guardianConsentMethod: "written",
          status: "completed", destinationAcceptedByUserId: f.ids.adminId,
          destinationAcceptedAt: acceptedAt, createdAt: 1, updatedAt: acceptedAt,
        });
        return studentId;
      };
      const beforeTransferStudentId = await makeTransferred("before", 50);
      // Retained session subject selection must not re-add a student who transferred out before this term.
      await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.ids.schoolId, studentId: beforeTransferStudentId, classId: f.ids.classId,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 10, updatedAt: 10,
      });
      // Retained promotion + session subject selection into JSS 2 must also be omitted when transfer completed before term.
      const promotedTransferStudentId = await makeTransferred("before-promoted", 50);
      await ctx.db.insert("studentPromotions", {
        schoolId: f.ids.schoolId, studentId: promotedTransferStudentId,
        fromClassId: f.ids.classId, toClassId: jss2Id,
        fromSessionId: priorSessionId, toSessionId: f.ids.sessionId,
        subjectEnrollmentMode: "none", subjectEnrollmentCount: 0,
        batchKey: "xfer-promo", createdAt: 10, createdBy: f.ids.adminId,
      });
      await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.ids.schoolId, studentId: promotedTransferStudentId, classId: jss2Id,
        sessionId: f.ids.sessionId, subjectId: f.ids.subjectId, createdAt: 10, updatedAt: 10,
      });
      const midTermTransferStudentId = await makeTransferred("midterm", 150);
      return { beforeTransferStudentId, promotedTransferStudentId, midTermTransferStudentId, jss2Id };
    });

    const readiness = await f.readiness();
    expect(readiness.rows.find(r => r.studentId === beforeTransferStudentId)).toBeUndefined();
    expect(readiness.rows.find(r => r.studentId === promotedTransferStudentId)).toBeUndefined();
    expect(readiness.rows.find(r => r.studentId === midTermTransferStudentId)).toMatchObject({
      status: "blocked",
    });

    const jss2Readiness = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, {
      classId: jss2Id, sessionId: f.ids.sessionId, termId: f.ids.termId,
    });
    expect(jss2Readiness.rows.find(r => r.studentId === promotedTransferStudentId)).toBeUndefined();

    // Target-term marks MUST still retain the transferred student for review.
    await f.t.run(async ctx => {
      const record = (await ctx.db.query("assessmentRecords").first())!;
      const { _id, _creationTime, ...data } = record;
      await ctx.db.insert("assessmentRecords", { ...data, studentId: beforeTransferStudentId });
    });
    const withMarks = await f.readiness();
    expect(withMarks.rows.find(r => r.studentId === beforeTransferStudentId)).toMatchObject({
      status: "blocked",
      reasonCode: "enrollment_status",
    });
  });

  it("applies departed_before_term after an effective promotion and omits superseded staged promotions from destination release rosters (S1)", async () => {
    const f = await fixture();
    const { jss2Id, session2Id, term2Id, promotedStudentId, stagedStudentId } = await f.t.run(async ctx => {
      const jss2Id = await ctx.db.insert("classes", {
        schoolId: f.ids.schoolId, name: "JSS 2", level: "JSS2", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("classSubjects", {
        schoolId: f.ids.schoolId, classId: jss2Id, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
      });
      const session2Id = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2026/2027",
        startDate: Date.UTC(2026, 8, 10), endDate: Date.UTC(2027, 6, 30),
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const term2Id = await ctx.db.insert("academicTerms", {
        schoolId: f.ids.schoolId, sessionId: session2Id, name: "First Term",
        startDate: Date.UTC(2026, 8, 10), endDate: Date.UTC(2026, 11, 20),
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const makeStudent = async (suffix: string) => {
        const userId = await ctx.db.insert("users", {
          schoolId: f.ids.schoolId, authId: `s1-${suffix}`, authTokenIdentifier: `test|s1-${suffix}`,
          name: `Student ${suffix}`, email: `s1-${suffix}@test.invalid`, role: "student", createdAt: 1, updatedAt: 1,
        });
        return ctx.db.insert("students", {
          schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
          admissionNumber: `S1-${suffix}`, createdAt: 1, updatedAt: 1,
        });
      };
      const promotedStudentId = await makeStudent("effective");
      const stagedStudentId = await makeStudent("staged");
      return { jss2Id, session2Id, term2Id, promotedStudentId, stagedStudentId };
    });

    // Stage promotions for both students into JSS 2 / session2Id while session 1 is active.
    await f.admin.mutation(api.functions.academic.studentEnrollment.promoteStudents, {
      studentIds: [promotedStudentId, stagedStudentId],
      fromClassId: f.ids.classId, fromSessionId: f.ids.sessionId,
      toClassId: jss2Id, toSessionId: session2Id,
      subjectEnrollmentMode: "all_target_class_subjects",
    });

    // Staged student withdraws BEFORE session2Id activates (promotion superseded by departure).
    const stagedBefore = await f.t.run(ctx => ctx.db.get(stagedStudentId));
    await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId: stagedStudentId, action: "withdraw",
      expectedRevision: stagedBefore!.enrollmentRevision ?? 0,
      operationKey: "s1-staged-withdraw", reason: "Left before next session",
      effectiveDay: "2026-02-01",
    });

    // Activate session2Id and term2Id.
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.sessionId, { isActive: false });
      await ctx.db.patch(f.ids.termId, { isActive: false });
      await ctx.db.patch(session2Id, { isActive: true });
      await ctx.db.patch(term2Id, { isActive: true });
    });

    // Promoted student withdraws AFTER session2Id is active, with effectiveDay strictly before term2 startDate (2026-09-10).
    const promotedBefore = await f.t.run(ctx => ctx.db.get(promotedStudentId));
    await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId: promotedStudentId, action: "withdraw",
      expectedRevision: promotedBefore!.enrollmentRevision ?? 0,
      operationKey: "s1-promoted-withdraw", reason: "Withdrew before term 2 started",
      effectiveDay: "2026-09-05",
    });

    const jss2Readiness = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, {
      classId: jss2Id, sessionId: session2Id, termId: term2Id,
    });
    // Promoted student departed against effective class JSS 2 -> auto-excluded via departed_before_term.
    expect(jss2Readiness.rows.find(r => r.studentId === promotedStudentId)).toMatchObject({
      status: "excluded",
      exclusionSource: "departed_before_term",
      departureStatus: "withdrawn",
      departureDay: "2026-09-05",
    });
    // Staged student whose promotion never took effect is omitted from JSS 2 release roster.
    expect(jss2Readiness.rows.find(r => r.studentId === stagedStudentId)).toBeUndefined();

    // Exact term marks in JSS 2 still retain the staged student for review.
    await f.t.run(async ctx => {
      await ctx.db.insert("assessmentRecords", {
        schoolId: f.ids.schoolId, studentId: stagedStudentId, classId: jss2Id,
        sessionId: session2Id, termId: term2Id, subjectId: f.ids.subjectId,
        ca1: 10, ca2: 10, ca3: 10, examRawScore: 30, examScaledScore: 30, total: 60,
        gradeLetter: "B", remark: "Good", examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40,
        status: "draft", enteredBy: f.ids.adminId, updatedBy: f.ids.adminId, createdAt: 1, updatedAt: 1,
      });
    });
    const withMarks = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, {
      classId: jss2Id, sessionId: session2Id, termId: term2Id,
    });
    expect(withMarks.rows.find(r => r.studentId === stagedStudentId)).toMatchObject({
      status: "blocked",
      reasonCode: "enrollment_status",
    });
  });

  it("aligns archive-and-exclude preflight class with readiness after a promoted student departs and re-enrols in another class (S6)", async () => {
    const f = await fixture();
    const { jss2Id, jss3Id, session2Id, term2Id, studentId } = await f.t.run(async ctx => {
      const jss2Id = await ctx.db.insert("classes", {
        schoolId: f.ids.schoolId, name: "JSS 2", level: "JSS2", createdAt: 1, updatedAt: 1,
      });
      const jss3Id = await ctx.db.insert("classes", {
        schoolId: f.ids.schoolId, name: "JSS 3", level: "JSS3", createdAt: 1, updatedAt: 1,
      });
      for (const cid of [jss2Id, jss3Id]) {
        await ctx.db.insert("classSubjects", {
          schoolId: f.ids.schoolId, classId: cid, subjectId: f.ids.subjectId, createdAt: 1, updatedAt: 1,
        });
      }
      const session2Id = await ctx.db.insert("academicSessions", {
        schoolId: f.ids.schoolId, name: "2026/2027",
        startDate: Date.UTC(2026, 8, 10), endDate: Date.UTC(2027, 6, 30),
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const term2Id = await ctx.db.insert("academicTerms", {
        schoolId: f.ids.schoolId, sessionId: session2Id, name: "First Term",
        startDate: Date.UTC(2026, 8, 10), endDate: Date.UTC(2026, 11, 20),
        isActive: false, createdAt: 1, updatedAt: 1,
      });
      const userId = await ctx.db.insert("users", {
        schoolId: f.ids.schoolId, authId: "s6-student", authTokenIdentifier: "test|s6-student",
        name: "S6 Student", email: "s6@test.invalid", role: "student", createdAt: 1, updatedAt: 1,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId: f.ids.schoolId, classId: f.ids.classId, userId,
        admissionNumber: "S6-1", createdAt: 1, updatedAt: 1,
      });
      return { jss2Id, jss3Id, session2Id, term2Id, studentId };
    });

    await f.admin.mutation(api.functions.academic.studentEnrollment.promoteStudents, {
      studentIds: [studentId], fromClassId: f.ids.classId, fromSessionId: f.ids.sessionId,
      toClassId: jss2Id, toSessionId: session2Id, subjectEnrollmentMode: "all_target_class_subjects",
    });
    await f.t.run(async ctx => {
      await ctx.db.patch(f.ids.sessionId, { isActive: false });
      await ctx.db.patch(f.ids.termId, { isActive: false });
      await ctx.db.patch(session2Id, { isActive: true });
      await ctx.db.patch(term2Id, { isActive: true });
    });

    const beforeDepart = await f.t.run(ctx => ctx.db.get(studentId));
    const departed = await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId, action: "withdraw", expectedRevision: beforeDepart!.enrollmentRevision ?? 0,
      operationKey: "s6-withdraw", reason: "Left before returning in JSS 3", effectiveDay: "2026-09-05",
    });
    await f.admin.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, {
      studentId, action: "re_enrol", expectedRevision: departed.revision,
      operationKey: "s6-reenrol", reason: "Returned into JSS 3", effectiveDay: "2026-10-01",
      placement: { confirmed: true, classId: jss3Id, sessionId: session2Id, subjectIds: [f.ids.subjectId] },
    });

    const archiveContext = await f.admin.query(api.functions.academic.studentEnrollment.getStudentArchiveContext, {
      studentId, schoolId: f.ids.schoolId,
    });
    expect(archiveContext).toMatchObject({
      classId: jss3Id,
      canArchiveAndExclude: true,
      offer: { classId: jss3Id, sessionId: session2Id, termId: term2Id },
    });
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, {
      studentId,
      resultExclusion: {
        sessionId: session2Id, termId: term2Id, classId: jss3Id,
        reason: "Duplicate record after return",
        reviewedKey: archiveContext.offer!.reviewedKey!,
      },
    });
    const jss3Readiness = await f.officer.query(api.functions.academic.resultPublication.getClassReadiness, {
      classId: jss3Id, sessionId: session2Id, termId: term2Id,
    });
    expect(jss3Readiness.rows.find(r => r.studentId === studentId)).toMatchObject({
      status: "excluded",
      exclusionSource: "manual",
    });
  });

  it("blocks bulk report certification when the bulkCertification module is disabled", async () => {
    const f = await fixture();
    await f.t.run((ctx) => ctx.db.patch(f.ids.schoolId, {
      features: { ...ALL_SCHOOL_MODULE_FEATURES, bulkCertification: false },
    }));
    await expect(f.officer.query(api.functions.academic.bulkReportCertification.previewClassCertification, {
      schoolId: f.ids.schoolId,
      classId: f.ids.classId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    })).rejects.toThrow("Bulk report certification is not enabled");
  });
});
