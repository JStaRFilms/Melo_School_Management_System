import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../../../_generated/api";
import { reportCardReviewKey } from "@school/shared/exam-recording";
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
  subject: "report-card-regression-admin",
  tokenIdentifier: "https://auth.school.test|report-card-regression-admin",
};

describe("report card registered functions", () => {
  it("uses the session form teacher and omits unsafe report images", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", {
        name: "Report School",
        slug: "historical-report-teacher",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const adminId = await ctx.db.insert("users", {
        schoolId,
        authId: adminIdentity.subject,
        authTokenIdentifier: adminIdentity.tokenIdentifier,
        name: "Admin User",
        email: "admin@reports.test",
        role: "teacher",
        isSchoolAdmin: true,
        createdAt: now,
        updatedAt: now,
      });
      const currentTeacherId = await ctx.db.insert("users", {
        schoolId,
        authId: "current-report-teacher-auth",
        authTokenIdentifier: "https://auth.school.test|current-report-teacher-auth",
        name: "Current Teacher",
        email: "current@reports.test",
        role: "teacher",
        createdAt: now,
        updatedAt: now,
      });
      const historicalTeacherId = await ctx.db.insert("users", {
        schoolId,
        authId: "historical-report-teacher-auth",
        authTokenIdentifier: "https://auth.school.test|historical-report-teacher-auth",
        name: "Historical Teacher",
        email: "historical@reports.test",
        role: "teacher",
        createdAt: now,
        updatedAt: now,
      });
      const studentUserId = await ctx.db.insert("users", {
        schoolId,
        authId: "report-student-auth",
        authTokenIdentifier: "https://auth.school.test|report-student-auth",
        name: "Report Student",
        email: "student@reports.test",
        role: "student",
        createdAt: now,
        updatedAt: now,
      });
      const classId = await ctx.db.insert("classes", {
        schoolId,
        name: "JSS 2",
        gradeName: "JSS 2",
        level: "Secondary",
        formTeacherId: currentTeacherId,
        createdAt: now,
        updatedAt: now,
      });
      const historicalSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2024/2025",
        startDate: 100,
        endDate: Date.now() + 60_000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: historicalSessionId,
        name: "Third Term",
        startDate: 150,
        endDate: Date.now() + 60_000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const otherSessionId = await ctx.db.insert("academicSessions", {
        schoolId,
        name: "2025/2026",
        startDate: 100,
        endDate: Date.now() + 60_000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      const otherTermId = await ctx.db.insert("academicTerms", {
        schoolId,
        sessionId: otherSessionId,
        name: "First Term",
        startDate: 150,
        endDate: Date.now() + 60_000,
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
      await ctx.db.insert("classSubjects", {
        schoolId,
        classId,
        subjectId,
        createdAt: now,
        updatedAt: now,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId,
        userId: studentUserId,
        admissionNumber: "REPORT-001",
        createdAt: now,
        updatedAt: now,
      });
      const foreignSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "other-signature-school", status: "active", createdAt: now, updatedAt: now });
      const foreignTeacherId = await ctx.db.insert("users", { schoolId: foreignSchoolId, authId: "foreign-report-teacher", name: "Other Teacher",
        email: "foreign@reports.test", role: "teacher", createdAt: now, updatedAt: now });
      await ctx.db.insert("studentSubjectSelections", {
        schoolId,
        studentId,
        classId,
        subjectId,
        sessionId: historicalSessionId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("gradingBands", {
        schoolId,
        minScore: 0,
        maxScore: 100,
        gradeLetter: "A",
        remark: "Pass",
        isActive: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });
      await ctx.db.insert("assessmentRecords", {
        schoolId,
        sessionId: historicalSessionId,
        termId,
        classId,
        subjectId,
        studentId,
        ca1: 10,
        ca2: 10,
        ca3: 10,
        examRawScore: 45,
        examScaledScore: 45,
        total: 75,
        gradeLetter: "A",
        remark: "Pass",
        examInputModeSnapshot: "raw_70",
        examRawMaxSnapshot: 70,
        status: "draft",
        enteredBy: adminId,
        updatedBy: adminId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("classSessionFormTeachers", {
        schoolId,
        classId,
        sessionId: historicalSessionId,
        formTeacherId: historicalTeacherId,
        createdAt: now,
        updatedAt: now,
        updatedBy: adminId,
      });
      return { adminId, schoolId, studentId, classId, historicalSessionId, termId, otherSessionId, otherTermId, historicalTeacherId, currentTeacherId, foreignTeacherId, foreignSchoolId };
    });

    await t.mutation(internal.functions.academic.storageEntitlementProvisioning.ensureSchoolFreeTrialStorage,
      { schoolId: ids.schoolId, actorEmail: "operator@reports.test" });
    await t.run(async ctx => {
      const conflictingImageStorageId = await ctx.storage.store(new Blob(["legacy-shared-image"], { type: "image/png" }));
      await ctx.db.patch(ids.schoolId, { logoStorageId: conflictingImageStorageId });
      await ctx.db.patch(ids.studentId, { photoStorageId: conflictingImageStorageId });
    });
    const admin = t.withIdentity(adminIdentity);
    const teacher = t.withIdentity({ subject: "historical-report-teacher-auth", tokenIdentifier: "https://auth.school.test|historical-report-teacher-auth" });
    const signatures = api.functions.academic.teacherSignatures;
    const scope = { schoolId: ids.schoolId };
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;
    const upload = { ...scope, bytes, fileName: "first.png", contentType: "image/png" };
    await expect(admin.action(signatures.save, { ...upload, teacherId: ids.foreignTeacherId })).rejects.toThrow("Staff member not found");
    await expect(admin.action(signatures.save, { ...upload, schoolId: ids.foreignSchoolId, teacherId: ids.foreignTeacherId })).rejects.toThrow();
    await expect(teacher.action(signatures.save, { ...upload, teacherId: ids.currentTeacherId })).rejects.toThrow("staff.profiles.edit");
    await expect(teacher.action(signatures.save, { ...upload, contentType: "image/webp" })).rejects.toThrow("valid PNG");
    await teacher.action(signatures.save, upload);
    const firstUpload = await teacher.query(signatures.get, scope);
    expect(firstUpload?.fileName).toBe("first.png");
    const firstStorage = await t.run(async ctx => (await ctx.db.get(ids.historicalTeacherId))?.signatureStorageId);
    if (!firstStorage) throw new Error("Expected a stored signature");
    await admin.action(signatures.save, { ...upload, teacherId: ids.historicalTeacherId, fileName: "before-certification.png" });
    expect(await t.run(ctx => ctx.db.system.get("_storage", firstStorage))).toBeNull();
    const liveSignature = await teacher.query(signatures.get, scope);
    const setTitle = (reportAuthorityTitle: string) => admin.mutation(api.functions.academic.schoolBranding.updateSchoolProfile, {
      schoolId: ids.schoolId, name: "Report School", reportAuthorityTitle,
    });
    const reportArgs = { studentId: ids.studentId, classId: ids.classId, sessionId: ids.historicalSessionId, termId: ids.termId };
    const getReport = () => admin.query(api.functions.academic.reportCards.getStudentReportCard, reportArgs);
    expect((await getReport()).reportAuthorityTitle).toBe("Head Teacher");
    await setTitle("Principal");
    const reportCard = await getReport();
    expect(reportCard.reportAuthorityTitle).toBe("Principal");
    const legacyReview = { ...reportCard, reportAuthorityTitle: undefined };
    expect(reportCardReviewKey(legacyReview)).toBe(reportCardReviewKey({ ...reportCard, reportAuthorityTitle: "Head Teacher" }));
    expect(reportCardReviewKey(reportCard)).not.toBe(reportCardReviewKey(legacyReview));

    expect(reportCard.classTeacherName).toBe("Historical Teacher");
    expect(liveSignature?.url).toBeTruthy();
    expect(reportCard.classTeacherSignatureUrl).toBe(liveSignature?.url);
    expect(reportCard.schoolLogoUrl).toBeNull();
    expect(reportCard.student.photoUrl).toBeNull();

    const scoreQuery = api.functions.academic.reportCards.getStudentRecordResults;
    const scoreArgs = { ...reportArgs, schoolId: ids.schoolId };
    const scores = await admin.query(scoreQuery, scoreArgs);
    expect(scores).toMatchObject({ classId: ids.classId, results: reportCard.results });
    expect(scores).not.toHaveProperty("student");
    expect(scores).not.toHaveProperty("classTeacherComment");
    await expect(t.query(scoreQuery, scoreArgs)).rejects.toThrow();

    const roster = await admin.query(
      api.functions.academic.reportCards.getStudentsForReportCardBatch,
      {
        classId: ids.classId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
      },
    );
    expect(roster).toHaveLength(1);
    expect(roster[0]?.passportUrl).toBeNull();

    const classReports = await admin.query(
      api.functions.academic.reportCards.getClassReportCards,
      {
        classId: ids.classId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
      },
    );
    expect(classReports).toHaveLength(1);
    expect(classReports[0]?.student.photoUrl).toBeNull();

    await admin.mutation(
      api.functions.academic.reportCards.certifyStudentReportCard,
      {
        studentId: ids.studentId,
        classId: ids.classId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
        confirmation: "REPORT-001",
        reviewedKey: reportCardReviewKey(reportCard),
      },
    );
    await teacher.action(signatures.save, { ...upload, fileName: "after-certification.png" });
    expect((await getReport()).classTeacherSignatureUrl).toBe(liveSignature?.url);
    await teacher.mutation(signatures.remove, scope);
    expect(await teacher.query(signatures.get, scope)).toBeNull();
    expect((await getReport()).classTeacherSignatureUrl).toBe(liveSignature?.url);
    const meter = await t.run(ctx => ctx.db.query("usageMeterAllocations")
      .withIndex("by_school_and_meter", q => q.eq("schoolId", ids.schoolId).eq("meterType", "storage_bytes")).unique());
    expect(meter).toMatchObject({ activeStorageBytes: bytes.byteLength, consumedUnits: bytes.byteLength });
    const audit = await t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school_and_timestamp", q => q.eq("schoolId", ids.schoolId)).take(20));
    expect(audit.filter(event => event.action.startsWith("class_teacher_signature.")).map(event => event.action)).toEqual([
      "class_teacher_signature.upload", "class_teacher_signature.replace", "class_teacher_signature.replace", "class_teacher_signature.remove",
    ]);
    await setTitle("Director");
    expect((await getReport()).reportAuthorityTitle).toBe("Principal");
    await t.run(async (ctx) => {
      const certified = await ctx.db
        .query("issuedReportCards")
        .withIndex("by_student_session_term_class", (q) =>
          q
            .eq("studentId", ids.studentId)
            .eq("sessionId", ids.historicalSessionId)
            .eq("termId", ids.termId)
            .eq("classId", ids.classId),
        )
        .unique();
      expect(certified?.report.reportAuthorityTitle).toBe("Principal");
      expect(certified?.classTeacherSignatureStorageId).toBeDefined();
      expect(certified?.report.classTeacherSignatureUrl).toBeNull();
      expect(certified?.schoolLogoStorageId).toBeUndefined();
      expect(certified?.studentPhotoStorageId).toBeUndefined();
      if (certified) await ctx.db.delete(certified._id);
    });

    await teacher.action(signatures.save, { ...upload, fileName: "new-current.png" });
    const gradingPolicy = reportCard.gradingPolicy;
    if (!gradingPolicy) throw new Error("Expected grading policy");
    const issuedReportId = await t.run(async (ctx) => {
      return await ctx.db.insert("issuedReportCards", {
        schoolId: ids.schoolId,
        studentId: ids.studentId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
        classId: ids.classId,
        issuedAt: 2,
        issuedBy: ids.adminId,
        report: {
          ...legacyReview,
          certifiedAt: 2,
          schoolLogoUrl: "https://legacy.invalid/logo.png",
          classTeacherSignatureUrl: undefined,
          student: {
            ...reportCard.student,
            photoUrl: "https://legacy.invalid/student.png",
          },
          gradingPolicy: {
            ...gradingPolicy,
            source: "snapshot",
          },
        },
      });
    });

    const issuedReport = await admin.query(
      api.functions.academic.reportCards.getStudentReportCard,
      {
        studentId: ids.studentId,
        classId: ids.classId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
      },
    );
    expect(issuedReport.reportAuthorityTitle).toBe("Head Teacher");
    expect(issuedReport.schoolLogoUrl).toBeNull();
    expect(issuedReport.classTeacherSignatureUrl).toBeNull();
    expect(issuedReport.student.photoUrl).toBeNull();
    await t.run(ctx => ctx.db.insert("sessionScoringPolicies", {
      schoolId: ids.schoolId, sessionId: ids.historicalSessionId, version: 1,
      ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 50,
      examContributionMax: 50, updatedAt: 3, updatedBy: ids.adminId,
    }));
    const stale = await admin.query(api.functions.academic.reportCards.getStudentReportCard, {
      studentId: ids.studentId, classId: ids.classId,
      sessionId: ids.historicalSessionId, termId: ids.termId,
    });
    expect(stale.scoringPolicyWarning).toMatch(/Review live changes and re-certify/);
    // The fixture deliberately gives the school and student the same unsafe
    // storage object. Portal identity listing rejects that conflict before
    // reaching the report, so detach it after the image-safety assertions.
    await t.run(async ctx => {
      await ctx.db.patch(ids.schoolId, { logoStorageId: undefined });
      await ctx.db.patch(ids.studentId, { photoStorageId: undefined });
    });
    const portalStudent = t.withIdentity({ subject: "report-student-auth",
      tokenIdentifier: "https://auth.school.test|report-student-auth" });
    const portalArgs = { studentId: ids.studentId, sessionId: ids.historicalSessionId, termId: ids.termId };
    const withheld = await portalStudent.query(api.functions.portal.getWorkspaceData, portalArgs);
    expect(withheld.selectedReportCard).toBeNull();
    expect(withheld.selectedResultState).toBe("withheld");
    // Model a card released while its term was active. Certification alone
    // never makes the issued copy or policy-change notice visible to families.
    await t.run(async ctx => {
      const publicationId = await ctx.db.insert("classResultPublications", {
        schoolId: ids.schoolId, sessionId: ids.historicalSessionId, termId: ids.termId,
        classId: ids.classId, releasedAt: 2, releasedBy: ids.adminId, reviewKey: "fixture-release",
        eligibleCount: 1, certifiedCount: 1, excludedCount: 0,
      });
      await ctx.db.insert("classResultPublicationStudents", {
        schoolId: ids.schoolId, publicationId, studentId: ids.studentId,
        sessionId: ids.historicalSessionId, termId: ids.termId, classId: ids.classId,
        releasedAt: 2, issuedReportCardId: issuedReportId,
      });
    });
    const portal = await portalStudent.query(api.functions.portal.getWorkspaceData, portalArgs);
    expect(portal.selectedReportCard?.scoringPolicyWarning).toMatch(/issued copy has not changed/);
    expect(portal.selectedReportCard?.results).toEqual(issuedReport.results);
    const printWarning = await admin.query(api.functions.academic.reportCards.getIssuedReportScoringWarning, {
      studentId: ids.studentId, classId: ids.classId,
      sessionId: ids.historicalSessionId, termId: ids.termId,
    });
    expect(printWarning).toMatchObject({ stale: true, message: expect.stringMatching(/Review live changes and re-certify/) });
    const lockedJobId = await t.run(ctx => ctx.db.insert("sessionScoringRegradeJobs", {
      schoolId: ids.schoolId, sessionId: ids.historicalSessionId, phase: "scanning",
      policy: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 50, examContributionMax: 50 },
      before: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 40, examContributionMax: 40 },
      expectedVersion: 1, scanned: 1, batchSize: 40, invalidCount: 1, invalidExamples: [],
      updated: 0, startedAt: 3, updatedAt: 3, updatedBy: ids.adminId,
    }));
    const issuedArgs = {
      studentId: ids.studentId, classId: ids.classId,
      sessionId: ids.historicalSessionId, termId: ids.termId,
    };
    const otherArgs = {
      studentId: ids.studentId, classId: ids.classId,
      sessionId: ids.otherSessionId, termId: ids.otherTermId,
    };
    for (const phase of ["scanning", "regrading"] as const) {
      await t.run(ctx => ctx.db.patch(lockedJobId, { phase }));
      await expect(admin.query(api.functions.academic.reportCards.getStudentReportCard, issuedArgs))
        .rejects.toThrow(/Session scoring regrade/);
      await expect(admin.query(api.functions.academic.reportCards.getIssuedReportScoringWarning, issuedArgs))
        .rejects.toThrow(/Session scoring regrade/);
      await expect(admin.query(api.functions.academic.reportCards.getClassReportCards, {
        classId: ids.classId, sessionId: ids.historicalSessionId, termId: ids.termId,
      })).rejects.toThrow(/Session scoring regrade/);
      const lockedPortal = await t.withIdentity({ subject: "report-student-auth",
        tokenIdentifier: "https://auth.school.test|report-student-auth" })
        .query(api.functions.portal.getWorkspaceData, { studentId: ids.studentId,
          sessionId: ids.historicalSessionId, termId: ids.termId });
      // Regrading locks live staff previews, not the pinned, already released
      // family copy. No newly recalculated draft marks enter this payload.
      expect(lockedPortal.selectedResultState).toBe("released");
      expect(lockedPortal.selectedReportCard?.results).toEqual(issuedReport.results);
      expect(lockedPortal.selectedReportCard?.certifiedAt).toBe(issuedReport.certifiedAt);
      expect((await admin.query(api.functions.academic.reportCards.getStudentReportCard, otherArgs)).certifiedAt)
        .toBeUndefined();
    }
    await t.run(ctx => ctx.db.patch(lockedJobId, { phase: "complete" }));
    const afterRegrade = await admin.query(api.functions.academic.reportCards.getStudentReportCard, issuedArgs);
    expect(afterRegrade.results).toEqual(issuedReport.results);
    expect(afterRegrade.certifiedAt).toBe(issuedReport.certifiedAt);
    expect(afterRegrade.scoringPolicyWarning).toMatch(/issued copy has not changed/);
    expect(await admin.query(api.functions.academic.reportCards.getIssuedReportScoringWarning, issuedArgs))
      .toMatchObject({ stale: true, message: expect.stringMatching(/issued copy has not changed/) });
    expect((await t.run(ctx => ctx.db.get(issuedReportId)))?.report.scoringPolicyWarning).toBeUndefined();
    await expect(admin.mutation(api.functions.academic.reportCards.certifyStudentReportCard, {
      studentId: ids.studentId, classId: ids.classId, sessionId: ids.historicalSessionId,
      termId: ids.termId, confirmation: "REPORT-001", reviewedKey: reportCardReviewKey(reportCard),
    })).rejects.toThrow(/Review live changes and re-certify/);

    await t.run(async (ctx) => {
      const assetBoundStorageId = await ctx.storage.store(
        new Blob(["asset-bound-image"], { type: "image/png" }),
      );
      await ctx.db.insert("assetUploadIntents", {
        schoolId: ids.schoolId,
        requestedByUserId: ids.adminId,
        storageId: assetBoundStorageId,
        status: "finalized",
        createdAt: 3,
        updatedAt: 3,
      });
      await ctx.db.patch(issuedReportId, {
        schoolLogoStorageId: assetBoundStorageId,
      });
    });

    const assetBoundIssuedReport = await admin.query(
      api.functions.academic.reportCards.getStudentReportCard,
      {
        studentId: ids.studentId,
        classId: ids.classId,
        sessionId: ids.historicalSessionId,
        termId: ids.termId,
      },
    );
    expect(assetBoundIssuedReport.schoolLogoUrl).toBeNull();
  });
});
