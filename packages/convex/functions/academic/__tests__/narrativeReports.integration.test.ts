import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../../../**/*.ts"))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const identity = (name: string) => ({ subject: name, tokenIdentifier: `https://auth.school.test|${name}` });
const fn = api.functions.academic.narrativeReports;

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "School A", slug: "nar-a", status: "active", createdAt: 1, updatedAt: 1 });
    const foreignSchoolId = await ctx.db.insert("schools", { name: "School B", slug: "nar-b", status: "active", createdAt: 1, updatedAt: 1 });
    const user = (schoolId: typeof foreignSchoolId, name: string, role: "admin" | "teacher" | "student" | "parent") =>
      ctx.db.insert("users", { schoolId, authId: name, authTokenIdentifier: identity(name).tokenIdentifier,
        name, email: `${name}@test.local`, role, createdAt: 1, updatedAt: 1 });
    const adminId = await user(schoolId, "nar-admin", "admin");
    const teacherId = await user(schoolId, "nar-teacher", "teacher");
    const otherTeacherId = await user(schoolId, "nar-other-teacher", "teacher");
    const parentId = await user(schoolId, "nar-parent", "parent");
    const studentUserId = await user(schoolId, "nar-student", "student");
    const classId = await ctx.db.insert("classes", { schoolId, name: "Nursery", level: "Foundation", createdAt: 1, updatedAt: 1 });
    const otherClassId = await ctx.db.insert("classes", { schoolId, name: "Second", level: "Primary", createdAt: 1, updatedAt: 1 });
    const foreignClassId = await ctx.db.insert("classes", { schoolId: foreignSchoolId, name: "Foreign", level: "Primary", createdAt: 1, updatedAt: 1 });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2025-26", startDate: 1, endDate: 100, isActive: true, createdAt: 1, updatedAt: 1 });
    const nextSessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026-27", startDate: 101, endDate: 200, isActive: true, createdAt: 1, updatedAt: 1 });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Term 1", startDate: 1, endDate: 30, isActive: true, createdAt: 1, updatedAt: 1 });
    const secondTermId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Term 2", startDate: 31, endDate: 60, isActive: true, createdAt: 1, updatedAt: 1 });
    const familyId = await ctx.db.insert("families", { schoolId, name: "Family", createdAt: 1, updatedAt: 1, createdBy: adminId, updatedBy: adminId });
    await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId: parentId, isPrimaryContact: true,
      createdAt: 1, updatedAt: 1, createdBy: adminId, updatedBy: adminId });
    const studentId = await ctx.db.insert("students", { schoolId, classId, userId: studentUserId, familyId, admissionNumber: "NAR-001", createdAt: 1, updatedAt: 1 });
    const secondStudentUserId = await user(schoolId, "nar-second-student", "student");
    const secondStudentId = await ctx.db.insert("students", { schoolId, classId, userId: secondStudentUserId, admissionNumber: "NAR-002", createdAt: 1, updatedAt: 1 });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Art", code: "ART", createdAt: 1, updatedAt: 1 });
    const secondSubjectId = await ctx.db.insert("subjects", { schoolId, name: "Music", code: "MUS", createdAt: 1, updatedAt: 1 });
    const foreignSubjectId = await ctx.db.insert("subjects", { schoolId: foreignSchoolId, name: "Foreign", code: "FOR", createdAt: 1, updatedAt: 1 });
    for (const id of [subjectId, secondSubjectId]) await ctx.db.insert("classSubjects", { schoolId, classId, subjectId: id, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("teacherAssignments", { schoolId, teacherId, classId, subjectId, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("teacherAssignments", { schoolId, teacherId: otherTeacherId, classId, subjectId: secondSubjectId, createdAt: 1, updatedAt: 1 });
    return { schoolId, foreignSchoolId, adminId, classId, otherClassId, foreignClassId, sessionId, nextSessionId, termId, secondTermId, studentId, secondStudentId, subjectId, secondSubjectId, foreignSubjectId };
  });
  const as = (name: string) => t.withIdentity(identity(`nar-${name}`));
  const selection = { studentId: ids.studentId, classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
  const enable = () => as("admin").mutation(fn.setClassModes, { sessionId: ids.sessionId, classIds: [ids.classId], mode: "narrative" });
  return { t, ids, as, selection, enable };
}

describe("issued class narrative batch", () => {
  it("returns only issued snapshots, counts skipped pupils and refuses other schools and non-admins", async () => {
    const { ids, as, selection, enable } = await fixture();
    await enable();
    const batch = { classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
    expect(await as("admin").query(fn.getIssuedClassBatch, batch)).toMatchObject({ reports: [], skipped: 2 });
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Private draft" });
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.secondSubjectId, comment: "Music" });
    expect(JSON.stringify(await as("admin").query(fn.getIssuedClassBatch, batch))).not.toContain("Private draft");
    const setTitle = (reportAuthorityTitle: string) => as("admin").mutation(api.functions.academic.schoolBranding.updateSchoolProfile, {
      schoolId: ids.schoolId, name: "School A", reportAuthorityTitle,
    });
    await setTitle("Head of School");
    const preview = await as("admin").query(fn.getStaffPreview, selection);
    expect(preview.snapshot.reportAuthorityTitle).toBe("Head of School");
    await as("admin").mutation(fn.publish, { ...selection, reviewedKey: preview.reviewedKey! });
    await setTitle("Director");
    expect(await as("admin").query(fn.getIssuedClassBatch, batch)).toMatchObject({ skipped: 1, reports: [{ snapshot: {
      studentName: "Nar-Student", reportAuthorityTitle: "Head of School",
    } }] });
    await expect(as("teacher").query(fn.getIssuedClassBatch, batch)).rejects.toThrow();
    await expect(as("parent").query(fn.getIssuedClassBatch, batch)).rejects.toThrow();
    await expect(as("admin").query(fn.getIssuedClassBatch, { ...batch, classId: ids.foreignClassId })).rejects.toThrow();
    await expect(as("admin").query(fn.getIssuedClassBatch, { ...batch, termId: ids.nextSessionId as unknown as typeof ids.termId })).rejects.toThrow();
  });
  it("ignores a large present-day class when printing a small inactive historical roster", async () => {
    const { t, ids, as, enable } = await fixture();
    await enable();
    await t.run(async ctx => {
      await ctx.db.patch(ids.sessionId, { isActive: false });
      await ctx.db.insert("studentGraduations", { schoolId: ids.schoolId, studentId: ids.secondStudentId,
        classId: ids.classId, sessionId: ids.sessionId, graduationDate: 90,
        createdAt: 1, createdBy: ids.adminId });
      await ctx.db.insert("issuedNarrativeReports", { schoolId: ids.schoolId, classId: ids.classId,
        sessionId: ids.sessionId, termId: ids.termId, studentId: ids.studentId, issuedAt: 1,
        issuedBy: ids.adminId, snapshot: { schoolName: "School A", studentName: "Historical pupil",
          admissionNumber: "NAR-001", className: "Nursery", sessionName: "2025-26",
          termName: "Term 1", subjects: [{ subjectId: ids.subjectId, name: "Art", order: 0, comment: "Issued" }] } });
      for (let i = 0; i < 41; i++) await ctx.db.insert("students", { schoolId: ids.schoolId,
        classId: ids.classId, userId: ids.adminId, admissionNumber: `NOW-${i}`, createdAt: 1, updatedAt: 1 });
    });
    expect(await as("admin").query(fn.getIssuedClassBatch, {
      classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId,
    })).toMatchObject({ skipped: 1, reports: [{ snapshot: { studentName: "Historical pupil" } }] });
  });
  it("fails closed instead of returning a partial batch above 40 reports", async () => {
    const { t, ids, as, enable } = await fixture();
    await enable();
    await t.run(async ctx => {
      for (let i = 0; i < 40; i++) await ctx.db.insert("students", { schoolId: ids.schoolId, classId: ids.classId,
        userId: ids.adminId, admissionNumber: `B-${i}`, createdAt: 1, updatedAt: 1 });
    });
    await expect(as("admin").query(fn.getIssuedClassBatch, { classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId })).rejects.toThrow(/40 students/);
  });
});

describe("legacy links and historical period resolution", () => {
  it("restores verified graded staff deep links without classId and rejects unrelated staff", async () => {
    const { t, ids, as, selection } = await fixture();
    const period = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
    expect(await as("admin").query(fn.getStaffPeriodReportMode, period)).toEqual({ classId: ids.classId, mode: "graded" });
    expect(await as("teacher").query(fn.getStaffPeriodReportMode, period)).toEqual({ classId: ids.classId, mode: "graded" });
    await expect(as("parent").query(fn.getStaffPeriodReportMode, period)).rejects.toThrow();
    await expect(as("admin").query(fn.getStaffPeriodReportMode, { ...period, studentId: ids.foreignClassId as unknown as typeof ids.studentId })).rejects.toThrow();
    await t.run(ctx => ctx.db.patch(ids.secondStudentId, { classId: ids.otherClassId }));
    await expect(as("teacher").query(fn.getStaffPeriodReportMode, { ...period, studentId: ids.secondStudentId })).rejects.toThrow("Not assigned");
    expect(await as("admin").query(api.functions.academic.reportCards.getStudentReportCard, selection)).toMatchObject({ classId: ids.classId });
  });
  it("marks ambiguous unissued history for review without exposing draft comments, marks, or a guessed class", async () => {
    const { t, ids, as, selection, enable } = await fixture();
    await enable();
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Private narrative draft" });
    await t.run(async ctx => {
      await ctx.db.patch(ids.sessionId, { isActive: false });
      for (const classId of [ids.classId, ids.otherClassId]) await ctx.db.insert("studentSubjectSelections", {
        schoolId: ids.schoolId, studentId: ids.studentId, classId, sessionId: ids.sessionId,
        subjectId: ids.subjectId, createdAt: 1, updatedAt: 1,
      });
    });
    const period = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
    await expect(as("parent").query(fn.getPortalReportSelection, period)).rejects.toThrow("Enrollment history requires review");
    const workspace = await as("parent").query(api.functions.portal.getWorkspaceData, period);
    expect(workspace.selectedReportNeedsReview).toBe(true);
    expect(workspace.selectedReportMode).toBeNull();
    expect(workspace.selectedReportCard).toBeNull();
    expect(workspace.selectedNarrativeReport).toBeNull();
    const history = workspace.history.find(row => row.termId === ids.termId);
    expect(history).toBeUndefined();
    expect(JSON.stringify(workspace)).not.toContain("Private narrative draft");
  });
  it("restores inactive legacy graded history using same-school period records, but not draft narrative fallback", async () => {
    const { t, ids, as, enable } = await fixture();
    await t.run(async ctx => {
      await ctx.db.patch(ids.sessionId, { isActive: false });
      await ctx.db.insert("assessmentRecords", { schoolId: ids.schoolId, classId: ids.classId,
        sessionId: ids.sessionId, termId: ids.termId, subjectId: ids.subjectId,
        studentId: ids.studentId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 50,
        examScaledScore: 50, total: 80, gradeLetter: "A", remark: "Legacy work",
        examInputModeSnapshot: "raw", examRawMaxSnapshot: 100, status: "draft",
        enteredBy: ids.adminId, updatedBy: ids.adminId, createdAt: 1, updatedAt: 1 });
      await ctx.db.patch(ids.studentId, { classId: ids.otherClassId });
    });
    const period = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
    expect(await as("admin").query(fn.getStaffPeriodReportMode, period)).toEqual({ classId: ids.classId, mode: "graded" });
    const graded = await as("parent").query(api.functions.portal.getWorkspaceData, period);
    expect(graded.selectedReportMode).toBe("graded");
    expect(graded.history.find(item => item.termId === ids.termId)).toBeUndefined();
    await enable();
    const narrative = await as("parent").query(api.functions.portal.getWorkspaceData, period);
    expect(narrative.selectedReportMode).toBe("narrative");
    expect(narrative.selectedReportCard).toBeNull();
    expect(narrative.selectedNarrativeReport).toBeNull();
    expect(narrative.history.find(item => item.termId === ids.termId)).toBeUndefined();
    expect(JSON.stringify(narrative)).not.toContain("Legacy work");
  });
});

describe("portal narrative access", () => {
  it("keeps default graded selections on the existing graded path", async () => {
    const { ids, as } = await fixture();
    const workspace = await as("parent").query(api.functions.portal.getWorkspaceData, {
      studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId,
    });
    expect(workspace.selectedReportMode).toBe("graded");
    expect(workspace.selectedNarrativeReport).toBeNull();
    expect(workspace.history.find(item => item.termId === ids.termId)).toBeUndefined();
  });
  it("gates every workspace read before publication, then returns only the issued copy", async () => {
    const { t, ids, as, selection, enable } = await fixture();
    await enable();
    // Simulate pre-existing numeric work from before the class switched modes.
    await t.run(ctx => ctx.db.insert("assessmentRecords", {
      schoolId: ids.schoolId, classId: ids.classId, sessionId: ids.sessionId,
      termId: ids.termId, subjectId: ids.subjectId, studentId: ids.studentId,
      ca1: 10, ca2: 10, ca3: 10, examRawScore: 50, examScaledScore: 50,
      total: 80, gradeLetter: "A", remark: "Old graded draft", examInputModeSnapshot: "raw",
      examRawMaxSnapshot: 100, status: "draft", enteredBy: ids.adminId, updatedBy: ids.adminId,
      createdAt: 1, updatedAt: 1,
    }));
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Private paint note" });
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.secondSubjectId, comment: "Private music note" });
    const portal = api.functions.portal.getWorkspaceData;
    const args = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
    const draft = await as("parent").query(portal, args);
    expect(draft.selectedReportMode).toBe("narrative");
    expect(draft.selectedReportCard).toBeNull();
    expect(draft.selectedNarrativeReport).toBeNull();
    const draftTerm = draft.history.find(item => item.termId === ids.termId);
    expect(draftTerm).toBeUndefined();
    expect(draft.history.find(item => item.termId === ids.secondTermId)).toBeUndefined();
    expect(draft.notifications.every(item => !/pending|comment|score|mark/i.test(item.title + item.body))).toBe(true);
    expect(JSON.stringify(draft)).not.toMatch(/Private paint note|Private music note|Old graded draft|still need marks/);
    const ready = await as("admin").query(fn.getStaffPreview, selection);
    await as("admin").mutation(fn.publish, { ...selection, reviewedKey: ready.reviewedKey! });
    await t.run(async ctx => {
      await ctx.db.patch(ids.subjectId, { name: "Renamed art" });
      await ctx.db.insert("studentPromotions", { schoolId: ids.schoolId, studentId: ids.studentId,
        fromClassId: ids.classId, toClassId: ids.otherClassId, fromSessionId: ids.sessionId,
        toSessionId: ids.nextSessionId, subjectEnrollmentMode: "none", subjectEnrollmentCount: 0,
        batchKey: "portal-history", createdAt: 2, createdBy: ids.adminId });
      await ctx.db.patch(ids.studentId, { classId: ids.otherClassId });
    });
    const issued = await as("parent").query(portal, args);
    expect(issued.selectedReportCard).toBeNull();
    const directIssued = await as("parent").query(fn.getIssuedForPortal, args);
    expect(directIssued).not.toHaveProperty("issuedBy");
    expect((await as("parent").query(fn.getPortalReportSelection, args)).issued).not.toHaveProperty("issuedBy");
    expect(issued.selectedNarrativeReport?.snapshot.subjects).toMatchObject([
      { name: "Art", comment: "Private paint note" }, { name: "Music", comment: "Private music note" },
    ]);
    expect(issued.history.find(item => item.termId === ids.termId)).toMatchObject({ mode: "narrative", issued: true, className: "Nursery" });
    expect(issued.history.find(item => item.termId === ids.termId)).not.toHaveProperty("totalScore");
    expect(JSON.stringify(issued)).not.toMatch(/Renamed art|still need marks/);
    await expect(as("second-student").query(portal, args)).rejects.toThrow();
    await expect(as("teacher").query(portal, args)).rejects.toThrow();
    await t.run(async ctx => {
      for (const [schoolId, name] of [[ids.foreignSchoolId, "foreign-portal-parent"], [ids.schoolId, "unlinked-portal-parent"]] as const) {
        await ctx.db.insert("users", { schoolId, authId: name,
          authTokenIdentifier: identity(name).tokenIdentifier,
          name, email: `${name}@test.local`, role: "parent", createdAt: 1, updatedAt: 1 });
      }
    });
    await expect(t.withIdentity(identity("foreign-portal-parent")).query(portal, args)).rejects.toThrow();
    await expect(t.withIdentity(identity("unlinked-portal-parent")).query(portal, args)).rejects.toThrow();
    await expect(as("parent").query(portal, { ...args, termId: ids.nextSessionId as unknown as typeof ids.termId })).rejects.toThrow();
  });
});

describe("narrative subject reports", () => {


  it("offers stale explicit selections to admin and only assigned teachers after an offering is removed", async () => {
    const { t, ids, as, selection, enable } = await fixture();
    await enable();
    await t.run(async ctx => {
      await ctx.db.insert("studentSubjectSelections", { schoolId: ids.schoolId, studentId: ids.studentId,
        classId: ids.classId, sessionId: ids.sessionId, subjectId: ids.subjectId, createdAt: 1, updatedAt: 1 });
      const offering = await ctx.db.query("classSubjects").withIndex("by_class_and_subject", q =>
        q.eq("classId", ids.classId).eq("subjectId", ids.subjectId)).unique();
      await ctx.db.delete(offering!._id);
    });
    const period = { classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
    const options = api.functions.academic.narrativeEntrySheet.getSubjectOptions;
    expect((await as("admin").query(options, period)).map(option => option.id)).toContain(ids.subjectId);
    expect((await as("teacher").query(options, period)).map(option => option.id)).toContain(ids.subjectId);
    expect((await as("other-teacher").query(options, period)).map(option => option.id)).not.toContain(ids.subjectId);
    expect((await as("teacher").query(api.functions.academic.narrativeEntrySheet.getSheet, { ...period, subjectId: ids.subjectId })).map(row => row.studentId)).toEqual([ids.studentId]);
    await as("teacher").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Still selected" });
    expect((await as("admin").query(fn.getStaffPreview, selection)).snapshot.subjects).toMatchObject([{ subjectId: ids.subjectId, comment: "Still selected" }]);
    await t.run(async ctx => {
      const assignment = await ctx.db.query("teacherAssignments").withIndex("by_class", q =>
        q.eq("classId", ids.classId)).filter(q => q.eq(q.field("subjectId"), ids.subjectId)).first();
      if (assignment) await ctx.db.delete(assignment._id);
    });
    expect((await as("teacher").query(options, period)).map(option => option.id)).not.toContain(ids.subjectId);
    expect((await as("admin").query(options, period)).map(option => option.id)).toContain(ids.subjectId);
    await expect(as("teacher").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Forbidden" })).rejects.toThrow("Not assigned");
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Admin can finish" });
    const review = await as("admin").query(fn.getStaffPreview, selection);
    expect(review.snapshot.subjects).toMatchObject([{ subjectId: ids.subjectId, comment: "Admin can finish" }]);
    expect((await as("admin").mutation(fn.publish, { ...selection, reviewedKey: review.reviewedKey! })).snapshot.subjects)
      .toMatchObject([{ subjectId: ids.subjectId, comment: "Admin can finish" }]);
  });



  it("locks only the matching class and session even past 1,000 graded cards", async () => {
    const { t, ids, as, selection } = await fixture();
    const report = await as("admin").query(api.functions.academic.reportCards.getStudentReportCard, selection);
    for (let batch = 0; batch < 5; batch++) await t.run(async ctx => {
      for (let index = 0; index < 50; index++)
        await ctx.db.insert("issuedReportCards", { schoolId: ids.schoolId, classId: ids.otherClassId,
          studentId: ids.secondStudentId, sessionId: ids.sessionId, termId: ids.termId,
          issuedAt: batch * 50 + index, issuedBy: ids.adminId, report });
    });
    expect((await as("admin").query(fn.listClassModes, { sessionId: ids.sessionId })).find(c => c.classId === ids.classId)?.locked).toBe(false);
    await as("admin").mutation(fn.setClassModes, { sessionId: ids.sessionId, classIds: [ids.classId], mode: "narrative" });
    await t.run(ctx => ctx.db.insert("issuedReportCards", { schoolId: ids.schoolId, classId: ids.classId,
      studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId, issuedAt: 300, issuedBy: ids.adminId, report }));
    expect((await as("admin").query(fn.listClassModes, { sessionId: ids.sessionId })).find(c => c.classId === ids.classId)?.locked).toBe(true);
    for (let batch = 0; batch < 15; batch++) await t.run(async ctx => {
      for (let index = 0; index < 50; index++)
        await ctx.db.insert("issuedReportCards", { schoolId: ids.schoolId, classId: ids.otherClassId,
          studentId: ids.secondStudentId, sessionId: ids.sessionId, termId: ids.termId,
          issuedAt: 301 + batch * 50 + index, issuedBy: ids.adminId, report });
    });
    await expect(as("admin").mutation(fn.setClassModes, { sessionId: ids.nextSessionId, classIds: [ids.classId], mode: "narrative" }))
      .resolves.toBeNull();
    await expect(as("admin").query(fn.listClassModes, { sessionId: ids.sessionId })).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ classId: ids.classId, locked: true })]),
    );
    await expect(as("admin").mutation(fn.setClassModes, { sessionId: ids.sessionId, classIds: [ids.classId], mode: "graded" }))
      .rejects.toThrow("Mode locked");
  });


  it("enforces subject-level access, tenant, enrollment and guards numeric entry", async () => {
    const { ids, as, selection, enable } = await fixture();
    await enable();
    await as("teacher").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Paints carefully." });
    await expect(as("teacher").mutation(fn.saveDraft, { ...selection, subjectId: ids.secondSubjectId, comment: "Wrong teacher" })).rejects.toThrow("Not assigned");
    await expect(as("other-teacher").query(fn.getDraft, { ...selection, subjectId: ids.subjectId })).rejects.toThrow("Not assigned");
    await expect(as("teacher").query(fn.getStaffPreview, selection)).rejects.toThrow("Admin access");
    await expect(as("parent").query(fn.getDraft, { ...selection, subjectId: ids.subjectId })).rejects.toThrow();
    await expect(as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.foreignSubjectId, comment: "Wrong school" })).rejects.toThrow();
    await expect(as("admin").mutation(fn.saveDraft, { ...selection, classId: ids.otherClassId, subjectId: ids.subjectId, comment: "Wrong class" })).rejects.toThrow();
    const sheet = { sessionId: ids.sessionId, termId: ids.termId, classId: ids.classId, subjectId: ids.subjectId };
    await expect(as("admin").query(api.functions.academic.assessmentRecords.getExamEntrySheet, sheet)).rejects.toThrow("narrative");
    await expect(as("admin").mutation(api.functions.academic.assessmentRecords.upsertAssessmentRecordsBulk, {
      ...sheet, records: [{ studentId: ids.studentId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 20 }],
    })).rejects.toThrow("narrative");
  });


  it("reads only an exact issued snapshot after class change without promotion history", async () => {
    const { t, ids, as, selection, enable } = await fixture();
    await enable();
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Old Art" });
    await as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.secondSubjectId, comment: "Old Music" });
    const ready = await as("admin").query(fn.getStaffPreview, selection);
    const issued = await as("admin").mutation(fn.publish, { ...selection, reviewedKey: ready.reviewedKey! });
    await t.run(async ctx => {
      await ctx.db.patch(ids.sessionId, { isActive: false });
      await ctx.db.patch(ids.studentId, { classId: ids.otherClassId });
      await ctx.db.patch(ids.subjectId, { name: "Renamed Art" });
      await ctx.db.insert("classSessionReportModes", { schoolId: ids.schoolId, classId: ids.otherClassId,
        sessionId: ids.sessionId, mode: "narrative", updatedAt: 1, updatedBy: ids.adminId });
      await ctx.db.insert("users", { schoolId: ids.foreignSchoolId, authId: "nar-foreign-admin",
        authTokenIdentifier: identity("nar-foreign-admin").tokenIdentifier, name: "Foreign admin",
        email: "nar-foreign-admin@test.local", role: "admin", createdAt: 1, updatedAt: 1 });
    });
    const deepLink = { studentId: ids.studentId, sessionId: ids.sessionId, termId: ids.termId };
    expect(await as("admin").query(fn.getStaffPeriodReportMode, deepLink))
      .toEqual({ classId: ids.classId, mode: "narrative" });
    expect(await as("teacher").query(fn.getStaffPeriodReportMode, deepLink))
      .toEqual({ classId: ids.classId, mode: "narrative" });
    expect(await as("admin").query(fn.getStaffPreview, selection))
      .toMatchObject({ status: "issued", snapshot: issued.snapshot, issuedAt: issued.issuedAt, reviewedKey: null });
    expect((await as("admin").query(fn.getStaffPreview, selection)).snapshot.subjects)
      .toEqual(issued.snapshot.subjects);
    expect(await as("teacher").query(fn.getStaffPreview, selection))
      .toMatchObject({ status: "issued", snapshot: issued.snapshot });
    await expect(as("teacher").query(fn.getStaffPreview, { ...selection, termId: ids.secondTermId }))
      .rejects.toThrow("not enrolled");
    await expect(as("admin").query(fn.getStaffPreview, { ...selection, classId: ids.otherClassId }))
      .rejects.toThrow("Invalid issued report selection");
    await expect(as("admin").query(fn.getStaffPreview, { ...selection, termId: ids.secondTermId }))
      .rejects.toThrow("not enrolled");
    await expect(as("foreign-admin").query(fn.getStaffPreview, selection)).rejects.toThrow();
    await expect(as("admin").mutation(fn.saveDraft, { ...selection, subjectId: ids.subjectId, comment: "Rewritten" }))
      .rejects.toThrow("not enrolled");
    await expect(as("admin").mutation(fn.saveDraft, { ...selection, termId: ids.secondTermId,
      subjectId: ids.subjectId, comment: "Unissued" })).rejects.toThrow("not enrolled");
  });






});
