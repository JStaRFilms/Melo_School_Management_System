import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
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
  subject: "universal-roster-admin",
  tokenIdentifier: "https://auth.school.test|universal-roster-admin",
};

describe("universal student enrollment and roster counts", () => {
  it("counts only active enrolled students per session in listClasses and omits archived form teacher names", { timeout: 20_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Universal Academy",
        slug: "universal-academy",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@universal.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const archivedTeacherId = await ctx.db.insert("users", {
        schoolId,
        authId: "archived-form-teacher",
        authTokenIdentifier: "https://auth.school.test|archived-form-teacher",
        name: "Former Form Teacher",
        email: "former@universal.test",
        role: "teacher",
        isArchived: true,
        archivedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      const activeTeacherId = await ctx.db.insert("users", {
        schoolId,
        authId: "active-form-teacher",
        authTokenIdentifier: "https://auth.school.test|active-form-teacher",
        name: "Active Form Teacher",
        email: "active@universal.test",
        role: "teacher",
        createdAt: now,
        updatedAt: now,
      });

      const pastSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 200,
        endDate: 299,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 399,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });

      const classAId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        formTeacherId: archivedTeacherId,
        createdAt: now,
        updatedAt: now,
      });
      const classBId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 2",
        gradeName: "Primary 2",
        level: "Primary",
        formTeacherId: activeTeacherId,
        createdAt: now,
        updatedAt: now,
      });

      const makeStudent = async (
        key: string,
        classId: Id<"classes">,
        opts?: {
          enrollmentStatus?: "active" | "graduated" | "withdrawn" | "suspended" | "transferred_out";
          isArchived?: boolean;
          userArchived?: boolean;
          graduatingSessionId?: Id<"academicSessions">;
          graduatingClassId?: Id<"classes">;
        },
      ) => {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `student-${key}`,
          authTokenIdentifier: `https://auth.school.test|student-${key}`,
          name: `Student ${key}`,
          email: `${key}@universal.test`,
          role: "student",
          ...(opts?.userArchived ? { isArchived: true, archivedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        });
        return ctx.db.insert("students", {
          schoolId,
          classId,
          userId,
          admissionNumber: `UNI-${key}`,
          ...(opts?.enrollmentStatus ? { enrollmentStatus: opts.enrollmentStatus } : {}),
          ...(opts?.isArchived ? { isArchived: true, archivedAt: now } : {}),
          ...(opts?.graduatingSessionId ? { graduatingSessionId: opts.graduatingSessionId } : {}),
          ...(opts?.graduatingClassId ? { graduatingClassId: opts.graduatingClassId } : {}),
          createdAt: now,
          updatedAt: now,
        });
      };

      // Class A: 2 currently active (1 explicit active, 1 legacy undefined)
      const activeA1 = await makeStudent("a1", classAId, { enrollmentStatus: "active" });
      const activeA2 = await makeStudent("a2", classAId);
      // Class A phantoms that MUST NOT count in active session:
      await makeStudent("archived", classAId, { isArchived: true, userArchived: true });
      await makeStudent("archived-user", classAId, { enrollmentStatus: "active", userArchived: true });
      const graduatedPrior = await makeStudent("grad-prior", classAId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: pastSessionId,
        graduatingClassId: classAId,
      });
      await ctx.db.insert("studentGraduations", {
        schoolId,
        studentId: graduatedPrior,
        classId: classAId,
        sessionId: pastSessionId,
        graduationDate: 199,
        createdAt: now,
        createdBy: adminId,
      });
      await makeStudent("grad-current", classAId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: activeSessionId,
        graduatingClassId: classAId,
      });
      const withdrawnA = await makeStudent("withdrawn", classAId, { enrollmentStatus: "withdrawn" });
      await makeStudent("suspended", classAId, { enrollmentStatus: "suspended" });
      await makeStudent("transferred", classAId, {
        enrollmentStatus: "transferred_out",
        userArchived: true,
      });

      // Active student whose raw classId is A, but was promoted to B for the active session
      const promotedAToB = await makeStudent("promo-a-to-b", classAId, { enrollmentStatus: "active" });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: promotedAToB,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: pastSessionId,
        toSessionId: activeSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "past-to-active",
        createdAt: now,
        createdBy: adminId,
      });

      // Stage future promotions from activeSession -> futureSession (one active, one withdrawn)
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: activeA1,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "active-to-future-1",
        createdAt: now,
        createdBy: adminId,
      });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: withdrawnA,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "active-to-future-2",
        createdAt: now,
        createdBy: adminId,
      });

      return {
        classAId,
        classBId,
        pastSessionId,
        activeSessionId,
        futureSessionId,
        activeTeacherId,
        activeA1,
        activeA2,
        promotedAToB,
      };
    });

    const viewer = t.withIdentity(adminIdentity);
    const [defaultClasses, activeClasses, futureClasses, pastClasses, classAList, classBList] =
      await Promise.all([
        viewer.query(api.functions.academic.academicSetup.listClasses, {}),
        viewer.query(api.functions.academic.academicSetup.listClasses, {
          sessionId: ids.activeSessionId,
        }),
        viewer.query(api.functions.academic.academicSetup.listClasses, {
          sessionId: ids.futureSessionId,
        }),
        viewer.query(api.functions.academic.academicSetup.listClasses, {
          sessionId: ids.pastSessionId,
        }),
        viewer.query(api.functions.academic.studentEnrollment.listStudentsByClass, {
          classId: ids.classAId,
        }),
        viewer.query(api.functions.academic.studentEnrollment.listStudentsByClass, {
          classId: ids.classBId,
        }),
      ]);

    // Active session: Class A has 2 active students (a1, a2); Class B has 1 (promotedAToB).
    // Dashboard sum = 3, zero phantoms, and archived form teacher name is omitted.
    const defaultA = defaultClasses.find((c) => c._id === ids.classAId);
    const defaultB = defaultClasses.find((c) => c._id === ids.classBId);
    expect(defaultA).toMatchObject({ studentCount: 2 });
    expect(defaultA?.formTeacherId).toBeUndefined();
    expect(defaultA?.formTeacherName).toBeUndefined();
    expect(defaultB).toMatchObject({
      studentCount: 1,
      formTeacherId: ids.activeTeacherId,
      formTeacherName: "Active Form Teacher",
    });
    expect(activeClasses).toEqual(defaultClasses);
    expect(defaultClasses.reduce((sum, c) => sum + (c.studentCount ?? 0), 0)).toBe(3);

    // listStudentsByClass matches active session membership exactly
    expect(classAList.map((s) => s._id).sort()).toEqual([ids.activeA1, ids.activeA2].sort());
    expect(classBList.map((s) => s._id)).toEqual([ids.promotedAToB]);

    // Future session: Class B has 1 staged active student (activeA1); withdrawn student excluded
    expect(futureClasses.find((c) => c._id === ids.classAId)?.studentCount).toBe(0);
    expect(futureClasses.find((c) => c._id === ids.classBId)?.studentCount).toBe(1);

    // Historical past session: Class A has graduatedPrior + promotedAToB = 2
    expect(pastClasses.find((c) => c._id === ids.classAId)?.studentCount).toBe(2);
    expect(pastClasses.find((c) => c._id === ids.classBId)?.studentCount).toBe(0);
  });

  it("enforces universal active enrollment across billing, class archiving, families, matrices, assessments, narratives, and reconciliation", { timeout: 20_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Policy School",
        slug: "policy-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@policy.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const parentId = await ctx.db.insert("users", {
        schoolId,
        authId: "policy-parent",
        authTokenIdentifier: "https://auth.school.test|policy-parent",
        name: "Parent One",
        email: "parent@policy.test",
        role: "parent",
        createdAt: now,
        updatedAt: now,
      });
      const familyId = await ctx.db.insert("families", {
        schoolId,
        name: "Policy Family",
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });
      await ctx.db.insert("familyMembers", {
        schoolId,
        familyId,
        parentUserId: parentId,
        isPrimaryContact: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });

      const pastSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 200,
        endDate: 299,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 399,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: activeSessionId,
        name: "First Term",
        startDate: 200,
        endDate: 230,
        isActive: true,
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

      const classWithActiveId = await ctx.db.insert("classes", {
        schoolId,
        name: "JSS 1",
        gradeName: "JSS 1",
        level: "Secondary",
        createdAt: now,
        updatedAt: now,
      });
      const classOnlyInactiveId = await ctx.db.insert("classes", {
        schoolId,
        name: "JSS 2",
        gradeName: "JSS 2",
        level: "Secondary",
        createdAt: now,
        updatedAt: now,
      });
      const classStagedTargetId = await ctx.db.insert("classes", {
        schoolId,
        name: "JSS 3",
        gradeName: "JSS 3",
        level: "Secondary",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("classSubjects", {
        schoolId,
        classId: classWithActiveId,
        subjectId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("gradingBands", {
        schoolId,
        gradeLetter: "A",
        minScore: 0,
        maxScore: 100,
        remark: "Pass",
        isActive: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });

      const mk = async (
        key: string,
        classId: Id<"classes">,
        opts?: {
          enrollmentStatus?: "active" | "graduated" | "withdrawn" | "transferred_out";
          userArchived?: boolean;
          family?: boolean;
          graduatingSessionId?: Id<"academicSessions">;
          graduatingClassId?: Id<"classes">;
        },
      ) => {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `pol-${key}`,
          authTokenIdentifier: `https://auth.school.test|pol-${key}`,
          name: `Pupil ${key}`,
          email: `${key}@policy.test`,
          role: "student",
          ...(opts?.userArchived ? { isArchived: true, archivedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        });
        return ctx.db.insert("students", {
          schoolId,
          classId,
          userId,
          ...(opts?.family ? { familyId } : {}),
          admissionNumber: `POL-${key}`,
          ...(opts?.enrollmentStatus ? { enrollmentStatus: opts.enrollmentStatus } : {}),
          ...(opts?.graduatingSessionId ? { graduatingSessionId: opts.graduatingSessionId } : {}),
          ...(opts?.graduatingClassId ? { graduatingClassId: opts.graduatingClassId } : {}),
          createdAt: now,
          updatedAt: now,
        });
      };

      const activeStudentId = await mk("active", classWithActiveId, {
        enrollmentStatus: "active",
        family: true,
      });
      const withdrawnStudentId = await mk("withdrawn", classWithActiveId, {
        enrollmentStatus: "withdrawn",
        family: true,
      });
      const transferredStudentId = await mk("transferred", classWithActiveId, {
        enrollmentStatus: "transferred_out",
        userArchived: true,
        family: true,
      });
      const graduatedPriorId = await mk("grad-prior", classWithActiveId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: pastSessionId,
        graduatingClassId: classWithActiveId,
        family: true,
      });
      const graduatedCurrentId = await mk("grad-current", classWithActiveId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: activeSessionId,
        graduatingClassId: classWithActiveId,
      });
      await ctx.db.insert("studentGraduations", {
        schoolId,
        studentId: graduatedCurrentId,
        classId: classWithActiveId,
        sessionId: activeSessionId,
        graduationDate: 299,
        createdAt: now,
        createdBy: adminId,
      });

      // classOnlyInactiveId has only withdrawn, graduated, and transferred_out rows
      await mk("inactive-1", classOnlyInactiveId, { enrollmentStatus: "withdrawn" });
      await mk("inactive-2", classOnlyInactiveId, {
        enrollmentStatus: "transferred_out",
        userArchived: true,
      });
      await mk("inactive-3", classOnlyInactiveId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: pastSessionId,
        graduatingClassId: classOnlyInactiveId,
      });

      // Stage future promotion into classStagedTargetId (so archiving it must be blocked)
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: activeStudentId,
        fromClassId: classWithActiveId,
        toClassId: classStagedTargetId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "future-stage",
        createdAt: now,
        createdBy: adminId,
      });

      // Also attach a historical promotion to transferredStudentId to verify reconciliation preserves it
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: transferredStudentId,
        fromClassId: classOnlyInactiveId,
        toClassId: classWithActiveId,
        fromSessionId: pastSessionId,
        toSessionId: activeSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "hist-transfer",
        createdAt: now,
        createdBy: adminId,
      });

      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Term Tuition",
        currency: "NGN",
        billingMode: "class_default",
        targetClassIds: [classWithActiveId],
        lineItems: [{ id: "tuition", label: "Tuition", amount: 10000, category: "tuition", order: 0 }],
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });

      return {
        schoolId,
        activeSessionId,
        futureSessionId,
        activeTermId,
        subjectId,
        classWithActiveId,
        classOnlyInactiveId,
        classStagedTargetId,
        activeStudentId,
        withdrawnStudentId,
        transferredStudentId,
        graduatedPriorId,
        graduatedCurrentId,
        feePlanId,
      };
    });

    const viewer = t.withIdentity(adminIdentity);

    // 1. Bulk billing invoices ONLY activeStudentId (never withdrawn/transferred/graduated)
    const billRes = await viewer.mutation(api.functions.billing.applyFeePlanToClassStudents, {
      feePlanId: ids.feePlanId,
      classId: ids.classWithActiveId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
    });
    expect(billRes.createdCount).toBe(1);
    const invoicedStudentIds = await t.run(async (ctx) =>
      (await ctx.db.query("studentInvoices").withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId)).collect()).map(
        (inv) => inv.studentId,
      ),
    );
    expect(invoicedStudentIds).toEqual([ids.activeStudentId]);

    // 2. Class archiving: allowed when only non-active students remain; blocked for active or staged-promotion target
    await expect(
      viewer.mutation(api.functions.academic.academicSetup.archiveClass, {
        classId: ids.classWithActiveId,
      }),
    ).rejects.toThrow(/Move all enrolled students/);
    await expect(
      viewer.mutation(api.functions.academic.academicSetup.archiveClass, {
        classId: ids.classStagedTargetId,
      }),
    ).rejects.toThrow(/Move all enrolled students/);
    await expect(
      viewer.mutation(api.functions.academic.academicSetup.archiveClass, {
        classId: ids.classOnlyInactiveId,
      }),
    ).resolves.toBeNull();

    // 3. Family profile counts ONLY activeStudentId
    const familyProfile = await viewer.query(
      api.functions.academic.studentEnrollment.getStudentFamilyProfile,
      { studentId: ids.activeStudentId },
    );
    expect(familyProfile.family?.studentCount).toBe(1);
    expect(familyProfile.students.map((s) => s._id)).toEqual([ids.activeStudentId]);

    // 4. Student subject matrix excludes withdrawn/transferred/prior-graduated, keeps active + same-session graduate
    const matrix = await viewer.query(
      api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix,
      { classId: ids.classWithActiveId, sessionId: ids.activeSessionId },
    );
    expect(matrix.students.map((s) => s._id).sort()).toEqual(
      [ids.activeStudentId, ids.graduatedCurrentId].sort(),
    );

    // 5. Assessment sheet excludes withdrawn/transferred/prior-graduated; keeps active + same-session graduate
    const examSheet = await viewer.query(
      api.functions.academic.assessmentRecords.getExamEntrySheet,
      {
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
        classId: ids.classWithActiveId,
        subjectId: ids.subjectId,
      },
    );
    expect(examSheet.roster.map((r) => r.studentId).sort()).toEqual(
      [ids.activeStudentId, ids.graduatedCurrentId].sort(),
    );

    // 6. Report card batch roster excludes withdrawn/transferred/prior-graduated; keeps active + same-session graduate
    const reportRoster = await viewer.query(
      api.functions.academic.reportCards.getStudentsForReportCardBatch,
      {
        classId: ids.classWithActiveId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
      },
    );
    expect(reportRoster.map((r) => r.studentId).sort()).toEqual(
      [ids.activeStudentId, ids.graduatedCurrentId].sort(),
    );

    // 6b. Narrative entry sheet and issued batch exclude withdrawn/transferred/prior-graduated on active session
    await t.run(async (ctx) => {
      await ctx.db.insert("classSessionReportModes", {
        schoolId: ids.schoolId,
        classId: ids.classWithActiveId,
        sessionId: ids.activeSessionId,
        mode: "narrative",
        updatedAt: 1,
        updatedBy: (await ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId)).first())!._id,
      });
    });
    const narrativeRows = await viewer.query(
      api.functions.academic.narrativeEntrySheet.getSheet,
      {
        classId: ids.classWithActiveId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
        subjectId: ids.subjectId,
      },
    );
    expect(narrativeRows.map((r) => r.studentId).sort()).toEqual(
      [ids.activeStudentId, ids.graduatedCurrentId].sort(),
    );
    const narrativeBatch = await viewer.query(
      api.functions.academic.narrativeReports.getIssuedClassBatch,
      {
        classId: ids.classWithActiveId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
      },
    );
    expect(narrativeBatch).toEqual({ reports: [], skipped: 2 });

    // 7. Promote / graduate reject withdrawn and transferred_out students
    await expect(
      viewer.mutation(api.functions.academic.studentEnrollment.promoteStudents, {
        studentIds: [ids.withdrawnStudentId],
        fromClassId: ids.classWithActiveId,
        fromSessionId: ids.activeSessionId,
        toClassId: ids.classStagedTargetId,
        toSessionId: ids.futureSessionId,
        subjectEnrollmentMode: "none",
      }),
    ).rejects.toThrow(/not available/);
    await expect(
      viewer.mutation(api.functions.academic.studentEnrollment.graduateStudents, {
        studentIds: [ids.withdrawnStudentId],
        classId: ids.classWithActiveId,
        sessionId: ids.activeSessionId,
      }),
    ).rejects.toThrow(/not available/);

    // 8. Reconcile archived students does NOT archive transferred_out records or delete their promotions
    const reconcile = await viewer.mutation(
      api.functions.academic.studentEnrollment.reconcileArchivedStudents,
      {},
    );
    expect(reconcile.reconciledStudents.map((s) => s.studentId)).not.toContain(
      ids.transferredStudentId,
    );
    const preservedTransfer = await t.run(async (ctx) => ({
      student: await ctx.db.get(ids.transferredStudentId),
      promos: await ctx.db
        .query("studentPromotions")
        .withIndex("by_student", (q) => q.eq("studentId", ids.transferredStudentId))
        .collect(),
    }));
    expect(preservedTransfer.student?.isArchived).toBeUndefined();
    expect(preservedTransfer.promos).toHaveLength(1);
  });

  it("covers round-1 edge cases: stored class archive protection, promoted billing, upcoming vs historical writes, active narrative dedupe, graduate subject saves, and historical assessment counts", { timeout: 20_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Edge School",
        slug: "edge-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@edge.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const pastSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const pastTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: pastSessionId,
        name: "First Term",
        startDate: 100,
        endDate: 130,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 200,
        endDate: 299,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const activeTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: activeSessionId,
        name: "First Term",
        startDate: 200,
        endDate: 230,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 399,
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
      const classAId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const classBId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 2",
        gradeName: "Primary 2",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const subjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "English",
        code: "ENG",
        createdAt: now,
        updatedAt: now,
      });
      for (const classId of [classAId, classBId]) {
        await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
        await ctx.db.insert("classSessionReportModes", {
          schoolId,
          classId,
          sessionId: activeSessionId,
          mode: "narrative",
          updatedAt: now,
          updatedBy: adminId,
        });
      }
      await ctx.db.insert("gradingBands", {
        schoolId,
        gradeLetter: "A",
        minScore: 0,
        maxScore: 100,
        remark: "Pass",
        isActive: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });
      const mk = async (
        key: string,
        classId: Id<"classes">,
        opts?: {
          enrollmentStatus?: "active" | "graduated" | "withdrawn" | "transferred_out";
          userArchived?: boolean;
          graduatingSessionId?: Id<"academicSessions">;
          graduatingClassId?: Id<"classes">;
        },
      ) => {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `edge-${key}`,
          authTokenIdentifier: `https://auth.school.test|edge-${key}`,
          name: `Edge ${key}`,
          email: `${key}@edge.test`,
          role: "student",
          ...(opts?.userArchived ? { isArchived: true, archivedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        });
        return ctx.db.insert("students", {
          schoolId,
          classId,
          userId,
          admissionNumber: `EDG-${key}`,
          ...(opts?.enrollmentStatus ? { enrollmentStatus: opts.enrollmentStatus } : {}),
          ...(opts?.graduatingSessionId ? { graduatingSessionId: opts.graduatingSessionId } : {}),
          ...(opts?.graduatingClassId ? { graduatingClassId: opts.graduatingClassId } : {}),
          createdAt: now,
          updatedAt: now,
        });
      };

      // Promoted active student: stored classId = A, active session placement = B
      const promotedActiveId = await mk("promoted", classAId, { enrollmentStatus: "active" });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: promotedActiveId,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: pastSessionId,
        toSessionId: activeSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "edge-promo-active",
        createdAt: now,
        createdBy: adminId,
      });

      // Withdrawn student staged for future session
      const withdrawnFutureId = await mk("withdrawn-future", classBId, { enrollmentStatus: "withdrawn" });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: withdrawnFutureId,
        fromClassId: classBId,
        toClassId: classAId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "edge-promo-future",
        createdAt: now,
        createdBy: adminId,
      });

      // Transferred-out student with an active-session promotion row (S5)
      const transferredActivePromoId = await mk("transferred-promo", classAId, {
        enrollmentStatus: "transferred_out",
        userArchived: true,
      });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: transferredActivePromoId,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: pastSessionId,
        toSessionId: activeSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "edge-promo-transfer",
        createdAt: now,
        createdBy: adminId,
      });

      // Same-session graduate in class B (S6)
      const sameSessionGradId = await mk("same-grad", classBId, {
        enrollmentStatus: "graduated",
        graduatingSessionId: activeSessionId,
        graduatingClassId: classBId,
      });

      // Historical-only student with ONLY an assessmentRecord in pastSessionId / classBId (S7)
      const marksOnlyPastId = await mk("marks-only", classBId, { enrollmentStatus: "withdrawn" });
      await ctx.db.insert("assessmentRecords", {
        schoolId,
        sessionId: pastSessionId,
        termId: pastTermId,
        classId: classBId,
        subjectId,
        studentId: marksOnlyPastId,
        ca1: 10,
        ca2: 10,
        ca3: 10,
        examRawScore: 50,
        examScaledScore: 50,
        total: 80,
        gradeLetter: "A",
        remark: "Pass",
        examInputModeSnapshot: "raw40",
        examRawMaxSnapshot: 40,
        status: "draft",
        enteredBy: adminId,
        updatedBy: adminId,
        createdAt: now,
        updatedAt: now,
      });

      // Active student in class B with NO historical evidence in pastSessionId (S3)
      const currentOnlyStudentId = await mk("current-only", classBId, { enrollmentStatus: "active" });

      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId,
        name: "Manual Extra",
        currency: "NGN",
        billingMode: "manual_extra",
        targetClassIds: [],
        lineItems: [{ id: "extra", label: "Extra", amount: 5000, category: "activity", order: 0 }],
        installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminId,
        updatedBy: adminId,
      });

      return {
        schoolId,
        pastSessionId,
        pastTermId,
        activeSessionId,
        activeTermId,
        futureSessionId,
        futureTermId,
        classAId,
        classBId,
        subjectId,
        promotedActiveId,
        withdrawnFutureId,
        transferredActivePromoId,
        sameSessionGradId,
        marksOnlyPastId,
        currentOnlyStudentId,
        feePlanId,
      };
    });

    const viewer = t.withIdentity(adminIdentity);

    // S1: Archiving classA is still blocked because promotedActiveId has stored student.classId === classA
    await expect(
      viewer.mutation(api.functions.academic.academicSetup.archiveClass, { classId: ids.classAId }),
    ).rejects.toThrow(/Move all enrolled students/);

    // S2: Billing picker with sessionId lists promotedActiveId in classB, and createInvoiceFromFeePlan accepts it
    const pickedB = await viewer.query(api.functions.academic.studentEnrollment.listStudentsByClass, {
      classId: ids.classBId,
      sessionId: ids.activeSessionId,
    });
    expect(pickedB.map((s) => s._id)).toContain(ids.promotedActiveId);
    const createdInvoice = await viewer.mutation(api.functions.billing.createInvoiceFromFeePlan, {
      feePlanId: ids.feePlanId,
      studentId: ids.promotedActiveId,
      classId: ids.classBId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
    });
    expect(createdInvoice.studentId).toBe(ids.promotedActiveId);
    await expect(
      viewer.mutation(api.functions.billing.createInvoiceFromFeePlan, {
        feePlanId: ids.feePlanId,
        studentId: ids.withdrawnFutureId,
        classId: ids.classBId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
      }),
    ).rejects.toThrow(/Student not found in the selected class/);

    // S3: Upcoming exam sheet excludes withdrawnFutureId; historical write rejects currentOnlyStudentId
    const futureSheet = await viewer.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      sessionId: ids.futureSessionId,
      termId: ids.futureTermId,
      classId: ids.classAId,
      subjectId: ids.subjectId,
    });
    expect(futureSheet.roster.map((r) => r.studentId)).not.toContain(ids.withdrawnFutureId);
    const histWrite = await viewer.mutation(api.functions.academic.assessmentRecords.upsertAssessmentRecordsBulk, {
      sessionId: ids.pastSessionId,
      termId: ids.pastTermId,
      classId: ids.classBId,
      subjectId: ids.subjectId,
      records: [{ studentId: ids.currentOnlyStudentId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 30 }],
    });
    expect(histWrite.created).toBe(0);
    expect(histWrite.errors).toEqual([
      expect.objectContaining({ studentId: ids.currentOnlyStudentId, field: "record" }),
    ]);

    // S4: Active narrative batch for classA has 0 skipped (promotedActiveId is only counted in classB)
    const batchA = await viewer.query(api.functions.academic.narrativeReports.getIssuedClassBatch, {
      classId: ids.classAId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
    });
    expect(batchA).toEqual({ reports: [], skipped: 0 });
    const batchB = await viewer.query(api.functions.academic.narrativeReports.getIssuedClassBatch, {
      classId: ids.classBId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
    });
    // classB has promotedActiveId + currentOnlyStudentId + sameSessionGradId = 3 eligible students (S14)
    expect(batchB).toEqual({ reports: [], skipped: 3 });
    const sheetB = await viewer.query(api.functions.academic.narrativeEntrySheet.getSheet, {
      classId: ids.classBId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
      subjectId: ids.subjectId,
    });
    expect(sheetB.map((r) => r.studentId)).toContain(ids.sameSessionGradId);

    // S5: Narrative saveDraft rejects transferredActivePromoId even with an active-session promotion row
    await expect(
      viewer.mutation(api.functions.academic.narrativeReports.saveDraft, {
        classId: ids.classBId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
        studentId: ids.transferredActivePromoId,
        subjectId: ids.subjectId,
        comment: "Should be blocked",
      }),
    ).rejects.toThrow(/not enrolled/);

    // S6: setStudentSubjectSelections allows sameSessionGradId in their graduating session
    await expect(
      viewer.mutation(api.functions.academic.studentEnrollment.setStudentSubjectSelections, {
        studentId: ids.sameSessionGradId,
        classId: ids.classBId,
        sessionId: ids.activeSessionId,
        subjectIds: [ids.subjectId],
      }),
    ).resolves.toBeNull();

    // S7: Historical listClasses counts marksOnlyPastId in classB via assessmentRecords evidence
    const pastClasses = await viewer.query(api.functions.academic.academicSetup.listClasses, {
      sessionId: ids.pastSessionId,
    });
    expect(pastClasses.find((c) => c._id === ids.classBId)?.studentCount).toBe(1);
  });

  it("covers round-2 edge cases: upcoming report/narrative previews, 41-stored/20-eligible narrative batch, mixed promo+marks history, no-active-session consistency, and stale upcoming selections", { timeout: 25_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Round2 School",
        slug: "round2-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@round2.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const olderSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2023/2024",
        startDate: 50,
        endDate: 99,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const pastSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const pastTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: pastSessionId,
        name: "First Term",
        startDate: 100,
        endDate: 130,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 200,
        endDate: 299,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const activeTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: activeSessionId,
        name: "First Term",
        startDate: 200,
        endDate: 230,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 399,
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

      const classAId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 1",
        gradeName: "Primary 1",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const classBId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 2",
        gradeName: "Primary 2",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const classBatchId = await ctx.db.insert("classes", {
        schoolId,
        name: "Primary 3",
        gradeName: "Primary 3",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const subjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "Science",
        code: "SCI",
        createdAt: now,
        updatedAt: now,
      });
      for (const classId of [classAId, classBId, classBatchId]) {
        await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
      }
      await ctx.db.insert("classSessionReportModes", {
        schoolId,
        classId: classAId,
        sessionId: futureSessionId,
        mode: "narrative",
        updatedAt: now,
        updatedBy: adminId,
      });
      await ctx.db.insert("classSessionReportModes", {
        schoolId,
        classId: classBatchId,
        sessionId: activeSessionId,
        mode: "narrative",
        updatedAt: now,
        updatedBy: adminId,
      });
      await ctx.db.insert("gradingBands", {
        schoolId,
        gradeLetter: "A",
        minScore: 0,
        maxScore: 100,
        remark: "Pass",
        isActive: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });

      const mk = async (
        key: string,
        classId: Id<"classes">,
        enrollmentStatus: "active" | "withdrawn" | "graduated" = "active",
      ) => {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `r2-${key}`,
          authTokenIdentifier: `https://auth.school.test|r2-${key}`,
          name: `R2 ${key}`,
          email: `${key}@round2.test`,
          role: "student",
          createdAt: now,
          updatedAt: now,
        });
        return ctx.db.insert("students", {
          schoolId,
          classId,
          userId,
          admissionNumber: `R2-${key}`,
          enrollmentStatus,
          createdAt: now,
          updatedAt: now,
        });
      };

      // S3 & S8: Withdrawn student staged for upcoming session in classA
      const withdrawnUpcomingId = await mk("withdrawn-up", classBId, "withdrawn");
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: withdrawnUpcomingId,
        fromClassId: classBId,
        toClassId: classAId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r2-up",
        createdAt: now,
        createdBy: adminId,
      });

      // S4: classBatchId has 20 active + 21 withdrawn = 41 stored rows, only 20 eligible
      for (let i = 0; i < 20; i++) {
        await mk(`batch-active-${i}`, classBatchId, "active");
      }
      for (let i = 0; i < 21; i++) {
        await mk(`batch-withdrawn-${i}`, classBatchId, "withdrawn");
      }

      // S7: Student has BOTH an incoming promotion to classA for pastSession AND saved marks in classB for pastSession
      const mixedHistoryId = await mk("mixed-hist", classAId, "active");
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: mixedHistoryId,
        fromClassId: classBId,
        toClassId: classAId,
        fromSessionId: olderSessionId,
        toSessionId: pastSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r2-mixed",
        createdAt: now,
        createdBy: adminId,
      });
      await ctx.db.insert("assessmentRecords", {
        schoolId,
        sessionId: pastSessionId,
        termId: pastTermId,
        classId: classBId,
        subjectId,
        studentId: mixedHistoryId,
        ca1: 15,
        ca2: 15,
        ca3: 10,
        examRawScore: 30,
        examScaledScore: 30,
        total: 70,
        gradeLetter: "A",
        remark: "Pass",
        examInputModeSnapshot: "raw40",
        examRawMaxSnapshot: 40,
        status: "draft",
        enteredBy: adminId,
        updatedBy: adminId,
        createdAt: now,
        updatedAt: now,
      });

      // S11: Active student with stale subject selection in futureSession / classB (no promotion)
      const staleSelectionStudentId = await mk("stale-sel", classAId, "active");
      await ctx.db.insert("studentSubjectSelections", {
        schoolId,
        studentId: staleSelectionStudentId,
        classId: classBId,
        subjectId,
        sessionId: futureSessionId,
        createdAt: now,
        updatedAt: now,
      });

      return {
        schoolId,
        pastSessionId,
        pastTermId,
        activeSessionId,
        activeTermId,
        futureSessionId,
        futureTermId,
        classAId,
        classBId,
        classBatchId,
        subjectId,
        withdrawnUpcomingId,
        mixedHistoryId,
        staleSelectionStudentId,
      };
    });

    const viewer = t.withIdentity(adminIdentity);

    // S3: Single-student report card preview rejects withdrawn student staged for upcoming session
    await expect(
      viewer.query(api.functions.academic.reportCards.getStudentReportCard, {
        studentId: ids.withdrawnUpcomingId,
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
        classId: ids.classAId,
      }),
    ).rejects.toThrow(/no report-card history/);

    // S4: Active narrative batch with 41 stored rows (20 eligible + 21 withdrawn) succeeds with skipped: 20
    const batch = await viewer.query(api.functions.academic.narrativeReports.getIssuedClassBatch, {
      classId: ids.classBatchId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
    });
    expect(batch).toEqual({ reports: [], skipped: 20 });

    // S7: Student with both promo->classA and marks in classB is counted in historical classB and editable in classB
    const pastClasses = await viewer.query(api.functions.academic.academicSetup.listClasses, {
      sessionId: ids.pastSessionId,
    });
    expect(pastClasses.find((c) => c._id === ids.classAId)?.studentCount).toBe(1);
    expect(pastClasses.find((c) => c._id === ids.classBId)?.studentCount).toBe(1);
    const pastSheetB = await viewer.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      sessionId: ids.pastSessionId,
      termId: ids.pastTermId,
      classId: ids.classBId,
      subjectId: ids.subjectId,
    });
    expect(pastSheetB.roster.map((r) => r.studentId)).toContain(ids.mixedHistoryId);
    const pastUpdateB = await viewer.mutation(api.functions.academic.assessmentRecords.upsertAssessmentRecordsBulk, {
      sessionId: ids.pastSessionId,
      termId: ids.pastTermId,
      classId: ids.classBId,
      subjectId: ids.subjectId,
      records: [{ studentId: ids.mixedHistoryId, ca1: 16, ca2: 15, ca3: 10, examRawScore: 30 }],
    });
    expect(pastUpdateB.errors).toEqual([]);
    expect(pastUpdateB.updated).toBe(1);

    // S8: Upcoming narrative sheet, batch, and saveDraft all exclude withdrawnUpcomingId
    const upcomingNarrativeSheet = await viewer.query(api.functions.academic.narrativeEntrySheet.getSheet, {
      classId: ids.classAId,
      sessionId: ids.futureSessionId,
      termId: ids.futureTermId,
      subjectId: ids.subjectId,
    });
    expect(upcomingNarrativeSheet).toEqual([]);
    const upcomingNarrativeBatch = await viewer.query(api.functions.academic.narrativeReports.getIssuedClassBatch, {
      classId: ids.classAId,
      sessionId: ids.futureSessionId,
      termId: ids.futureTermId,
    });
    expect(upcomingNarrativeBatch).toEqual({ reports: [], skipped: 0 });
    await expect(
      viewer.mutation(api.functions.academic.narrativeReports.saveDraft, {
        classId: ids.classAId,
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
        studentId: ids.withdrawnUpcomingId,
        subjectId: ids.subjectId,
        comment: "Blocked",
      }),
    ).rejects.toThrow(/not enrolled/);

    // S11: Stale subject selection does NOT admit unpromoted active student to upcoming matrix
    const upcomingMatrixB = await viewer.query(
      api.functions.academic.studentEnrollment.getClassStudentSubjectMatrix,
      { classId: ids.classBId, sessionId: ids.futureSessionId },
    );
    expect(upcomingMatrixB.students.map((s) => s._id)).not.toContain(ids.staleSelectionStudentId);

    // S9: With no active session configured, explicit inactive session agrees across listClasses & listStudentsByClass,
    // and staged destinations remain protected from archiving.
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.activeSessionId, { isActive: false });
      const stagedOnlyClassId = await ctx.db.insert("classes", {
        schoolId: ids.schoolId,
        name: "Primary 4",
        gradeName: "Primary 4",
        level: "Primary",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("studentPromotions", {
        schoolId: ids.schoolId,
        studentId: ids.staleSelectionStudentId,
        fromClassId: ids.classAId,
        toClassId: stagedOnlyClassId,
        fromSessionId: ids.activeSessionId,
        toSessionId: ids.futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r2-no-active",
        createdAt: 2,
        createdBy: (await ctx.db.query("users").withIndex("by_school", (q) => q.eq("schoolId", ids.schoolId)).first())!._id,
      });
    });
    const [inactiveClasses, inactivePickerA, inactivePickerBatch] = await Promise.all([
      viewer.query(api.functions.academic.academicSetup.listClasses, {
        sessionId: ids.activeSessionId,
      }),
      viewer.query(api.functions.academic.studentEnrollment.listStudentsByClass, {
        classId: ids.classAId,
        sessionId: ids.activeSessionId,
      }),
      viewer.query(api.functions.academic.studentEnrollment.listStudentsByClass, {
        classId: ids.classBatchId,
        sessionId: ids.activeSessionId,
      }),
    ]);
    // classA has 1 student with explicit fromSessionId evidence; classBatch has 0 unpromoted students
    expect(inactiveClasses.find((c) => c._id === ids.classAId)?.studentCount).toBe(1);
    expect(inactivePickerA.map((s) => s._id)).toEqual([ids.staleSelectionStudentId]);
    expect(inactiveClasses.find((c) => c._id === ids.classBatchId)?.studentCount).toBe(0);
    expect(inactivePickerBatch).toEqual([]);
    const stagedOnlyClass = inactiveClasses.find((c) => c.name === "Primary 4")!;
    await expect(
      viewer.mutation(api.functions.academic.academicSetup.archiveClass, {
        classId: stagedOnlyClass._id,
      }),
    ).rejects.toThrow(/Move all enrolled students/);
  });

  it("covers round-3 edge cases: omitted classId upcoming report preview, active narrative departure writes, historical batch/builder parity, and archived historical narrative batch filtering", { timeout: 20_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Round3 School",
        slug: "round3-school",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@round3.test",
        role: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const olderSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2023/2024",
        startDate: 50,
        endDate: 99,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const pastSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: 199,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const pastTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: pastSessionId,
        name: "First Term",
        startDate: 100,
        endDate: 130,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      });
      const activeSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 200,
        endDate: 299,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const activeTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: activeSessionId,
        name: "First Term",
        startDate: 200,
        endDate: 230,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const futureSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2026/2027",
        startDate: 300,
        endDate: 399,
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
      const classAId = await ctx.db.insert("classes", {
        schoolId,
        name: "Class A",
        gradeName: "Class A",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const classBId = await ctx.db.insert("classes", {
        schoolId,
        name: "Class B",
        gradeName: "Class B",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const examClassId = await ctx.db.insert("classes", {
        schoolId,
        name: "Exam Class",
        gradeName: "Exam Class",
        level: "Primary",
        createdAt: now,
        updatedAt: now,
      });
      const subjectId = await ctx.db.insert("subjects", {
        schoolId,
        name: "Math",
        code: "MTH",
        createdAt: now,
        updatedAt: now,
      });
      for (const classId of [classAId, classBId, examClassId]) {
        await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
      }
      for (const classId of [classAId, classBId]) {
        await ctx.db.insert("classSessionReportModes", {
          schoolId,
          classId,
          sessionId: activeSessionId,
          mode: "narrative",
          updatedAt: now,
          updatedBy: adminId,
        });
      }
      await ctx.db.insert("classSessionReportModes", {
        schoolId,
        classId: classAId,
        sessionId: pastSessionId,
        mode: "narrative",
        updatedAt: now,
        updatedBy: adminId,
      });
      await ctx.db.insert("gradingBands", {
        schoolId,
        gradeLetter: "A",
        minScore: 0,
        maxScore: 100,
        remark: "Pass",
        isActive: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });

      const mk = async (
        key: string,
        classId: Id<"classes">,
        opts?: { enrollmentStatus?: "active" | "withdrawn"; isArchived?: boolean },
      ) => {
        const userId = await ctx.db.insert("users", {
          schoolId,
          authId: `r3-${key}`,
          authTokenIdentifier: `https://auth.school.test|r3-${key}`,
          name: `R3 ${key}`,
          email: `${key}@round3.test`,
          role: "student",
          ...(opts?.isArchived ? { isArchived: true, archivedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        });
        return ctx.db.insert("students", {
          schoolId,
          classId,
          userId,
          admissionNumber: `R3-${key}`,
          enrollmentStatus: opts?.enrollmentStatus ?? "active",
          ...(opts?.isArchived ? { isArchived: true, archivedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        });
      };

      // S3: Unstaged active student & withdrawn staged student in upcoming session
      const unstagedActiveId = await mk("unstaged", classAId);
      const withdrawnStagedId = await mk("withdrawn-staged", classAId, { enrollmentStatus: "withdrawn" });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: withdrawnStagedId,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: activeSessionId,
        toSessionId: futureSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r3-up",
        createdAt: now,
        createdBy: adminId,
      });

      // S12: Active student moved mid-term from classA -> classB within activeSession
      const movedActiveId = await mk("moved-active", classBId);
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: movedActiveId,
        fromClassId: classAId,
        toClassId: classBId,
        fromSessionId: activeSessionId,
        toSessionId: activeSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r3-midterm",
        createdAt: now,
        createdBy: adminId,
      });

      // S13 & S17: Historical student with stale selection in examClass, but incoming promotion to classB (no marks in examClass)
      const staleHistSelectionId = await mk("stale-hist", classBId);
      await ctx.db.insert("studentSubjectSelections", {
        schoolId,
        studentId: staleHistSelectionId,
        classId: examClassId,
        subjectId,
        sessionId: pastSessionId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("studentPromotions", {
        schoolId,
        studentId: staleHistSelectionId,
        fromClassId: examClassId,
        toClassId: classBId,
        fromSessionId: olderSessionId,
        toSessionId: pastSessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "r3-hist-promo",
        createdAt: now,
        createdBy: adminId,
      });

      // S15: Historical narrative batch with 1 archived unissued student + 1 archived issued student
      const archivedUnissuedId = await mk("arch-unissued", classAId, { isArchived: true });
      const archivedIssuedId = await mk("arch-issued", classAId, { isArchived: true });
      for (const studentId of [archivedUnissuedId, archivedIssuedId]) {
        await ctx.db.insert("studentGraduations", {
          schoolId,
          studentId,
          classId: classAId,
          sessionId: pastSessionId,
          graduationDate: 199,
          createdAt: now,
          createdBy: adminId,
        });
      }
      await ctx.db.insert("issuedNarrativeReports", {
        schoolId,
        classId: classAId,
        sessionId: pastSessionId,
        termId: pastTermId,
        studentId: archivedIssuedId,
        issuedAt: now,
        issuedBy: adminId,
        snapshot: {
          schoolName: "Round3 School",
          studentName: "R3 arch-issued",
          admissionNumber: "R3-arch-issued",
          className: "Class A",
          sessionName: "2024/2025",
          termName: "First Term",
          subjects: [{ subjectId, name: "Math", order: 0, comment: "Issued" }],
        },
      });

      return {
        pastSessionId,
        pastTermId,
        activeSessionId,
        activeTermId,
        futureSessionId,
        futureTermId,
        classAId,
        classBId,
        examClassId,
        subjectId,
        unstagedActiveId,
        withdrawnStagedId,
        movedActiveId,
        staleHistSelectionId,
        archivedIssuedId,
      };
    });

    const viewer = t.withIdentity(adminIdentity);

    // S3: Omitted classId in upcoming session rejects unstaged active and withdrawn staged previews
    await expect(
      viewer.query(api.functions.academic.reportCards.getStudentReportCard, {
        studentId: ids.unstagedActiveId,
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
      }),
    ).rejects.toThrow(/no report-card history/);
    await expect(
      viewer.query(api.functions.academic.reportCards.getStudentReportCard, {
        studentId: ids.withdrawnStagedId,
        sessionId: ids.futureSessionId,
        termId: ids.futureTermId,
      }),
    ).rejects.toThrow(/no report-card history/);

    // S12: Active narrative sheet and write mutations exclude movedActiveId from departed classA
    const activeSheetA = await viewer.query(api.functions.academic.narrativeEntrySheet.getSheet, {
      classId: ids.classAId,
      sessionId: ids.activeSessionId,
      termId: ids.activeTermId,
      subjectId: ids.subjectId,
    });
    expect(activeSheetA.map((r) => r.studentId)).not.toContain(ids.movedActiveId);
    await expect(
      viewer.mutation(api.functions.academic.narrativeReports.saveDraft, {
        classId: ids.classAId,
        sessionId: ids.activeSessionId,
        termId: ids.activeTermId,
        studentId: ids.movedActiveId,
        subjectId: ids.subjectId,
        comment: "Blocked on old class",
      }),
    ).rejects.toThrow(/not enrolled/);

    // S13 & S17: Historical report card batch AND exam entry sheet exclude staleHistSelectionId from examClass
    const [pastRosterExam, pastExamSheet] = await Promise.all([
      viewer.query(
        api.functions.academic.reportCards.getStudentsForReportCardBatch,
        { classId: ids.examClassId, sessionId: ids.pastSessionId, termId: ids.pastTermId },
      ),
      viewer.query(
        api.functions.academic.assessmentRecords.getExamEntrySheet,
        {
          sessionId: ids.pastSessionId,
          termId: ids.pastTermId,
          classId: ids.examClassId,
          subjectId: ids.subjectId,
        },
      ),
    ]);
    expect(pastRosterExam.map((r) => r.studentId)).not.toContain(ids.staleHistSelectionId);
    expect(pastExamSheet.roster.map((r) => r.studentId)).not.toContain(ids.staleHistSelectionId);

    // S16: Unauthenticated publish probe against an existing issued report fails auth before reading issuedNarrativeReports
    await expect(
      t.mutation(api.functions.academic.narrativeReports.publish, {
        classId: ids.classBId,
        sessionId: ids.pastSessionId,
        termId: ids.pastTermId,
        studentId: ids.archivedIssuedId,
        reviewedKey: "probe",
      }),
    ).rejects.toThrow(/Unauthenticated|Unauthorized|sign in/i);

    // S15: Historical narrative batch keeps issued archived snapshot and excludes archived unissued student from skipped
    const histBatchA = await viewer.query(api.functions.academic.narrativeReports.getIssuedClassBatch, {
      classId: ids.classAId,
      sessionId: ids.pastSessionId,
      termId: ids.pastTermId,
    });
    expect(histBatchA.reports).toHaveLength(1);
    expect(histBatchA.skipped).toBe(0);
  });
});
