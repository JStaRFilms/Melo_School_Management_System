import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob("../../../**/*.ts")).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);
const adminIdentity = {
  subject: "academic-regression-admin",
  tokenIdentifier: "https://auth.school.test|academic-regression-admin",
};

async function archiveFixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "Selected branch", slug: "selected-archive", status: "active", createdAt: 1, updatedAt: 1 });
    const defaultSchoolId = await ctx.db.insert("schools", { name: "Default branch", slug: "default-archive", status: "active", createdAt: 1, updatedAt: 1 });
    const personId = await ctx.db.insert("persons", { name: "Branch admin", email: "branch-admin@test.invalid", authTokenIdentifier: adminIdentity.tokenIdentifier,
      status: "active", primarySchoolId: defaultSchoolId, createdAt: 1, updatedAt: 1 });
    const adminId = await ctx.db.insert("users", { schoolId, authId: "branch-admin", name: "Branch admin", email: "branch-admin@test.invalid",
      role: "admin", personId, createdAt: 1, updatedAt: 1 });
    const defaultUserId = await ctx.db.insert("users", { schoolId: defaultSchoolId, authId: adminIdentity.subject,
      authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Default admin", email: "default-admin@test.invalid", role: "admin",
      personId, createdAt: 1, updatedAt: 1 });
    for (const [branch, userId, isDefaultBranch] of [[schoolId, adminId, false], [defaultSchoolId, defaultUserId, true]] as const)
      await ctx.db.insert("branchMemberships", { personId, schoolId: branch, legacyUserId: userId, status: "active", isDefaultBranch, joinedAt: 1, updatedAt: 1 });
    const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "Primary", createdAt: 1, updatedAt: 1 });
    const userId = await ctx.db.insert("users", { schoolId, authId: "archive-pupil", name: "Archive pupil", email: "archive-pupil@test.invalid",
      role: "student", createdAt: 1, updatedAt: 1 });
    const studentId = await ctx.db.insert("students", { schoolId, classId, userId, admissionNumber: "ARCHIVE-1", createdAt: 1, updatedAt: 1 });
    return { schoolId, defaultSchoolId, adminId, classId, userId, studentId };
  });
  const admin = t.withIdentity(adminIdentity);
  const args = { schoolId: ids.schoolId, studentId: ids.studentId };
  const addCalendar = () => t.run(async ctx => {
    const sessionId = await ctx.db.insert("academicSessions", { schoolId: ids.schoolId, name: "2026/27", startDate: 1, endDate: Date.now() + 100000,
      isActive: true, createdAt: 1, updatedAt: 1 });
    const termId = await ctx.db.insert("academicTerms", { schoolId: ids.schoolId, sessionId, name: "First", startDate: 2, endDate: Date.now() + 100000,
      isActive: true, createdAt: 1, updatedAt: 1 });
    return { sessionId, termId, classId: ids.classId };
  });
  return { t, ids, admin, args, addCalendar };
}

describe("Admin student record projections", () => {
  it("returns the selected branch roster identity and subject names, not guardian or account details", async () => {
    const f = await archiveFixture();
    const { sessionId, termId, classId } = await f.addCalendar();
    await f.t.run(async ctx => {
      await ctx.db.patch("students", f.ids.studentId, { guardianName: "Private name", guardianPhone: "0000" });
      const subjectId = await ctx.db.insert("subjects", { schoolId: f.ids.schoolId, name: "English", code: "ENG", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("studentSubjectSelections", { ...f.args, classId, sessionId, subjectId, createdAt: 1, updatedAt: 1 });
    });
    const apiRead = api.functions.academic.studentEnrollment;
    await expect(f.admin.query(apiRead.getStudentRecordSummary, f.args)).resolves.toEqual({
      name: "Archive Pupil", admissionNumber: "ARCHIVE-1", className: "Primary 1", photoUrl: null, status: "active", classId, sessionId, termId,
    });
    await expect(f.admin.query(apiRead.getStudentRecordSummary, { ...f.args, schoolId: f.ids.defaultSchoolId })).resolves.toBeNull();
    await expect(f.t.query(apiRead.getStudentRecordSummary, f.args)).rejects.toThrow();
    await expect(f.admin.query(apiRead.getStudentRecordSubjects, { ...f.args, classId, sessionId })).resolves.toEqual({
      subjects: [{ id: expect.any(String), name: "English" }],
    });
    await expect(f.admin.query(apiRead.getStudentRecordSubjects, { ...f.args, schoolId: f.ids.defaultSchoolId, classId, sessionId })).resolves.toBeNull();
  });

  it("returns each linked student's class ID in the selected branch family record", async () => {
    const f = await archiveFixture();
    const { schoolId, adminId, studentId, classId } = f.ids;
    const { siblingId, siblingClassId } = await f.t.run(async ctx => {
      const times = { createdAt: 1, updatedAt: 1 };
      const familyId = await ctx.db.insert("families", { schoolId, name: "Archive family", createdBy: adminId, updatedBy: adminId, ...times });
      await ctx.db.patch("students", studentId, { familyId });
      const siblingClassId = await ctx.db.insert("classes", { schoolId, name: "Primary 2", level: "Primary", ...times });
      const userId = await ctx.db.insert("users", { schoolId, authId: "archive-sibling", name: "Archive sibling", email: "archive-sibling@test.invalid",
        role: "student", ...times });
      const siblingId = await ctx.db.insert("students", { schoolId, classId: siblingClassId, userId, familyId, admissionNumber: "ARCHIVE-2", ...times });
      return { siblingId, siblingClassId };
    });
    const result = await f.admin.query(api.functions.academic.studentEnrollment.getFamilyRecordProfile, f.args);
    expect(result.students).toHaveLength(2);
    expect(result.students).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: studentId, classId, className: "Primary 1" }),
      expect.objectContaining({ _id: siblingId, classId: siblingClassId, className: "Primary 2" }),
    ]));
  });

  it("scopes attendance to Lagos school days and returns no clearance, device, or contact details", async () => {
    const f = await archiveFixture();
    const { sessionId, termId, classId } = await f.addCalendar();
    const at = Date.parse("2026-06-08T16:30:00+01:00");
    await f.t.run(async ctx => {
      await ctx.db.patch("schools", f.ids.schoolId, { features: ALL_SCHOOL_MODULE_FEATURES });
      await ctx.db.patch("academicTerms", termId, { startDate: Date.parse("2026-06-01T12:00:00Z"), endDate: Date.parse("2026-06-08T12:00:00Z") });
      const membership = await ctx.db.query("branchMemberships").filter(q => q.eq(q.field("schoolId"), f.ids.schoolId)).first();
      if (!membership) throw new Error("Missing test membership");
      for (const [clientEventId, capturedAt] of [["inside", at], ["next-day", at + 86_400_000]] as const) {
        await ctx.db.insert("gateEvents", { ...f.args, direction: "out", clientEventId, capturedAt, recordedAt: capturedAt,
          actorUserId: f.ids.adminId, actorMembershipId: membership._id, captureMethod: "search", entryStatusAtCapture: "hold", note: "Private gate note" });
      }
      await ctx.db.insert("reportCardAttendanceStudentValues", { ...f.args, sessionId, termId, classId, timesPresent: 0, createdAt: 1, updatedAt: 1, updatedBy: f.ids.adminId });
    });
    const query = api.functions.academic.studentEnrollment.getStudentRecordAttendance;
    const args = { ...f.args, sessionId, termId };
    await expect(f.admin.query(query, args)).resolves.toEqual({ daysPresent: 0, note: null, gateEnabled: true,
      recent: [{ id: expect.any(String), direction: "out", at }] });
    await expect(f.admin.query(query, { ...args, schoolId: f.ids.defaultSchoolId })).resolves.toBeNull();
    await expect(f.t.query(query, args)).rejects.toThrow();
  });
});

describe("student archive entry path", () => {
  it("reads the selected non-default profile and commits its combined action only with that branch's admin authority", async () => {
    const f = await archiveFixture(); const tuple = await f.addCalendar();
    expect(await f.admin.query(api.functions.academic.studentEnrollment.getStudentProfile, f.args))
      .toMatchObject({ _id: f.ids.studentId, classId: f.ids.classId, name: "Archive Pupil" });
    const context = await f.admin.query(api.functions.academic.studentEnrollment.getStudentArchiveContext, f.args);
    expect(context).toMatchObject({ schoolId: f.ids.schoolId, schoolName: "Selected branch", canArchiveAndExclude: true,
      offer: { ...tuple, termName: "First", sessionName: "2026/27" } });
    const outsiderIdentity = { subject: "default-only", tokenIdentifier: "https://auth.school.test|default-only" };
    await f.t.run(ctx => ctx.db.insert("users", { schoolId: f.ids.defaultSchoolId, authId: outsiderIdentity.subject,
      authTokenIdentifier: outsiderIdentity.tokenIdentifier, name: "Default only", email: "default-only@test.invalid", role: "admin", createdAt: 1, updatedAt: 1 }));
    const outsider = f.t.withIdentity(outsiderIdentity);
    await expect(outsider.query(api.functions.academic.studentEnrollment.getStudentProfile, f.args)).rejects.toThrow();
    await expect(outsider.query(api.functions.academic.studentEnrollment.getStudentArchiveContext, f.args)).rejects.toThrow();
    await expect(outsider.mutation(api.functions.academic.studentEnrollment.archiveStudent, f.args)).rejects.toThrow();
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, { ...f.args,
      resultExclusion: { ...tuple, reviewedKey: context.offer!.reviewedKey!, reason: "Reviewed current term school departure" } });
    const exclusion = await f.t.run(ctx => ctx.db.query("classResultExclusions").unique());
    expect(exclusion).toMatchObject({ schoolId: f.ids.schoolId, studentId: f.ids.studentId, approvedBy: f.ids.adminId });
    expect(await f.t.run(ctx => ctx.db.query("schoolEnrollmentCounts").collect())).toEqual([]);
  });

  it.each(["missing", "ambiguous", "archived"])("keeps archive-only independent of a %s calendar and context reads write nothing", async calendar => {
    const f = await archiveFixture();
    if (calendar !== "missing") {
      const tuple = await f.addCalendar();
      await f.t.run(async ctx => {
        if (calendar === "archived") await ctx.db.patch(tuple.termId, { isArchived: true });
        else await ctx.db.insert("academicTerms", { schoolId: f.ids.schoolId, sessionId: tuple.sessionId,
          name: "Duplicate active", startDate: 2, endDate: 100, isActive: true, createdAt: 1, updatedAt: 1 });
      });
    }
    const context = await f.admin.query(api.functions.academic.studentEnrollment.getStudentArchiveContext, f.args);
    expect(context).toMatchObject({ canArchiveAndExclude: false, offer: null });
    expect(context.unavailableReason).toBeTruthy();
    expect(await f.t.run(ctx => ctx.db.query("auditEvents").collect())).toEqual([]);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.studentId)))?.isArchived).not.toBe(true);
    await f.admin.mutation(api.functions.academic.studentEnrollment.archiveStudent, f.args);
    expect((await f.t.run(ctx => ctx.db.get(f.ids.studentId)))?.isArchived).toBe(true);
    expect(await f.t.run(ctx => ctx.db.query("classResultExclusions").collect())).toEqual([]);
  });





});

describe("student enrollment registered functions", () => {
  it("keeps a promotion visible in its source/current roster, absent from target/current, and present in target/future", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Alpha School",
        slug: "alpha-promotion-roster",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@alpha.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const studentUserId = await ctx.db.insert("users", {
        schoolId,
        authId: "student-roster-auth",
        authTokenIdentifier: "https://auth.school.test|student-roster-auth",
        name: "Promoted Student",
        email: "student@alpha.test",
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      const sourceClassId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 5",
        gradeName: "Primary 5",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const targetClassId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 6",
        gradeName: "Primary 6",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const currentSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 100,
        endDate: 200,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 400,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const futureTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: futureSessionId,
        name: "First Term",
        startDate: 300,
        endDate: 330,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const subjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "Mathematics",
        code: "MTH",
        createdAt: now,
        updatedAt: now,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId: sourceClassId,
        userId: studentUserId,
        admissionNumber: "ALPHA-001",
        enrollmentStatus: "active",
        createdAt: now,
        updatedAt: now,
      });
      return {
        adminId,
        sourceClassId,
        targetClassId,
        currentSessionId,
        futureSessionId,
        futureTermId,
        subjectId,
        studentId,
      };
    });

    await t.withIdentity(adminIdentity).mutation(api.functions.academic.studentEnrollment.promoteStudents, {
      studentIds: [ids.studentId],
      fromClassId: ids.sourceClassId,
      fromSessionId: ids.currentSessionId,
      toClassId: ids.targetClassId,
      toSessionId: ids.futureSessionId,
      subjectEnrollmentMode: "none",
    });

    const [sourceCurrent, targetCurrent, targetFuture] = await Promise.all([
      t.withIdentity(adminIdentity).query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.sourceClassId,
        sessionId: ids.currentSessionId,
      }),
      t.withIdentity(adminIdentity).query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.targetClassId,
        sessionId: ids.currentSessionId,
      }),
      t.withIdentity(adminIdentity).query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.targetClassId,
        sessionId: ids.futureSessionId,
      }),
    ]);

    expect(sourceCurrent.students).toContainEqual(expect.objectContaining({
      _id: ids.studentId,
      promotionStatus: expect.objectContaining({ isPromoted: true }),
    }));
    expect(targetCurrent.students.map((student) => student._id)).not.toContain(ids.studentId);
    expect(targetFuture.students).toContainEqual(expect.objectContaining({
      _id: ids.studentId,
      promotionStatus: expect.objectContaining({ isPromoted: false }),
    }));

    await t.run(async (ctx) => {
      await ctx.db.patch(ids.currentSessionId, { isActive: false });
      await ctx.db.patch(ids.futureSessionId, { isActive: true });
    });

    const admin = t.withIdentity(adminIdentity);
    const [sourceExamSheet, targetExamSheet, sourceReportRoster, targetReportRoster] =
      await Promise.all([
        admin.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
          sessionId: ids.futureSessionId,
          termId: ids.futureTermId,
          classId: ids.sourceClassId,
          subjectId: ids.subjectId,
        }),
        admin.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
          sessionId: ids.futureSessionId,
          termId: ids.futureTermId,
          classId: ids.targetClassId,
          subjectId: ids.subjectId,
        }),
        admin.query(api.functions.academic.reportCards.getStudentsForReportCardBatch, {
          classId: ids.sourceClassId,
          sessionId: ids.futureSessionId,
          termId: ids.futureTermId,
        }),
        admin.query(api.functions.academic.reportCards.getStudentsForReportCardBatch, {
          classId: ids.targetClassId,
          sessionId: ids.futureSessionId,
          termId: ids.futureTermId,
        }),
      ]);

    expect(sourceExamSheet.roster.map((student) => student.studentId)).not.toContain(ids.studentId);
    expect(targetExamSheet.roster.map((student) => student.studentId)).toContain(ids.studentId);
    expect(sourceReportRoster.map((student) => student.studentId)).not.toContain(ids.studentId);
    expect(targetReportRoster.map((student) => student.studentId)).toContain(ids.studentId);

    await admin.mutation(api.functions.academic.studentEnrollment.updateStudent, {
      studentId: ids.studentId,
      classId: ids.sourceClassId,
      confirmClassAssignment: true,
      expectedClassId: ids.targetClassId,
      expectedSessionId: ids.futureSessionId,
    });
    const [targetAfterRestoration, sourceAfterRestoration] = await Promise.all([
      admin.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
        classId: ids.targetClassId,
        subjectId: ids.subjectId,
      }),
      admin.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
        classId: ids.sourceClassId,
        subjectId: ids.subjectId,
      }),
    ]);
    expect(targetAfterRestoration.roster.map((student) => student.studentId)).not.toContain(ids.studentId);
    expect(sourceAfterRestoration.roster.map((student) => student.studentId)).toContain(ids.studentId);
  });



  it("moves active-session subject selections atomically when an administrator changes a student's class", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Class Move School",
        slug: "class-move-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@class-move.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const studentUserId = await ctx.db.insert("users", {
        schoolId,
        authId: "class-move-student",
        name: "David Sterling",
        email: "david@class-move.test",
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      const sourceClassId = await ctx.db.insert("classes", {
        schoolId,
        name: "Secondary 2",
        gradeName: "Secondary 2",
        level: "Secondary",
        createdAt: now,
        updatedAt: now,
      });
      const targetClassId = await ctx.db.insert("classes", {
        schoolId,
        name: "Secondary 3",
        gradeName: "Secondary 3",
        level: "Secondary",
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 200,
        endDate: 300,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const historicalSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const commonSubjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "English",
        code: "ENG",
        createdAt: now,
        updatedAt: now,
      });
      const sourceOnlySubjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "Basic Science",
        code: "BSC",
        createdAt: now,
        updatedAt: now,
      });
      for (const [classId, subjectId] of [
        [sourceClassId, commonSubjectId],
        [sourceClassId, sourceOnlySubjectId],
        [targetClassId, commonSubjectId],
      ] as const) {
        await ctx.db.insert("classSubjects", {
          schoolId,
          classId,
          subjectId,
          createdAt: now,
          updatedAt: now,
        });
      }
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId: sourceClassId,
        userId: studentUserId,
        admissionNumber: "MOVE-001",
        createdAt: now,
        updatedAt: now,
      });
      for (const subjectId of [commonSubjectId, sourceOnlySubjectId]) {
        await ctx.db.insert("studentSubjectSelections", {
          schoolId,
          studentId,
          classId: sourceClassId,
          subjectId,
          sessionId: activeSessionId,
          createdAt: now,
          updatedAt: now,
        });
      }
      await ctx.db.insert("studentSubjectSelections", {
        schoolId,
        studentId,
        classId: sourceClassId,
        subjectId: sourceOnlySubjectId,
        sessionId: historicalSessionId,
        createdAt: now,
        updatedAt: now,
      });
      return {
        studentId,
        sourceClassId,
        targetClassId,
        activeSessionId,
        historicalSessionId,
        commonSubjectId,
        sourceOnlySubjectId,
      };
    });

    const viewer = t.withIdentity(adminIdentity);
    await viewer.mutation(api.functions.academic.studentEnrollment.updateStudent, {
      studentId: ids.studentId,
      classId: ids.targetClassId,
      confirmClassAssignment: true,
      expectedClassId: ids.sourceClassId,
      expectedSessionId: ids.activeSessionId,
    });
    await viewer.mutation(api.functions.academic.studentEnrollment.updateStudent, {
      studentId: ids.studentId,
      classId: ids.targetClassId,
    });

    const [sourceActive, targetActive, sourceHistorical, state] = await Promise.all([
      viewer.query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.sourceClassId,
        sessionId: ids.activeSessionId,
      }),
      viewer.query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.targetClassId,
        sessionId: ids.activeSessionId,
      }),
      viewer.query(api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix, {
        classId: ids.sourceClassId,
        sessionId: ids.historicalSessionId,
      }),
      t.run(async (ctx) => ({
        student: await ctx.db.get(ids.studentId),
        activeSelections: await ctx.db
          .query("studentSubjectSelections")
          .withIndex("by_student_and_session", (q) =>
            q.eq("studentId", ids.studentId).eq("sessionId", ids.activeSessionId),
          )
          .collect(),
        historicalSelections: await ctx.db
          .query("studentSubjectSelections")
          .withIndex("by_student_and_session", (q) =>
            q.eq("studentId", ids.studentId).eq("sessionId", ids.historicalSessionId),
          )
          .collect(),
      })),
    ]);

    expect(sourceActive.students.map((student) => student._id)).not.toContain(ids.studentId);
    expect(targetActive.students.map((student) => student._id)).toEqual([ids.studentId]);
    expect(sourceHistorical.students.map((student) => student._id)).toEqual([ids.studentId]);
    expect(state.student).toMatchObject({ classId: ids.targetClassId });
    expect(state.activeSelections).toEqual([
      expect.objectContaining({
        classId: ids.targetClassId,
        subjectId: ids.commonSubjectId,
      }),
    ]);
    expect(state.historicalSelections).toEqual([
      expect.objectContaining({
        classId: ids.sourceClassId,
        subjectId: ids.sourceOnlySubjectId,
      }),
    ]);
  });



  it("preserves existing member relationship when linking student without a specified relationship", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", { name: "Echo School", slug: "echo-family-link", status: "active", createdAt: now, updatedAt: now });
      const adminId = await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@echo.test", role: "admin", createdAt: now, updatedAt: now });
      const parentId = await ctx.db.insert("users", { schoolId, authId: "parent-echo-auth", authTokenIdentifier: "https://auth.school.test|parent-echo-auth", name: "Grace Adeyemi", email: "parent@echo.test", role: "parent", createdAt: now, updatedAt: now });
      const familyId = await ctx.db.insert("families", { schoolId, name: "Adeyemi Family", createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
      const existingMemberId = await ctx.db.insert("familyMembers", { schoolId, familyId, parentUserId: parentId, relationship: "Mother", isPrimaryContact: true, createdAt: now, updatedAt: now, createdBy: adminId, updatedBy: adminId });
      const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", gradeName: "Primary 1", level: "Primary", createdAt: now, updatedAt: now });
      const studentUserId = await ctx.db.insert("users", { schoolId, authId: "student-echo-auth", authTokenIdentifier: "https://auth.school.test|student-echo-auth", name: "Synthetic Pupil", email: "pupil@echo.test", role: "student", createdAt: now, updatedAt: now });
      const studentId = await ctx.db.insert("students", { schoolId, classId, userId: studentUserId, admissionNumber: "QA-ECHO-001", familyId, createdAt: now, updatedAt: now });
      return { parentId, familyId, existingMemberId, studentId };
    });

    const result = await t.withIdentity(adminIdentity).mutation(api.functions.academic.studentEnrollment.upsertStudentFamilyLink, {
      studentId: ids.studentId,
      email: "parent@echo.test",
      firstName: "Grace",
      lastName: "Adeyemi",
      confirmDuplicateLink: true,
    });

    expect(result.familyMemberId).toBe(ids.existingMemberId);
    const member = await t.run(async (ctx) => ctx.db.get(ids.existingMemberId));
    expect(member?.relationship).toBe("Mother");
  });
});
