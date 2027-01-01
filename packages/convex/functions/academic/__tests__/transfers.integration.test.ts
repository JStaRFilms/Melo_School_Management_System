import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../../schema";
import { api } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

// Verification guideline compliance: supports standard relative globbing

// Monorepo root resolution for convex-test in nested test directories
const convexRoot = new URL("../../../", import.meta.url).pathname;
const rawModules = import.meta.glob([
  "../../../**/*.ts",
  "!../../../**/*.test.ts",
]);
const modules = Object.fromEntries(
  Object.entries(rawModules).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);

const transfersApi = api.functions.academic.transfers;
const initiateStudentTransferRef = transfersApi.initiateStudentTransfer;
const authorizeSourceReleaseRef = transfersApi.authorizeSourceRelease;
const acceptDestinationTransferRef = transfersApi.acceptDestinationTransfer;
const reverseCompletedTransferRef = transfersApi.reverseCompletedTransfer;
const rejectOrCancelTransferRef = transfersApi.rejectOrCancelTransfer;
const getTransferRef = transfersApi.getTransfer;
const listTransfersBySchoolRef = transfersApi.listTransfersBySchool;
const listTransfersByGroupRef = transfersApi.listTransfersByGroup;
const getStudentTransferHistoryRef = transfersApi.getStudentTransferHistory;
const portalApi = api.functions.portal;

interface TestHarness {
  schoolA: Id<"schools">;
  schoolB: Id<"schools">;
  schoolC: Id<"schools">;
  groupA: Id<"schoolGroups">;
  groupB: Id<"schoolGroups">;
  adminAIdentity: { tokenIdentifier: string; subject: string; email: string };
  adminBIdentity: { tokenIdentifier: string; subject: string; email: string };
  unauthorizedIdentity: {
    tokenIdentifier: string;
    subject: string;
    email: string;
  };
  classAId: Id<"classes">;
  classBId: Id<"classes">;
  studentId: Id<"students">;
  studentUserId: Id<"users">;
  adminAUserId: Id<"users">;
  adminBMembershipId: Id<"branchMemberships">;
}

async function setupTestHarness(
  t: ReturnType<typeof convexTest>,
): Promise<TestHarness> {
  const now = Date.now();
  return await t.run(async (ctx) => {
    // 1. Create Schools
    const schoolA = await ctx.db.insert("schools", {
      name: "Olive Crest Lekki",
      slug: "olive-lekki",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    const schoolB = await ctx.db.insert("schools", {
      name: "Olive Crest Ikoyi",
      slug: "olive-ikoyi",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    const schoolC = await ctx.db.insert("schools", {
      name: "Cedarwood Academy Ikeja",
      slug: "cedarwood-ikeja",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    // 2. Create School Groups
    const proprietorPersonA = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|proprietor-paula",
      email: "paula@olivecrest.test",
      name: "Paula Adebayo",
      status: "active",
      primarySchoolId: schoolA,
      createdAt: now,
      updatedAt: now,
    });

    const groupA = await ctx.db.insert("schoolGroups", {
      name: "Olive Crest Schools Group",
      slug: "olive-crest-group",
      proprietorPersonId: proprietorPersonA,
      status: "active",
      studentTransfersEnabled: true,
      settingsVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    const proprietorPersonB = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|proprietor-charles",
      email: "charles@cedarwood.test",
      name: "Charles Obi",
      status: "active",
      primarySchoolId: schoolC,
      createdAt: now,
      updatedAt: now,
    });

    const groupB = await ctx.db.insert("schoolGroups", {
      name: "Cedarwood Group",
      slug: "cedarwood-group",
      proprietorPersonId: proprietorPersonB,
      status: "active",
      studentTransfersEnabled: true,
      settingsVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    // 3. Link Schools to Groups
    // School A and School B belong to Group A
    await ctx.db.insert("schoolGroupBranches", {
      groupId: groupA,
      schoolId: schoolA,
      isHeadquarters: true,
      linkedAt: now,
    });

    await ctx.db.insert("schoolGroupBranches", {
      groupId: groupA,
      schoolId: schoolB,
      isHeadquarters: false,
      linkedAt: now,
    });

    // School C belongs to Group B
    await ctx.db.insert("schoolGroupBranches", {
      groupId: groupB,
      schoolId: schoolC,
      isHeadquarters: true,
      linkedAt: now,
    });

    // 4. Create Admin Users and Person Memberships
    // Admin A for School A
    const adminAPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|admin-lekki",
      email: "principal.lekki@olivecrest.test",
      name: "Mrs. Folashade Coker",
      status: "active",
      primarySchoolId: schoolA,
      createdAt: now,
      updatedAt: now,
    });

    const adminAUser = await ctx.db.insert("users", {
      schoolId: schoolA,
      authId: "auth-admin-lekki",
      authTokenIdentifier: "https://auth.melo.test|admin-lekki",
      personId: adminAPerson,
      name: "Mrs. Folashade Coker",
      email: "principal.lekki@olivecrest.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("branchMemberships", {
      personId: adminAPerson,
      schoolId: schoolA,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: adminAUser,
      joinedAt: now,
      updatedAt: now,
    });

    // Admin B for School B
    const adminBPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|admin-ikoyi",
      email: "principal.ikoyi@olivecrest.test",
      name: "Mr. Babatunde Sanusi",
      status: "active",
      primarySchoolId: schoolB,
      createdAt: now,
      updatedAt: now,
    });

    const adminBUser = await ctx.db.insert("users", {
      schoolId: schoolB,
      authId: "auth-admin-ikoyi",
      authTokenIdentifier: "https://auth.melo.test|admin-ikoyi",
      personId: adminBPerson,
      name: "Mr. Babatunde Sanusi",
      email: "principal.ikoyi@olivecrest.test",
      role: "admin",
      isSchoolAdmin: true,
      createdAt: now,
      updatedAt: now,
    });

    const adminBMembershipId = await ctx.db.insert("branchMemberships", {
      personId: adminBPerson,
      schoolId: schoolB,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: adminBUser,
      joinedAt: now,
      updatedAt: now,
    });

    // Unauthorized outsider
    const unauthorizedPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|outsider-dan",
      email: "dan@outsider.test",
      name: "Dan Stranger",
      status: "active",
      primarySchoolId: schoolC,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("users", {
      schoolId: schoolC,
      authId: "auth-dan-outsider",
      authTokenIdentifier: "https://auth.melo.test|outsider-dan",
      personId: unauthorizedPerson,
      name: "Dan Stranger",
      email: "dan@outsider.test",
      role: "student",
      createdAt: now,
      updatedAt: now,
    });

    // 5. Create Classes
    const classAId = await ctx.db.insert("classes", {
      schoolId: schoolA,
      name: "Basic 5 Emerald",
      level: "Basic 5",
      createdAt: now,
      updatedAt: now,
    });

    const classBId = await ctx.db.insert("classes", {
      schoolId: schoolB,
      name: "JSS 1 Sapphire",
      level: "JSS1",
      createdAt: now,
      updatedAt: now,
    });
    // 6. Create Student in School A
    const studentPerson = await ctx.db.insert("persons", {
      authTokenIdentifier: "https://auth.melo.test|student-seun",
      email: "seun.adeyemi@family.test",
      name: "Oluwaseun Adeyemi",
      status: "active",
      primarySchoolId: schoolA,
      createdAt: now,
      updatedAt: now,
    });

    const studentUserId = await ctx.db.insert("users", {
      schoolId: schoolA,
      authId: "auth-student-seun",
      authTokenIdentifier: "https://auth.melo.test|student-seun",
      personId: studentPerson,
      name: "Oluwaseun Adeyemi",
      email: "seun.adeyemi@family.test",
      role: "student",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("branchMemberships", {
      personId: studentPerson,
      schoolId: schoolA,
      status: "active",
      isDefaultBranch: true,
      legacyUserId: studentUserId,
      joinedAt: now,
      updatedAt: now,
    });

    const studentId = await ctx.db.insert("students", {
      schoolId: schoolA,
      classId: classAId,
      userId: studentUserId,
      admissionNumber: "OBC-LEK-BAS5-2026-0001",
      gender: "male",
      dateOfBirth: new Date("2014-05-12").getTime(),
      guardianName: "Engr. Dapo Adeyemi",
      guardianPhone: "+2348012345678",
      enrollmentStatus: "active",
      createdAt: now,
      updatedAt: now,
    });

    // Destination numbering must be explicitly configured; production allocation never invents codes/session.
    await ctx.db.insert("academicSessions", {
      schoolId: schoolB,
      name: "2026/27",
      startDate: Date.UTC(2026, 8, 1),
      endDate: Date.UTC(2027, 7, 31),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("admissionNumberPolicies", {
      schoolId: schoolB,
      pattern: "{SCHOOL}-{CAMPUS}-{LEVEL}-{YEAR}-{SEQ:4}",
      schoolCode: "OBC",
      campusCode: "IKY",
      currentSequence: 1,
      resetFrequency: "continuous",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return {
      schoolA,
      schoolB,
      schoolC,
      groupA,
      groupB,
      adminAIdentity: {
        tokenIdentifier: "https://auth.melo.test|admin-lekki",
        subject: "auth-admin-lekki",
        email: "principal.lekki@olivecrest.test",
      },
      adminBIdentity: {
        tokenIdentifier: "https://auth.melo.test|admin-ikoyi",
        subject: "auth-admin-ikoyi",
        email: "principal.ikoyi@olivecrest.test",
      },
      unauthorizedIdentity: {
        tokenIdentifier: "https://auth.melo.test|outsider-dan",
        subject: "auth-dan-outsider",
        email: "dan@outsider.test",
      },
      classAId,
      classBId,
      studentId,
      studentUserId,
      adminAUserId: adminAUser,
      adminBMembershipId,
    };
  });
}

async function reviewedNumbering(
  t: ReturnType<typeof convexTest>,
  identity: TestHarness["adminAIdentity"],
  schoolId: Id<"schools">,
  classId: Id<"classes">,
) {
  const proposal = await t.withIdentity(identity).query(
    transfersApi.previewTransferNumber,
    { schoolId, classId },
  );
  if (!proposal.available) throw new Error(proposal.message);
  return {
    destinationSessionId: proposal.activeSessionId,
    expectedPolicyVersion: proposal.policyVersion,
    expectedFormatVersion: proposal.formatVersion,
    expectedCounterKey: proposal.counterKey,
    expectedCounterVersion: proposal.counterVersion,
    expectedResetPeriod: proposal.resetPeriod,
    expectedAdmissionNumber: proposal.allocatedNumber,
    expectedSequenceNumber: proposal.sequenceNumber,
  };
}

describe("Task B-09 / M8: Within-Group Transfer Foundation & Verification (F4/MX-15)", () => {
  it("1. Positive: Two-phase commit (Initiate -> Release -> Accept) cleanly transfers student to destination branch, assigns class & admission number, preserving historical source tenancy", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const now = Date.now();

    // Attach historical records at source school (School A) to test immutability
    const historicalInvoiceId = await t.run(async (ctx) => {
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId: harness.schoolA,
        name: "2025/2026",
        startDate: now - 100000,
        endDate: now + 100000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      const termId = await ctx.db.insert("academicTerms", {
        schoolId: harness.schoolA,
        sessionId,
        name: "Term 3",
        startDate: now - 50000,
        endDate: now + 50000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId: harness.schoolA,
        name: "Basic 5 Fee Plan",
        currency: "NGN",
        lineItems: [
          {
            id: "tuition",
            label: "Tuition",
            amount: 120000,
            category: "tuition",
            order: 0,
          },
        ],
        installmentPolicy: {
          enabled: false,
          installmentCount: 1,
          intervalDays: 30,
          firstDueDays: 14,
        },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: harness.adminAUserId,
        updatedBy: harness.adminAUserId,
      });

      return await ctx.db.insert("studentInvoices", {
        schoolId: harness.schoolA,
        classId: harness.classAId,
        studentId: harness.studentId,
        sessionId,
        termId,
        feePlanId,
        feePlanNameSnapshot: "Basic 5 Fee Plan",
        invoiceNumber: "INV-LEK-2026-0042",
        currency: "NGN",
        lineItems: [],
        installmentSchedule: [],
        subtotal: 120000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 120000,
        amountPaid: 60000,
        balanceDue: 60000,
        status: "partially_paid",
        dueDate: now + 86400000,
        issuedAt: now,
        issuedBy: harness.adminAUserId,
        createdAt: now,
        updatedAt: now,
      });
    });

    const adminA = t.withIdentity(harness.adminAIdentity);
    const adminB = t.withIdentity(harness.adminBIdentity);

    const sourceHistory = await t.run(async (ctx) => {
      const invoice = await ctx.db.get(historicalInvoiceId);
      if (!invoice) throw new Error("Missing invoice fixture");
      const subjectId = await ctx.db.insert("subjects", {
        schoolId: harness.schoolA,
        name: "Mathematics",
        code: "MATH",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("gradingBands", { schoolId: harness.schoolA, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, createdAt: now, updatedAt: now, updatedBy: harness.adminAUserId });
      const context = {
        schoolId: harness.schoolA,
        studentId: harness.studentId,
        classId: harness.classAId,
        sessionId: invoice.sessionId,
        termId: invoice.termId,
        createdAt: now,
        updatedAt: now,
        updatedBy: harness.adminAUserId,
      };
      const attendanceId = await ctx.db.insert(
        "reportCardAttendanceStudentValues",
        { ...context, timesPresent: 72 },
      );
      const scoreId = await ctx.db.insert("historicalTermTotals", {
        ...context,
        subjectId,
        total: 87,
        source: "manual_backfill",
      });
      return {
        subjectId,
        attendanceId,
        scoreId,
        attendance: await ctx.db.get(attendanceId),
        score: await ctx.db.get(scoreId),
        invoice,
      };
    });

    // --- Phase 1 Step 1: Initiate Transfer ---
    const initiateResult = await adminA.mutation(initiateStudentTransferRef, {
      sourceSchoolId: harness.schoolA,
      destinationSchoolId: harness.schoolB,
      studentId: harness.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "signed_hardcopy_and_sms_otp",
      academicHistorySummary:
        "Completed Basic 5 with Grade A in Mathematics and English",
      attendanceSummaryPct: 97.5,
      medicalNotes: "Asthma - carries emergency inhaler",
    });

    expect(initiateResult.status).toBe("initiated");
    expect(initiateResult.studentName).toBe("Oluwaseun Adeyemi");
    const transferId: Id<"studentTransfers"> = initiateResult.transferId;

    // Verify initiated transfer state in DB
    const transferAfterInit = await t.run(async (ctx) => {
      return (await ctx.db.get(transferId)) as Doc<"studentTransfers"> | null;
    });
    expect(transferAfterInit?.status).toBe("initiated");
    expect(transferAfterInit?.groupId).toEqual(harness.groupA);
    expect(transferAfterInit?.guardianConsentRecorded).toBe(true);
    expect(transferAfterInit?.portableRecordPackage?.studentName).toBe(
      "Oluwaseun Adeyemi",
    );
    expect(transferAfterInit?.portableRecordPackage?.attendanceSummaryPct).toBe(
      97.5,
    );
    expect(
      transferAfterInit?.portableRecordPackage?.medicalNotes,
    ).toBeUndefined();

    // Verify audit event written for initiation
    const initiateAudit = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditEvents")
        .withIndex("by_module_and_action", (q) =>
          q
            .eq("module", "enrollment")
            .eq("action", "student_transfer.initiate"),
        )
        .first();
    });
    expect(initiateAudit).not.toBeNull();
    expect(initiateAudit?.outcome).toBe("success");

    // --- Phase 1 Step 2: Source Branch Release ---
    const releaseResult = await adminA.mutation(authorizeSourceReleaseRef, {
      transferId,
      sourceReleaseNote:
        "Principal sign-off approved. Academic dossier cleared for inter-branch relocation.",
    });

    expect(releaseResult.status).toBe("source_released");

    const transferAfterRelease = await t.run(async (ctx) => {
      return (await ctx.db.get(transferId)) as Doc<"studentTransfers"> | null;
    });
    expect(transferAfterRelease?.status).toBe("source_released");
    expect(transferAfterRelease?.sourceReleaseNote).toContain(
      "Principal sign-off approved",
    );
    expect(transferAfterRelease?.sourceReleasedAt).toBeTypeOf("number");

    // Verify audit event written for source release
    const releaseAudit = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditEvents")
        .withIndex("by_module_and_action", (q) =>
          q
            .eq("module", "enrollment")
            .eq("action", "student_transfer.source_release"),
        )
        .first();
    });
    expect(releaseAudit).not.toBeNull();
    expect(releaseAudit?.outcome).toBe("success");

    // --- Phase 2: Destination Branch Acceptance ---
    const numbering = await reviewedNumbering(t, harness.adminBIdentity, harness.schoolB, harness.classBId);
    const acceptResult = await adminB.mutation(acceptDestinationTransferRef, {
      transferId,
      destinationClassId: harness.classBId,
      ...numbering,
    });

    expect(acceptResult.status).toBe("completed");
    expect(acceptResult.destinationAdmissionNumber).toBeDefined();

    // Verify transfer record is completed
    const transferFinal = await t.run(async (ctx) => {
      return (await ctx.db.get(transferId)) as Doc<"studentTransfers"> | null;
    });
    expect(transferFinal?.status).toBe("completed");
    expect(transferFinal?.destinationClassId).toEqual(harness.classBId);
    expect(transferFinal?.destinationAcceptedAt).toBeTypeOf("number");

    // The source row remains source-scoped for historical records; acceptance creates a new destination context.
    const sourceStudent = await t.run(async (ctx) =>
      ctx.db.get(harness.studentId),
    );
    const destinationStudent = await t.run(async (ctx) =>
      ctx.db.get(acceptResult.destinationStudentId),
    );
    expect(sourceStudent?.schoolId).toEqual(harness.schoolA);
    expect(sourceStudent?.classId).toEqual(harness.classAId);
    expect(sourceStudent?.enrollmentStatus).toBe("transferred_out");
    expect(destinationStudent?.schoolId).toEqual(harness.schoolB);
    expect(destinationStudent?.classId).toEqual(harness.classBId);
    expect(destinationStudent?.admissionNumber).toBe(
      acceptResult.destinationAdmissionNumber,
    );
    expect(destinationStudent?.enrollmentStatus).toBe("active");
    const [sourceStudentUser, destinationStudentUser] = await t.run(async (ctx) => [
      await ctx.db.get(harness.studentUserId),
      destinationStudent ? await ctx.db.get(destinationStudent.userId) : null,
    ]);
    expect(sourceStudentUser?.isArchived).toBe(true);
    expect(destinationStudentUser?.authId).toBe(sourceStudentUser?.authId);

    // The actual source directory selection must open history without restoring participation.
    if (!sourceStudentUser?.personId) throw new Error("Missing source person fixture");
    const sourcePersonId = sourceStudentUser.personId;
    const sourceMembership = await t.run(ctx => ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", sourcePersonId).eq("schoolId", harness.schoolA)).unique());
    const enrollment = api.functions.academic.studentEnrollment;
    const paginationOpts = { numItems: 25, cursor: null };
    const directory = await adminA.query(enrollment.listStudentEnrollmentDirectory, { status: "transferred_out", paginationOpts });
    expect(directory.page).toHaveLength(1);
    const selectedId = directory.page[0].studentId;
    expect(selectedId).toBe(harness.studentId);
    const profile = await adminA.query(enrollment.getStudentProfile, { studentId: selectedId });
    expect(profile).toMatchObject({ userId: harness.studentUserId, displayName: "Oluwaseun Adeyemi", enrollmentStatus: "transferred_out", classId: harness.classAId, guardianName: "Engr. Dapo Adeyemi" });
    expect(profile.userId).not.toBe(destinationStudent?.userId);
    const history = await adminA.query(enrollment.getStudentEnrollmentHistory, { studentId: selectedId, paginationOpts });
    expect(history.page).toContainEqual(expect.objectContaining({ schoolId: harness.schoolA, type: "transfer_out", transferId }));
    const periods = await adminA.query(enrollment.getStudentEnrollmentPeriods, { studentId: selectedId, paginationOpts });
    expect(periods.page).toHaveLength(1);
    expect(periods.page[0].endDay).toBeDefined();
    expect(periods.page[0].closedByEventId).toBe(history.page[0]._id);
    expect(await adminA.query(getStudentTransferHistoryRef, { studentId: selectedId })).toContainEqual(expect.objectContaining({ _id: transferId, status: "completed" }));

    await expect(adminA.mutation(enrollment.transitionStudentEnrollment, { studentId: selectedId, action: "re_enrol", expectedRevision: profile.enrollmentRevision, operationKey: "no-transfer-bypass", reason: "Attempted local return", placement: { confirmed: true, classId: harness.classAId, sessionId: sourceHistory.invoice.sessionId, subjectIds: [] } })).rejects.toThrow("account is unavailable");
    await expect(adminA.mutation(enrollment.updateStudent, { studentId: selectedId, name: "Do not mutate archived identity" })).rejects.toThrow("Student account not found");
    await expect(adminA.mutation(enrollment.updateStudent, { studentId: selectedId, classId: harness.classAId })).rejects.toThrow("Student account not found");
    await expect(adminA.mutation(enrollment.setStudentSubjectSelections, { studentId: selectedId, classId: harness.classAId, sessionId: sourceHistory.invoice.sessionId, subjectIds: [] })).rejects.toThrow("inactive");
    const scoring = await adminA.mutation(api.functions.academic.assessmentRecords.upsertAssessmentRecordsBulk, {
      classId: harness.classAId, sessionId: sourceHistory.invoice.sessionId, termId: sourceHistory.invoice.termId,
      subjectId: sourceHistory.subjectId, records: [{ studentId: selectedId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 40 }],
    });
    expect(scoring).toMatchObject({ created: 0, updated: 0 });
    expect(scoring.errors[0]?.message).toContain("Student does not belong to the selected class");
    for (const reader of [adminB, t.withIdentity(harness.unauthorizedIdentity), t]) {
      await expect(reader.query(enrollment.getStudentProfile, { studentId: selectedId })).rejects.toThrow();
      await expect(reader.query(enrollment.getStudentEnrollmentHistory, { studentId: selectedId, paginationOpts })).rejects.toThrow();
      await expect(reader.query(enrollment.getStudentEnrollmentPeriods, { studentId: selectedId, paginationOpts })).rejects.toThrow();
    }
    await expect(adminA.query(enrollment.getStudentProfile, { studentId: acceptResult.destinationStudentId })).rejects.toThrow("Student not found");
    expect(await t.run(ctx => ctx.db.get(harness.studentId))).toEqual(sourceStudent);
    expect(await t.run(ctx => ctx.db.get(harness.studentUserId))).toEqual(sourceStudentUser);
    expect(await t.run(ctx => ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", sourcePersonId).eq("schoolId", harness.schoolA)).unique())).toEqual(sourceMembership);

    // Immutability Check (MX-15 §4): Source branch historical records retain sourceSchoolId
    const historicalInvoice = await t.run(async (ctx) => {
      return await ctx.db.get(historicalInvoiceId);
    });
    expect(historicalInvoice?.schoolId).toEqual(harness.schoolA);
    expect(historicalInvoice?.studentId).toEqual(harness.studentId);
    expect(historicalInvoice?.balanceDue).toBe(60000);
    expect(historicalInvoice).toEqual(sourceHistory.invoice);
    expect(
      await t.run((ctx) => ctx.db.get(sourceHistory.attendanceId)),
    ).toEqual(sourceHistory.attendance);
    expect(await t.run((ctx) => ctx.db.get(sourceHistory.scoreId))).toEqual(
      sourceHistory.score,
    );

    const destinationHistory = await adminB.query(
      getStudentTransferHistoryRef,
      {
        studentId: acceptResult.destinationStudentId,
      },
    );
    expect(destinationHistory).toHaveLength(1);
    expect(destinationHistory[0]._id).toBe(transferId);

    // Verify audit event recorded at Destination Branch
    const destinationAudit = await t.run(async (ctx) => {
      return await ctx.db
        .query("auditEvents")
        .withIndex("by_module_and_action", (q) =>
          q
            .eq("module", "enrollment")
            .eq("action", "student_transfer.destination_accept"),
        )
        .first();
    });
    expect(destinationAudit).not.toBeNull();
    expect(destinationAudit?.outcome).toBe("success");
    expect(destinationAudit?.safeSummary).toContain(
      "Accepted transfer for student Oluwaseun Adeyemi",
    );
  });

  it("rejects a suspended source and blocks departure while a governed transfer is open", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const args = { sourceSchoolId: h.schoolA, destinationSchoolId: h.schoolB, studentId: h.studentId, guardianConsentRecorded: true, guardianConsentMethod: "Reviewed consent" };
    const initiated = await source.mutation(initiateStudentTransferRef, args);
    await expect(source.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, { studentId: h.studentId, action: "suspend", expectedRevision: 0, operationKey: "blocked-departure", reason: "Leave" })).rejects.toThrow("open governed transfer");
    await source.mutation(rejectOrCancelTransferRef, { transferId: initiated.transferId, action: "cancelled", reason: "Cancelled proposal for review" });
    await source.mutation(api.functions.academic.studentEnrollment.transitionStudentEnrollment, { studentId: h.studentId, action: "suspend", expectedRevision: 0, operationKey: "suspended-source", reason: "Leave" });
    await expect(source.mutation(initiateStudentTransferRef, args)).rejects.toThrow("inactive");
  });

  it("2. Negative: Attempting transfer between schools in different groups is strictly rejected (Cross-Group Gate)", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);

    const adminA = t.withIdentity(harness.adminAIdentity);

    // Attempt transfer between School A (Group A) and School C (Group B)
    await expect(
      adminA.mutation(initiateStudentTransferRef, {
        sourceSchoolId: harness.schoolA,
        destinationSchoolId: harness.schoolC,
        studentId: harness.studentId,
        guardianConsentRecorded: true,
        guardianConsentMethod: "written_parental_consent",
      }),
    ).rejects.toThrow(
      "Cross-group transfers are not permitted. Transferee schools must belong to the same verified school group.",
    );
  });

  it("3. Negative: Attempting to accept before source release is rejected (Two-Phase Commit Gate)", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);

    const adminA = t.withIdentity(harness.adminAIdentity);
    const adminB = t.withIdentity(harness.adminBIdentity);

    // 1. Initiate transfer (status is "initiated")
    const { transferId } = await adminA.mutation(initiateStudentTransferRef, {
      sourceSchoolId: harness.schoolA,
      destinationSchoolId: harness.schoolB,
      studentId: harness.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "in_person_declaration",
    });

    // 2. Destination Admin attempts to accept BEFORE source branch release
    await expect(
      adminB.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: harness.classBId,
      }),
    ).rejects.toThrow(
      "Cannot accept transfer: transfer is in status 'initiated', expected 'source_released'",
    );
  });

  it("4. Privacy verification: Sensitive safeguarding notes, disciplinary incidents, and parent debt balances are strictly omitted from portable transfer record", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const now = Date.now();

    // Attach sensitive safeguarding notes and outstanding family debt to student at source school
    await t.run(async (ctx) => {
      // 1. Inject private sensitive safeguarding and disciplinary records into student record
      await ctx.db.patch(harness.studentId, {
        customAttributes: {
          safeguardingNotes:
            "CONFIDENTIAL_DSL_REPORT: Statutory social services child welfare referral",
          childProtectionFlag: true,
          disciplinaryRecords: "Suspended 3 days for altercation with student",
          familyFinancialDispute:
            "Parent defaulted on term 2 tuition balance of ₦180,000",
        },
      });

      // 2. Add an outstanding overdue invoice in source branch
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId: harness.schoolA,
        name: "2025/2026",
        startDate: now - 10000,
        endDate: now + 10000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      const termId = await ctx.db.insert("academicTerms", {
        schoolId: harness.schoolA,
        sessionId,
        name: "Term 2",
        startDate: now - 5000,
        endDate: now + 5000,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      const feePlanId = await ctx.db.insert("feePlans", {
        schoolId: harness.schoolA,
        name: "Tuition Fee Plan",
        currency: "NGN",
        lineItems: [
          {
            id: "tuition",
            label: "Tuition",
            amount: 180000,
            category: "tuition",
            order: 0,
          },
        ],
        installmentPolicy: {
          enabled: false,
          installmentCount: 1,
          intervalDays: 30,
          firstDueDays: 14,
        },
        isActive: true,
        createdAt: now,
        updatedAt: now,
        createdBy: harness.adminAUserId,
        updatedBy: harness.adminAUserId,
      });

      await ctx.db.insert("studentInvoices", {
        schoolId: harness.schoolA,
        classId: harness.classAId,
        studentId: harness.studentId,
        sessionId,
        termId,
        feePlanId,
        feePlanNameSnapshot: "Tuition Fee Plan",
        invoiceNumber: "DEBT-INV-001",
        currency: "NGN",
        lineItems: [],
        installmentSchedule: [],
        subtotal: 180000,
        waiverAmount: 0,
        discountAmount: 0,
        totalAmount: 180000,
        amountPaid: 0,
        balanceDue: 180000,
        status: "overdue",
        dueDate: now - 10000,
        issuedAt: now - 20000,
        issuedBy: harness.adminAUserId,
        notes: "Severely overdue family fee arrears",
        createdAt: now,
        updatedAt: now,
      });
    });

    const adminA = t.withIdentity(harness.adminAIdentity);

    // Initiate student transfer
    const { transferId } = await adminA.mutation(initiateStudentTransferRef, {
      sourceSchoolId: harness.schoolA,
      destinationSchoolId: harness.schoolB,
      studentId: harness.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "biometric_portal_verification",
      academicHistorySummary: "Completed Basic 5 coursework; honors in Science",
      attendanceSummaryPct: 98.0,
      medicalNotes: "Allergic to amoxicillin",
    });

    // Inspect compiled portableRecordPackage
    const transferRecord = await t.run(async (ctx) => {
      return (await ctx.db.get(
        transferId as Id<"studentTransfers">,
      )) as Doc<"studentTransfers"> | null;
    });

    expect(transferRecord).not.toBeNull();
    const pkg = transferRecord?.portableRecordPackage;
    expect(pkg).toBeDefined();

    // 1. Assert absolute absence of prohibited fields
    expect(pkg).not.toHaveProperty("safeguardingNotes");
    expect(pkg).not.toHaveProperty("childProtectionFlag");
    expect(pkg).not.toHaveProperty("disciplinaryRecords");
    expect(pkg).not.toHaveProperty("familyFinancialDispute");
    expect(pkg).not.toHaveProperty("balanceDue");
    expect(pkg).not.toHaveProperty("overdueBalance");
    expect(pkg).not.toHaveProperty("invoices");
    expect(pkg).not.toHaveProperty("debtHistory");

    // 2. Assert serialized payload does not leak confidential tokens or debt amounts
    const serializedPackage = JSON.stringify(pkg);
    expect(serializedPackage).not.toContain("CONFIDENTIAL");
    expect(serializedPackage).not.toContain("social services");
    expect(serializedPackage).not.toContain("Suspended");
    expect(serializedPackage).not.toContain("180,000");
    expect(serializedPackage).not.toContain("180000");
    expect(serializedPackage).not.toContain("overdue");
    expect(serializedPackage).not.toContain("fee arrears");

    // 3. Assert permitted, necessary portable data is present and intact
    expect(pkg?.studentName).toBe("Oluwaseun Adeyemi");
    expect(pkg?.gender).toBe("male");
    expect(pkg?.dateOfBirth).toBe("2014-05-12");
    expect(pkg?.academicHistorySummary).toBe(
      "Completed Basic 5 coursework; honors in Science",
    );
    expect(pkg?.attendanceSummaryPct).toBe(98.0);
    expect(pkg?.medicalNotes).toBeUndefined();
  });

  it("5. Transfer detail, list, group, and history queries deny unauthenticated and cross-tenant callers", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const adminA = t.withIdentity(harness.adminAIdentity);
    const outsider = t.withIdentity(harness.unauthorizedIdentity);
    const { transferId } = await adminA.mutation(initiateStudentTransferRef, {
      sourceSchoolId: harness.schoolA,
      destinationSchoolId: harness.schoolB,
      studentId: harness.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "signed_form",
    });

    await expect(t.query(getTransferRef, { transferId })).rejects.toThrow(/UNAUTHENTICATED|Sign in required|Forbidden/);
    await expect(t.query(listTransfersBySchoolRef, {
      schoolId: harness.schoolA,
      direction: "source",
      paginationOpts: { numItems: 50, cursor: null },
    })).rejects.toThrow(/UNAUTHENTICATED|Sign in required|Forbidden/);
    await expect(t.query(listTransfersByGroupRef, { groupId: harness.groupA })).rejects.toThrow(/UNAUTHENTICATED|Sign in required|Forbidden/);
    await expect(t.query(getStudentTransferHistoryRef, { studentId: harness.studentId })).rejects.toThrow(/UNAUTHENTICATED|Sign in required|Forbidden/);
    await expect(outsider.query(getTransferRef, { transferId })).rejects.toThrow(/Not authorized|Forbidden/);
    await expect(outsider.query(listTransfersBySchoolRef, {
      schoolId: harness.schoolA,
      direction: "source",
      paginationOpts: { numItems: 50, cursor: null },
    })).rejects.toThrow(/Not authorized|Forbidden/);

    const sourceView = await adminA.query(getTransferRef, { transferId });
    expect(
      sourceView && "destinationAdmissionNumber" in sourceView
        ? sourceView.destinationAdmissionNumber
        : undefined,
    ).toBeUndefined();
  });

  it("5a. treats legacy schools without an explicit status as active", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const adminA = t.withIdentity(harness.adminAIdentity);
    await t.run(async (ctx) => {
      await ctx.db.patch(harness.schoolA, { status: undefined });
      await ctx.db.patch(harness.schoolB, { status: undefined });
    });

    const workspace = await adminA.query(transfersApi.getTransferWorkspace, {
      schoolId: harness.schoolA,
    });
    expect(workspace.allowed).toBe(true);
    if (!workspace.allowed) throw new Error("Expected allowed workspace");
    expect(workspace.destinations.map((school) => school._id)).toContain(
      harness.schoolB,
    );
    await expect(
      adminA.mutation(initiateStudentTransferRef, {
        sourceSchoolId: harness.schoolA,
        destinationSchoolId: harness.schoolB,
        studentId: harness.studentId,
        guardianConsentRecorded: true,
        guardianConsentMethod: "signed_form",
      }),
    ).resolves.toMatchObject({ status: "initiated" });
  });

  it("5b. paginates established branch history and filters status in the index", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const adminA = t.withIdentity(harness.adminAIdentity);
    await t.run(async (ctx) => {
      for (let index = 0; index < 501; index += 1) {
        await ctx.db.insert("studentTransfers", {
          groupId: harness.groupA,
          sourceSchoolId: harness.schoolA,
          destinationSchoolId: harness.schoolB,
          studentId: harness.studentId,
          sourceStudentUserId: harness.studentUserId,
          studentName: `Student ${index}`,
          guardianConsentRecorded: true,
          guardianConsentMethod: "signed_form",
          status: index === 500 ? "completed" : "initiated",
          createdAt: index,
          updatedAt: index,
        });
      }
    });

    const first = await adminA.query(listTransfersBySchoolRef, {
      schoolId: harness.schoolA,
      direction: "source",
      paginationOpts: { numItems: 500, cursor: null },
    });
    expect(first.page).toHaveLength(500);
    expect(first.page[0]?.status).toBe("completed");
    expect(first.isDone).toBe(false);
    const second = await adminA.query(listTransfersBySchoolRef, {
      schoolId: harness.schoolA,
      direction: "source",
      paginationOpts: { numItems: 500, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);

    const completed = await adminA.query(listTransfersBySchoolRef, {
      schoolId: harness.schoolA,
      direction: "source",
      status: "completed",
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(completed.page).toHaveLength(1);
    expect(completed.page[0]?.status).toBe("completed");
  });

  it("6. Manual destination admission number supports explicit reviewed counter advance and exact replay", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);
    const adminA = t.withIdentity(harness.adminAIdentity);
    const adminB = t.withIdentity(harness.adminBIdentity);
    await t.run(async (ctx) => {
      await ctx.db.patch(harness.adminBMembershipId, {
        permissionsManagedAt: Date.now(),
      });
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: harness.adminBMembershipId,
        capability: "enrollment.intakes.manage",
        grantedAt: Date.now(),
        reason: "Managed destination transfer authority",
      });
    });
    const { transferId } = await adminA.mutation(initiateStudentTransferRef, {
      sourceSchoolId: harness.schoolA,
      destinationSchoolId: harness.schoolB,
      studentId: harness.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "signed_form",
    });
    await adminA.mutation(authorizeSourceReleaseRef, { transferId });

    await expect(
      adminB.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: harness.classBId,
        admissionNumberOverride: "IKY-2026-0001",
        admissionNumberOverrideConfirmed: true,
        admissionNumberOverrideReason: "Registrar correction",
      }),
    ).rejects.toThrow("enrollment.admissions.override_number");

    const levelCounterId = await t.run(async (ctx) => {
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: harness.adminBMembershipId,
        capability: "enrollment.admissions.override_number",
        grantedAt: Date.now(),
        reason: "Transfer admissions registrar",
      });
      return await ctx.db.insert("admissionNumberSequences", {
        schoolId: harness.schoolB,
        key: "jss1",
        name: "JSS 1 admissions",
        level: "jss1",
        currentSequence: 7,
        resetFrequency: "continuous",
        resetPeriod: "continuous",
        status: "active",
        configVersion: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    await expect(
      adminB.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: harness.classBId,
        admissionNumberOverride: "IKY-2026-0001",
        admissionNumberOverrideConfirmed: true,
      }),
    ).rejects.toThrow("requires a reason");

    const numbering = await reviewedNumbering(t, harness.adminBIdentity, harness.schoolB, harness.classBId);
    expect(numbering.expectedCounterKey).toBe("jss1");
    const acceptance = {
      transferId,
      destinationClassId: harness.classBId,
      admissionNumberOverride: "IKY-2026-0001",
      admissionNumberOverrideConfirmed: true,
      admissionNumberOverrideReason: "Registrar correction",
      admissionNumberCounterDecision: "advance" as const,
      advanceCounterTo: 10,
      ...numbering,
    };
    const accepted = await adminB.mutation(acceptDestinationTransferRef, acceptance);
    expect(await adminB.mutation(acceptDestinationTransferRef, acceptance)).toEqual(accepted);
    expect(accepted.destinationAdmissionNumber).toBe("IKY-2026-0001");
    const manualClaims = await t.run((ctx) =>
      ctx.db.query("admissionNumberClaims").collect(),
    );
    expect(manualClaims).toHaveLength(1);
    const counters = await t.run(async (ctx) => ({
      reviewedLevel: await ctx.db.get(levelCounterId),
      defaultPolicy: await ctx.db.query("admissionNumberPolicies").first(),
    }));
    expect(counters.reviewedLevel?.currentSequence).toBe(10);
    expect(counters.defaultPolicy?.currentSequence).toBe(1);
    const audit = await t.run(async (ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_module_and_action", (q) =>
          q
            .eq("module", "enrollment")
            .eq("action", "student_transfer.destination_accept"),
        )
        .first(),
    );
    expect(audit?.safeSummary).toContain(
      "confirmed manual override: Registrar correction",
    );
  });

  it("7. Additional Gates: Guardian consent requirement and transfer cancellation/rejection lifecycle", async () => {
    const t = convexTest(schema, modules);
    const harness = await setupTestHarness(t);

    const adminA = t.withIdentity(harness.adminAIdentity);
    const adminB = t.withIdentity(harness.adminBIdentity);

    // Gate A: Missing guardian consent is rejected
    await expect(
      adminA.mutation(initiateStudentTransferRef, {
        sourceSchoolId: harness.schoolA,
        destinationSchoolId: harness.schoolB,
        studentId: harness.studentId,
        guardianConsentRecorded: false,
        guardianConsentMethod: "none",
      }),
    ).rejects.toThrow(
      "Guardian consent must be explicitly recorded prior to initiating transfer",
    );

    // Gate B: Valid initiation followed by source branch cancellation
    const { transferId: transfer1 } = await adminA.mutation(
      initiateStudentTransferRef,
      {
        sourceSchoolId: harness.schoolA,
        destinationSchoolId: harness.schoolB,
        studentId: harness.studentId,
        guardianConsentRecorded: true,
        guardianConsentMethod: "in_person_verbal",
      },
    );

    await t.run((ctx) => ctx.db.patch(harness.groupA, { studentTransfersEnabled: false }));
    await expect(adminA.query(transfersApi.getTransferPilotAccess, { schoolId: harness.schoolA }))
      .resolves.toMatchObject({ allowed: true, rollbackOnly: true });
    await expect(adminA.query(transfersApi.getTransferWorkspace, { schoolId: harness.schoolA }))
      .resolves.toMatchObject({ allowed: true, rollbackOnly: true, destinations: [] });
    const cancelResult = await adminA.mutation(rejectOrCancelTransferRef, {
      transferId: transfer1,
      reason: "Family relocated to a different state; transfer aborted.",
    });
    expect(cancelResult.status).toBe("cancelled");

    const cancelledTransfer = await t.run(async (ctx) => {
      return (await ctx.db.get(
        transfer1 as Id<"studentTransfers">,
      )) as Doc<"studentTransfers"> | null;
    });
    expect(cancelledTransfer?.status).toBe("cancelled");
    expect(cancelledTransfer?.cancellationReason).toContain("Family relocated");
    await t.run((ctx) => ctx.db.patch(harness.groupA, { studentTransfersEnabled: true }));

    // Student remains active at source school
    const studentAfterCancel = await t.run(async (ctx) => {
      return await ctx.db.get(harness.studentId);
    });
    expect(studentAfterCancel?.schoolId).toEqual(harness.schoolA);
    expect(studentAfterCancel?.enrollmentStatus).toBe("active");

    // Cannot accept a cancelled transfer
    await expect(
      adminB.mutation(acceptDestinationTransferRef, {
        transferId: transfer1,
        destinationClassId: harness.classBId,
      }),
    ).rejects.toThrow(
      "Cannot accept transfer: transfer is in status 'cancelled', expected 'source_released'",
    );

    // Gate C: Valid initiation & source release followed by destination branch rejection
    const { transferId: transfer2 } = await adminA.mutation(
      initiateStudentTransferRef,
      {
        sourceSchoolId: harness.schoolA,
        destinationSchoolId: harness.schoolB,
        studentId: harness.studentId,
        guardianConsentRecorded: true,
        guardianConsentMethod: "portal_submission",
      },
    );

    await adminA.mutation(authorizeSourceReleaseRef, {
      transferId: transfer2,
      sourceReleaseNote: "Released for relocation.",
    });

    const rejectResult = await adminB.mutation(rejectOrCancelTransferRef, {
      transferId: transfer2,
      reason: "Class capacity reached in target cohort for 2026/2027.",
    });
    expect(rejectResult.status).toBe("rejected");

    const rejectedTransfer = await t.run(async (ctx) => {
      return (await ctx.db.get(
        transfer2 as Id<"studentTransfers">,
      )) as Doc<"studentTransfers"> | null;
    });
    expect(rejectedTransfer?.status).toBe("rejected");
    expect(rejectedTransfer?.cancellationReason).toContain(
      "Class capacity reached",
    );

    // Student remains active at source school
    const studentAfterReject = await t.run(async (ctx) => {
      return await ctx.db.get(harness.studentId);
    });
    expect(studentAfterReject?.schoolId).toEqual(harness.schoolA);
    expect(studentAfterReject?.enrollmentStatus).toBe("active");
  });
});

describe("U6 routed workflow contracts", () => {
  it("keeps the transfer pilot default-off and normalizes invalid history IDs", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    await t.run((ctx) => ctx.db.patch(h.groupA, { studentTransfersEnabled: undefined }));
    expect(await source.query(transfersApi.getTransferWorkspace, { schoolId: h.schoolA })).toEqual({ allowed: false });
    await expect(source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    })).rejects.toThrow("not enabled");
    expect(await source.query(getStudentTransferHistoryRef, { studentId: "not-a-convex-id" })).toEqual([]);
  });

  it("does not let finalized transfer history exhaust active-transfer checks", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    await t.run(async (ctx) => {
      for (let index = 0; index < 501; index += 1) {
        await ctx.db.insert("studentTransfers", {
          groupId: h.groupA,
          sourceSchoolId: h.schoolA,
          destinationSchoolId: h.schoolB,
          studentId: h.studentId,
          sourceStudentUserId: h.studentUserId,
          studentName: "Historical student",
          guardianConsentRecorded: true,
          guardianConsentMethod: "Written",
          status: "cancelled",
          cancellationReason: "Historical attempt",
          createdAt: index,
          updatedAt: index,
        });
      }
    });
    await expect(t.withIdentity(h.adminAIdentity).mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    })).resolves.toMatchObject({ status: "initiated" });
  });

  it("scopes dual-authorized operators to the selected transfer party", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const tokenIdentifier = "https://transfer.test|regional";
    await t.run(ctx => seedReviewedTenantOperatorWithCapabilities(ctx, [h.schoolA, h.schoolB, h.schoolC], tokenIdentifier, ["enrollment.intakes.manage"]));
    const operator = t.withIdentity({ subject: "regional", tokenIdentifier });
    const { transferId } = await operator.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA, destinationSchoolId: h.schoolB, studentId: h.studentId,
      guardianConsentRecorded: true, guardianConsentMethod: "Signed form",
    });
    await expect(operator.query(getTransferRef, { schoolId: h.schoolC, transferId })).resolves.toBeNull();
    await expect(operator.query(getStudentTransferHistoryRef, { schoolId: h.schoolB, studentId: h.studentId })).resolves.toEqual([]);
    await expect(t.withIdentity(h.adminAIdentity).query(getTransferRef, { schoolId: h.schoolB, transferId })).rejects.toThrow();
    await expect(operator.mutation(authorizeSourceReleaseRef, { schoolId: h.schoolB, transferId })).rejects.toThrow("Transfer record not found");
    await expect(operator.mutation(rejectOrCancelTransferRef, { schoolId: h.schoolB, transferId, action: "cancelled", reason: "Wrong side" })).rejects.toThrow("not available in this branch");
    await expect(operator.mutation(acceptDestinationTransferRef, { schoolId: h.schoolA, transferId, destinationClassId: h.classBId })).rejects.toThrow("Transfer record not found");
    await operator.mutation(authorizeSourceReleaseRef, { schoolId: h.schoolA, transferId, sourceReleaseNote: "Private source evidence" });
    const destinationView = await operator.query(getTransferRef, { schoolId: h.schoolB, transferId });
    expect(destinationView).toMatchObject({ status: "source_released", sourceReleaseRecorded: true });
    expect(destinationView).not.toHaveProperty("sourceReleaseNote");
    await expect(operator.query(getTransferRef, { transferId })).resolves.toMatchObject({ sourceReleaseNote: "Private source evidence" });
  });

  it("replays transfer idempotently, rejects altered or stale intent, and keeps numbering claims", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    const proposal = {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Signed form reference 123",
      requestKey: "stable-intent",
      proposalClassName: "JSS 1",
      proposalSessionName: "2026/27",
    };
    const first = await source.mutation(initiateStudentTransferRef, proposal);
    expect(await source.mutation(initiateStudentTransferRef, proposal)).toEqual(
      first,
    );
    await expect(
      source.mutation(initiateStudentTransferRef, {
        ...proposal,
        proposalClassName: "Changed",
      }),
    ).rejects.toThrow("different proposal");
    await expect(
      source.mutation(initiateStudentTransferRef, {
        ...proposal,
        requestKey: "new-intent",
      }),
    ).rejects.toThrow("active transfer");
    await expect(
      destination.mutation(authorizeSourceReleaseRef, {
        transferId: first.transferId,
      }),
    ).rejects.toThrow();
    const release = {
      transferId: first.transferId,
      sourceReleaseNote: "Reviewed consent",
    };
    expect(await source.mutation(authorizeSourceReleaseRef, release)).toEqual(
      await source.mutation(authorizeSourceReleaseRef, release),
    );
    await expect(
      source.mutation(acceptDestinationTransferRef, {
        transferId: first.transferId,
        destinationClassId: h.classBId,
      }),
    ).rejects.toThrow();
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        transferId: first.transferId,
        destinationClassId: h.classAId,
      }),
    ).rejects.toThrow("Destination class");
    const args = {
      transferId: first.transferId,
      destinationClassId: h.classBId,
      ...(await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId)),
    };
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        ...args,
        expectedPolicyVersion: 9,
      }),
    ).rejects.toThrow();
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        ...args,
        expectedFormatVersion: "stale-format",
      }),
    ).rejects.toThrow("changed");
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        ...args,
        expectedCounterVersion: 9,
      }),
    ).rejects.toThrow("changed");
    const [accepted, replay] = await Promise.all([
      destination.mutation(acceptDestinationTransferRef, args),
      destination.mutation(acceptDestinationTransferRef, args),
    ]);
    expect(replay).toEqual(accepted);
    expect(await source.mutation(initiateStudentTransferRef, proposal)).toEqual(
      first,
    );
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        ...args,
        admissionNumberOverride: "NEW",
      }),
    ).rejects.toThrow("Cannot accept");
    const rows = await t.run(async (ctx) => ({
      students: await ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", h.schoolB))
        .collect(),
      claims: await ctx.db.query("admissionNumberClaims").collect(),
      policy: await ctx.db.query("admissionNumberPolicies").first(),
      destinationMemberships: await ctx.db
        .query("branchMemberships")
        .withIndex("by_school_and_status", (q) =>
          q.eq("schoolId", h.schoolB).eq("status", "active"),
        )
        .collect(),
      audits: await ctx.db
        .query("auditEvents")
        .withIndex("by_module_and_action", (q) =>
          q
            .eq("module", "enrollment")
            .eq("action", "student_transfer.destination_accept"),
        )
        .collect(),
    }));
    expect(rows.students).toHaveLength(1);
    expect(rows.claims).toHaveLength(1);
    expect(rows.policy?.currentSequence).toBe(2);
    expect(rows.audits).toHaveLength(1);
    expect(rows.destinationMemberships).toHaveLength(2);
    expect(rows.students[0].guardianPhone).toBeUndefined();
    const sourceView = await source.query(getTransferRef, {
      transferId: first.transferId,
    });
    expect(sourceView).not.toHaveProperty("acceptanceIntent");
    expect(sourceView).not.toHaveProperty("destinationSessionId");
  });

  it("selectors expose only same-group names and own rosters; sessions, group and source state are rechecked", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    await t.run(async (ctx) => {
      for (let index = 0; index < 501; index += 1) {
        await ctx.db.insert("classes", {
          schoolId: h.schoolA,
          name: `Archived ${index}`,
          level: "Legacy",
          isArchived: true,
          createdAt: index,
          updatedAt: index,
        });
        await ctx.db.insert("students", {
          schoolId: h.schoolA,
          classId: h.classAId,
          userId: h.studentUserId,
          admissionNumber: `HIST-${index}`,
          enrollmentStatus: "transferred_out",
          createdAt: index,
          updatedAt: index,
        });
        await ctx.db.insert("academicSessions", {
          schoolId: h.schoolA,
          name: `Archived session ${index}`,
          startDate: index * 2,
          endDate: index * 2 + 1,
          isActive: false,
          isArchived: true,
          createdAt: index,
          updatedAt: index,
        });
      }
    });
    const workspace = await source.query(transfersApi.getTransferWorkspace, {
      schoolId: h.schoolA,
    });
    expect(
      workspace.allowed && workspace.destinations.map((d) => d._id),
    ).toEqual([h.schoolB]);
    await expect(
      source.query(transfersApi.listTransferCandidates, {
        schoolId: h.schoolA,
        classId: h.classBId,
      }),
    ).rejects.toThrow();
    expect(
      await source.query(transfersApi.getTransferWorkspace, {
        schoolId: h.schoolB,
      }),
    ).toEqual({ allowed: false });
    expect(
      await source.query(transfersApi.listTransferCandidates, {
        schoolId: h.schoolA,
        classId: h.classAId,
      }),
    ).toEqual([
      expect.objectContaining({
        _id: h.studentId,
        name: "Oluwaseun Adeyemi",
      }),
    ]);
    await t.run(async (ctx) => {
      const membership = await ctx.db.get(h.adminBMembershipId);
      if (!membership?.legacyUserId) throw new Error("Missing foreign user");
      await ctx.db.patch(h.studentId, { userId: membership.legacyUserId });
    });
    expect(
      await source.query(transfersApi.listTransferCandidates, {
        schoolId: h.schoolA,
        classId: h.classAId,
      }),
    ).toEqual([]);
    await expect(
      source.mutation(initiateStudentTransferRef, {
        sourceSchoolId: h.schoolA,
        destinationSchoolId: h.schoolB,
        studentId: h.studentId,
        guardianConsentRecorded: true,
        guardianConsentMethod: "Written consent",
      }),
    ).rejects.toThrow("reconciliation");
    await t.run(async (ctx) => {
      await ctx.db.patch(h.studentId, { userId: h.studentUserId });
      await ctx.db.patch(h.studentUserId, { isArchived: true });
    });
    expect(
      await source.query(transfersApi.listTransferCandidates, {
        schoolId: h.schoolA,
        classId: h.classAId,
      }),
    ).toEqual([]);
    await t.run((ctx) =>
      ctx.db.patch(h.studentUserId, { isArchived: false }),
    );
    const { transferId } = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    });
    await t.run((ctx) => ctx.db.patch(h.groupA, { status: "archived" }));
    await expect(
      source.mutation(authorizeSourceReleaseRef, { transferId }),
    ).rejects.toThrow("active school group");
    await t.run((ctx) => ctx.db.patch(h.groupA, { status: "active" }));
    await source.mutation(authorizeSourceReleaseRef, { transferId });
    const session = await t.run(async (ctx) =>
      ctx.db.insert("academicSessions", {
        schoolId: h.schoolA,
        name: "Foreign",
        isActive: true,
        startDate: 1,
        endDate: 2,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: h.classBId,
        destinationSessionId: session,
      }),
    ).rejects.toThrow("active academic session");
    const numbering = await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId);
    const foreignUserId = await t.run(async (ctx) => {
      const membership = await ctx.db.get(h.adminBMembershipId);
      if (!membership?.legacyUserId) throw new Error("Missing destination operator");
      await ctx.db.patch(h.studentId, { userId: membership.legacyUserId });
      return membership.legacyUserId;
    });
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: h.classBId,
        ...numbering,
      }),
    ).rejects.toThrow("account changed after review");
    await t.run(async (ctx) => {
      if (!foreignUserId) throw new Error("Missing foreign user");
      await ctx.db.patch(h.studentId, { userId: h.studentUserId, enrollmentStatus: "withdrawn" });
    });
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: h.classBId,
        ...numbering,
      }),
    ).rejects.toThrow("Source student record");
    const reason = {
      transferId,
      reason: "Family withdrew enrollment",
      action: "cancelled" as const,
    };
    const cancelled = await source.mutation(rejectOrCancelTransferRef, reason);
    expect(await source.mutation(rejectOrCancelTransferRef, reason)).toEqual(
      cancelled,
    );
    expect(
      (await t.run((ctx) => ctx.db.get(h.studentId)))?.enrollmentStatus,
    ).toBe("withdrawn");
    await expect(
      destination.mutation(rejectOrCancelTransferRef, {
        ...reason,
        action: "rejected",
      }),
    ).rejects.toThrow("finalized");
  });

  it("redacts legacy health data, filters unrelated group records and gives destination a released/rejected timeline", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    const { transferId } = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    });
    await t.run(async (ctx) => {
      const row = await ctx.db.get(transferId);
      if (!row?.portableRecordPackage) throw new Error("Missing fixture");
      await ctx.db.patch(transferId, {
        portableRecordPackage: {
          ...row.portableRecordPackage,
          medicalNotes: "legacy private health",
        },
      });
      await ctx.db.insert("studentTransfers", {
        ...Object.fromEntries(
          Object.entries(row).filter(([key]) => !key.startsWith("_")),
        ),
        groupId: h.groupA,
        sourceSchoolId: h.schoolB,
        destinationSchoolId: h.schoolC,
        studentId: h.studentId,
        sourceStudentUserId: h.studentUserId,
        studentName: "Unrelated student",
        guardianConsentRecorded: true,
        guardianConsentMethod: "Written",
        status: "initiated",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const view = await destination.query(getTransferRef, { transferId });
    expect(JSON.stringify(view)).not.toContain("legacy private health");
    expect(view?.portableRecordPackage?.attendanceSummaryPct).toBeUndefined();
    expect(
      await source.query(listTransfersByGroupRef, { groupId: h.groupA }),
    ).toHaveLength(1);
    await source.mutation(authorizeSourceReleaseRef, {
      transferId,
      sourceReleaseNote: "Source private note",
    });
    const rejection = {
      transferId,
      reason: "No places available",
      action: "rejected" as const,
    };
    expect(
      await destination.mutation(rejectOrCancelTransferRef, rejection),
    ).toEqual(await destination.mutation(rejectOrCancelTransferRef, rejection));
    const rejected = await destination.query(getTransferRef, { transferId });
    expect(rejected?.sourceReleaseRecorded).toBe(true);
    expect(rejected).not.toHaveProperty("sourceReleaseNote");
  });
});

describe("U6 continuous history and current branch authority", () => {
  it("follows two enrollment contexts while keeping each branch's private release data scoped", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    await t.run(async (ctx) => {
      await ctx.db.insert("academicSessions", {
        schoolId: h.schoolA,
        name: "2026/27",
        startDate: Date.UTC(2026, 8, 1),
        endDate: Date.UTC(2027, 7, 31),
        isActive: true,
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("admissionNumberPolicies", {
        schoolId: h.schoolA,
        pattern: "{SCHOOL}-{SEQ:4}",
        schoolCode: "SRC",
        campusCode: "A",
        currentSequence: 1,
        resetFrequency: "continuous",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const first = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    });
    await source.mutation(authorizeSourceReleaseRef, {
      transferId: first.transferId,
      sourceReleaseNote: "First branch note",
    });
    const arrived = await destination.mutation(acceptDestinationTransferRef, {
      transferId: first.transferId,
      destinationClassId: h.classBId,
      ...(await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId)),
    });
    const second = await destination.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolB,
      destinationSchoolId: h.schoolA,
      studentId: arrived.destinationStudentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "New written consent",
    });
    await destination.mutation(authorizeSourceReleaseRef, {
      transferId: second.transferId,
      sourceReleaseNote: "Second branch private note",
    });
    const returned = await source.mutation(acceptDestinationTransferRef, {
      transferId: second.transferId,
      destinationClassId: h.classAId,
      ...(await reviewedNumbering(t, h.adminAIdentity, h.schoolA, h.classAId)),
    });
    const history = await source.query(getStudentTransferHistoryRef, {
      studentId: returned.destinationStudentId,
    });
    expect(history).toHaveLength(2);
    expect(JSON.stringify(history)).not.toContain("Second branch private note");
    expect(
      await source.query(getStudentTransferHistoryRef, {
        studentId: h.studentId,
      }),
    ).toHaveLength(2);
    await expect(
      destination.query(getStudentTransferHistoryRef, {
        studentId: h.studentId,
      }),
    ).rejects.toThrow();
    expect((await t.run((ctx) => ctx.db.get(h.studentId)))?.schoolId).toBe(
      h.schoolA,
    );
  });
  it("capability-only transfer authority is branch-scoped and revocation also denies replay", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const destination = t.withIdentity(h.adminBIdentity);
    const source = t.withIdentity(h.adminAIdentity);
    const userId = await t.run(async (ctx) => {
      const membership = await ctx.db.get(h.adminBMembershipId);
      if (!membership?.legacyUserId) throw new Error("Missing fixture");
      await ctx.db.patch(membership.legacyUserId, {
        role: "teacher",
        isSchoolAdmin: false,
      });
      return membership.legacyUserId;
    });
    expect(
      await destination.query(transfersApi.getTransferWorkspace, {
        schoolId: h.schoolB,
      }),
    ).toEqual({ allowed: false });
    const grantId = await t.run((ctx) =>
      ctx.db.insert("membershipDirectGrants", {
        membershipId: h.adminBMembershipId,
        capability: "enrollment.intakes.manage",
        reason: "Transfer registrar",
        grantedAt: 1,
      }),
    );
    const workspace = await destination.query(
      transfersApi.getTransferWorkspace,
      { schoolId: h.schoolB },
    );
    expect(workspace.allowed).toBe(true);
    expect(workspace.allowed && workspace.canOverrideNumber).toBe(false);
    const { transferId } = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Written consent",
    });
    await source.mutation(authorizeSourceReleaseRef, { transferId });
    const acceptance = {
      transferId,
      destinationClassId: h.classBId,
      ...(await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId)),
    };
    await destination.mutation(acceptDestinationTransferRef, acceptance);
    await t.run(async (ctx) => {
      await ctx.db.delete(grantId);
      expect((await ctx.db.get(userId))?.role).toBe("teacher");
    });
    await expect(
      destination.mutation(acceptDestinationTransferRef, acceptance),
    ).rejects.toThrow("Forbidden");
  });
});

describe("U6 Portal canonical identity continuity", () => {
  async function completeTransfer(
    t: ReturnType<typeof convexTest>,
    h: TestHarness,
  ) {
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    const initiated = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Reviewed written guardian consent",
    });
    await source.mutation(authorizeSourceReleaseRef, {
      transferId: initiated.transferId,
    });
    const acceptanceArgs = {
      transferId: initiated.transferId,
      destinationClassId: h.classBId,
      ...(await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId)),
    };
    const accepted = await destination.mutation(
      acceptDestinationTransferRef,
      acceptanceArgs,
    );
    return { accepted, acceptanceArgs, destination };
  }

  it("restores a reused destination membership when a completed transfer is reversed", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const existing = await t.run(async (ctx) => {
      const sourceUser = await ctx.db.get(h.studentUserId);
      if (!sourceUser?.personId || !sourceUser.authTokenIdentifier)
        throw new Error("Missing canonical source fixture");
      const userId = await ctx.db.insert("users", {
        schoolId: h.schoolB,
        authId: sourceUser.authId,
        authTokenIdentifier: sourceUser.authTokenIdentifier,
        personId: sourceUser.personId,
        name: sourceUser.name,
        email: sourceUser.email,
        role: "student",
        createdAt: 1,
        updatedAt: 1,
      });
      const membershipId = await ctx.db.insert("branchMemberships", {
        personId: sourceUser.personId,
        schoolId: h.schoolB,
        status: "active",
        isDefaultBranch: false,
        legacyUserId: userId,
        joinedAt: 1,
        updatedAt: 1,
      });
      const adminMembership = await ctx.db.get(h.adminBMembershipId);
      const adminUser = adminMembership?.legacyUserId
        ? await ctx.db.get(adminMembership.legacyUserId)
        : null;
      if (!adminMembership || !adminUser)
        throw new Error("Missing destination administrator fixture");
      const sourceAdminUserId = await ctx.db.insert("users", {
        schoolId: h.schoolA,
        authId: adminUser.authId,
        authTokenIdentifier: adminUser.authTokenIdentifier,
        personId: adminMembership.personId,
        name: adminUser.name,
        email: adminUser.email,
        role: "admin",
        createdAt: 1,
        updatedAt: 1,
      });
      const sourceAdminMembershipId = await ctx.db.insert("branchMemberships", {
        personId: adminMembership.personId,
        schoolId: h.schoolA,
        status: "active",
        isDefaultBranch: false,
        legacyUserId: sourceAdminUserId,
        joinedAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: sourceAdminMembershipId,
        capability: "enrollment.intakes.manage",
        grantedAt: 1,
      });
      await ctx.db.insert("schoolEnrollmentCounts", { schoolId: h.schoolA, currentStudentCount: 1, updatedAt: 1 });
      await ctx.db.insert("schoolEnrollmentCounts", { schoolId: h.schoolB, currentStudentCount: 0, updatedAt: 1 });
      return { userId, membershipId };
    });
    const { accepted, acceptanceArgs } = await completeTransfer(t, h);
    const destination = t.withIdentity(h.adminBIdentity);
    const readCounts = () => t.run(async ctx => Promise.all([h.schoolA, h.schoolB].map(async schoolId => ({
      count: (await ctx.db.query("schoolEnrollmentCounts").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique())?.currentStudentCount,
      snapshot: (await ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)).collect()).filter(student => !student.isArchived && (student.enrollmentStatus ?? "active") === "active").length,
    }))));
    expect(await readCounts()).toEqual([{ count: 0, snapshot: 0 }, { count: 1, snapshot: 1 }]);
    await destination.mutation(acceptDestinationTransferRef, acceptanceArgs);
    expect(await readCounts()).toEqual([{ count: 0, snapshot: 0 }, { count: 1, snapshot: 1 }]);
    const sourceStudentMembershipId = await t.run(async ctx => {
      const user = await ctx.db.get(h.studentUserId);
      if (!user?.personId) throw new Error("Missing source person");
      const personId = user.personId;
      const membership = await ctx.db.query("branchMemberships").withIndex("by_person_and_school", q => q.eq("personId", personId).eq("schoolId", h.schoolA)).unique();
      if (!membership) throw new Error("Missing source membership");
      await ctx.db.patch(membership._id, { status: "suspended" });
      return membership._id;
    });
    await expect(destination.mutation(reverseCompletedTransferRef, {
      transferId: accepted.transferId, reason: "Correcting a reviewed transfer entered against the wrong branch", confirmation: "REVERSE COMPLETED TRANSFER",
    })).rejects.toThrow("Independent identity or branch access restriction");
    expect(await readCounts()).toEqual([{ count: 0, snapshot: 0 }, { count: 1, snapshot: 1 }]);
    await t.run(ctx => ctx.db.patch(sourceStudentMembershipId, { status: "active" }));
    await destination.mutation(reverseCompletedTransferRef, {
      transferId: accepted.transferId,
      reason: "Correcting a reviewed transfer entered against the wrong branch",
      confirmation: "REVERSE COMPLETED TRANSFER",
    });
    const state = await t.run(async (ctx) => ({
      user: await ctx.db.get(existing.userId),
      membership: await ctx.db.get(existing.membershipId),
      destinationStudent: await ctx.db.get(accepted.destinationStudentId),
      sourceStudent: await ctx.db.get(h.studentId),
    }));
    expect(state.user?.isArchived).not.toBe(true);
    expect(state.membership).toMatchObject({ status: "active", legacyUserId: existing.userId });
    expect(state.destinationStudent).toMatchObject({ isArchived: true, enrollmentStatus: "transferred_out" });
    expect(state.sourceStudent).toMatchObject({ isArchived: false, enrollmentStatus: "active" });
    expect(await readCounts()).toEqual([{ count: 1, snapshot: 1 }, { count: 0, snapshot: 0 }]);
    const periods = await t.run(async ctx => ({
      source: await ctx.db.query("studentEnrollmentPeriods").withIndex("by_student", q => q.eq("studentId", h.studentId)).collect(),
      destination: await ctx.db.query("studentEnrollmentPeriods").withIndex("by_student", q => q.eq("studentId", accepted.destinationStudentId)).collect(),
      events: await ctx.db.query("studentEnrollmentEvents").withIndex("by_student_revision", q => q.eq("studentId", h.studentId)).collect(),
    }));
    expect(periods.source).toHaveLength(2);
    expect(periods.source[0].closedByEventId).toBeDefined();
    expect(periods.source[1].startDay).toBeDefined();
    expect(periods.destination[0].closedByEventId).toBeDefined();
    expect(periods.events.map(event => event.type)).toEqual(["transfer_out", "transfer_reversed"]);
  });

  it("opens the current destination with the same canonical login and keeps source history explicitly selectable", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const historical = await t.run(async (ctx) => {
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId: h.schoolA,
        name: "2025/26 source history",
        startDate: 1,
        endDate: 2,
        isActive: false,
        createdAt: 1,
        updatedAt: 1,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId: h.schoolA,
        sessionId,
        name: "Source historical term",
        startDate: 1,
        endDate: 2,
        isActive: false,
        createdAt: 1,
        updatedAt: 1,
      });
      return { sessionId, termId };
    });
    const { accepted, acceptanceArgs, destination } = await completeTransfer(
      t,
      h,
    );
    const studentLogin = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|student-seun",
      subject: "auth-student-seun",
      email: "different-contact-value@invalid.test",
    });

    expect(await studentLogin.query(portalApi.canAccessPortal, {})).toBe(true);
    expect(
      await studentLogin.query(portalApi.getPortalShellContext, {}),
    ).toMatchObject({
      schoolId: h.schoolB,
      selectedStudentId: accepted.destinationStudentId,
      viewerRole: "student",
    });
    const current = await studentLogin.query(portalApi.getWorkspaceData, { now: Date.now() });
    expect(current.selectedStudentId).toBe(accepted.destinationStudentId);
    expect(current.school.id).toBe(h.schoolB);
    expect(current.viewer.schoolId).toBe(h.schoolB);
    expect(current.history).toHaveLength(0);
    expect(
      (
        await studentLogin.query(
          api.functions.academic.lessonKnowledgePortal.getPortalTopicIndexData,
          {},
        )
      ).classId,
    ).toBe(h.classBId);
    expect(
      current.students.map((student) => [
        student.studentId,
        student.schoolId,
        student.enrollmentState,
      ]),
    ).toEqual([
      [accepted.destinationStudentId, h.schoolB, "active"],
      [h.studentId, h.schoolA, "historical"],
    ]);

    expect(
      await studentLogin.query(portalApi.getPortalShellContext, {
        studentId: h.studentId,
      }),
    ).toMatchObject({ schoolId: h.schoolA, selectedStudentId: h.studentId, viewerRole: "student" });
    const sourceHistory = await studentLogin.query(portalApi.getWorkspaceData, {
      now: Date.now(),
      studentId: h.studentId,
    });
    expect(sourceHistory.school.id).toBe(h.schoolA);
    expect(sourceHistory.selectedStudentId).toBe(h.studentId);
    await expect(
      studentLogin.query(
        api.functions.academic.lessonKnowledgePortal.getPortalTopicIndexData,
        { studentId: h.studentId },
      ),
    ).rejects.toThrow("Active enrollment required");
    expect(sourceHistory.selectedStudent?.enrollmentState).toBe("historical");
    // Historical access alone does not publish the source school's results.
    expect(sourceHistory.history).toHaveLength(0);
    expect(sourceHistory.selectedReportCard).toBeNull();
    expect(sourceHistory.students).toHaveLength(2);
    await t.run(async ctx => {
      const subjectId = await ctx.db.insert("subjects", { schoolId: h.schoolA, name: "Art", code: "ART", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("classSubjects", { schoolId: h.schoolA, classId: h.classAId, subjectId, createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("classSessionReportModes", { schoolId: h.schoolA, classId: h.classAId,
        sessionId: historical.sessionId, mode: "narrative", updatedAt: 1, updatedBy: h.adminAUserId });
      await ctx.db.insert("narrativeReportDrafts", { schoolId: h.schoolA, classId: h.classAId,
        sessionId: historical.sessionId, termId: historical.termId, subjectId, studentId: h.studentId,
        comment: "Private transfer draft", updatedAt: 1, updatedBy: h.adminAUserId });
    });
    const narrativeHistory = await studentLogin.query(portalApi.getWorkspaceData, { studentId: h.studentId });
    expect(narrativeHistory.history).toHaveLength(0);
    expect(narrativeHistory.selectedNarrativeReport).toBeNull();
    expect(JSON.stringify(narrativeHistory)).not.toContain("Private transfer draft");

    const replay = await destination.mutation(
      acceptDestinationTransferRef,
      acceptanceArgs,
    );
    expect(replay).toEqual(accepted);
    const counts = await t.run(async (ctx) => {
      const sourceUser = await ctx.db.get(h.studentUserId);
      if (!sourceUser?.personId)
        throw new Error("Missing canonical source fixture");
      const personId = sourceUser.personId;
      return {
        people: await ctx.db
          .query("persons")
          .withIndex("by_token_identifier", (q) =>
            q.eq("authTokenIdentifier", "https://auth.melo.test|student-seun"),
          )
          .collect(),
        users: await ctx.db
          .query("users")
          .withIndex("by_auth_token_identifier", (q) =>
            q.eq("authTokenIdentifier", "https://auth.melo.test|student-seun"),
          )
          .collect(),
        memberships: await ctx.db
          .query("branchMemberships")
          .withIndex("by_person_and_status", (q) =>
            q.eq("personId", personId),
          )
          .collect(),
        destinationStudents: await ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", h.schoolB))
          .collect(),
      };
    });
    expect(counts.people).toHaveLength(1);
    expect(counts.users).toHaveLength(2);
    expect(new Set(counts.users.map((user) => user.authId))).toEqual(
      new Set(["auth-student-seun"]),
    );
    expect(counts.memberships).toHaveLength(2);
    expect(counts.destinationStudents).toHaveLength(1);
  }, 15_000);

  it("omits unrelated projections and fails selected destination access after membership revocation", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const { accepted } = await completeTransfer(t, h);
    const studentLogin = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|student-seun",
      subject: "auth-student-seun",
    });
    const unrelated = await t.run(async (ctx) => {
      const classId = await ctx.db.insert("classes", {
        schoolId: h.schoolC,
        name: "Unrelated",
        level: "Y6",
        createdAt: 1,
        updatedAt: 1,
      });
      const userId = await ctx.db.insert("users", {
        schoolId: h.schoolC,
        authId: "unrelated-subject",
        authTokenIdentifier: "https://auth.melo.test|student-seun",
        name: "Wrong branch projection",
        email: "seun.adeyemi@family.test",
        role: "student",
        createdAt: 1,
        updatedAt: 1,
      });
      return await ctx.db.insert("students", {
        schoolId: h.schoolC,
        classId,
        userId,
        admissionNumber: "WRONG-1",
        enrollmentStatus: "active",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const before = await studentLogin.query(portalApi.getWorkspaceData, { now: Date.now() });
    expect(before.students.map((student) => student.studentId)).not.toContain(
      unrelated,
    );

    await t.run(async (ctx) => {
      const destinationStudent = await ctx.db.get(
        accepted.destinationStudentId,
      );
      const destinationUser =
        destinationStudent && (await ctx.db.get(destinationStudent.userId));
      if (!destinationUser?.personId)
        throw new Error("Missing canonical destination fixture");
      const personId = destinationUser.personId;
      const membership = await ctx.db
        .query("branchMemberships")
        .withIndex("by_person_and_school", (q) =>
          q.eq("personId", personId).eq("schoolId", h.schoolB),
        )
        .unique();
      if (!membership)
        throw new Error("Missing destination membership fixture");
      await ctx.db.patch(membership._id, { status: "suspended" });
    });
    const after = await studentLogin.query(portalApi.getWorkspaceData, { now: Date.now() });
    expect(after.selectedStudentId).toBe(h.studentId);
    expect(after.students.map((student) => student.studentId)).toEqual([
      h.studentId,
    ]);
    await expect(
      studentLogin.query(portalApi.getWorkspaceData, {
      now: Date.now(),
        studentId: accepted.destinationStudentId,
      }),
    ).rejects.toThrow("Student not found");
  });

  it("denies a suspended canonical person and never falls back to a same-email legacy row", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const login = t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|student-seun",
      subject: "auth-student-seun",
    });
    await t.run(async (ctx) => {
      const user = await ctx.db.get(h.studentUserId);
      if (!user?.personId) throw new Error("Missing person fixture");
      await ctx.db.insert("users", {
        schoolId: h.schoolB,
        authId: "auth-student-seun",
        name: "Same email is not identity",
        email: user.email,
        role: "student",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.patch(user.personId, { status: "suspended" });
    });
    expect(await login.query(portalApi.canAccessPortal, {})).toBe(false);
    await expect(login.query(portalApi.getWorkspaceData, { now: Date.now() })).rejects.toThrow(
      "Canonical account is inactive",
    );
  });

  it("retains only exact trusted-subject compatibility for an unlinked legacy Portal row", async () => {
    const t = convexTest(schema, modules);
    const { studentId } = await t.run(async (ctx) => {
      const schoolId = await ctx.db.insert("schools", {
        name: "Legacy Portal School",
        slug: "legacy-portal-school",
        status: "active",
        createdAt: 1,
        updatedAt: 1,
      });
      const classId = await ctx.db.insert("classes", {
        schoolId,
        name: "Legacy Class",
        level: "Y5",
        createdAt: 1,
        updatedAt: 1,
      });
      const userId = await ctx.db.insert("users", {
        schoolId,
        authId: "exact-legacy-student",
        name: "Legacy Student",
        email: "contact-only@legacy.test",
        role: "student",
        createdAt: 1,
        updatedAt: 1,
      });
      const studentId = await ctx.db.insert("students", {
        schoolId,
        classId,
        userId,
        admissionNumber: "LEGACY-1",
        enrollmentStatus: "active",
        createdAt: 1,
        updatedAt: 1,
      });
      return { studentId };
    });
    const trusted = t.withIdentity({
      tokenIdentifier: "https://legacy-auth.test|not-prelinked",
      subject: "exact-legacy-student",
      issuer: "https://legacy-auth.test",
      email: "not-the-contact@legacy.test",
    });
    expect(await trusted.query(portalApi.canAccessPortal, {})).toBe(true);
    expect((await trusted.query(portalApi.getWorkspaceData, { now: Date.now() })).selectedStudentId).toBe(studentId);
    const wrongSubject = t.withIdentity({
      tokenIdentifier: "https://legacy-auth.test|not-prelinked",
      subject: "wrong-subject",
      issuer: "https://legacy-auth.test",
      email: "contact-only@legacy.test",
    });
    expect(await wrongSubject.query(portalApi.canAccessPortal, {})).toBe(false);
  });

  it("fails acceptance closed when reviewed canonical source linkage is missing and consumes nothing", async () => {
    const t = convexTest(schema, modules);
    const h = await setupTestHarness(t);
    const source = t.withIdentity(h.adminAIdentity);
    const destination = t.withIdentity(h.adminBIdentity);
    const { transferId } = await source.mutation(initiateStudentTransferRef, {
      sourceSchoolId: h.schoolA,
      destinationSchoolId: h.schoolB,
      studentId: h.studentId,
      guardianConsentRecorded: true,
      guardianConsentMethod: "Reviewed written guardian consent",
    });
    await source.mutation(authorizeSourceReleaseRef, { transferId });
    const numbering = await reviewedNumbering(t, h.adminBIdentity, h.schoolB, h.classBId);
    await t.run((ctx) =>
      ctx.db.patch(h.studentUserId, { personId: undefined }),
    );
    await expect(
      destination.mutation(acceptDestinationTransferRef, {
        transferId,
        destinationClassId: h.classBId,
        ...numbering,
      }),
    ).rejects.toThrow("reviewed canonical person");
    const state = await t.run(async (ctx) => ({
      transfer: await ctx.db.get(transferId),
      students: await ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", h.schoolB))
        .collect(),
      claims: await ctx.db.query("admissionNumberClaims").collect(),
      policy: await ctx.db.query("admissionNumberPolicies").first(),
    }));
    expect(state.transfer?.status).toBe("source_released");
    expect(state.students).toHaveLength(0);
    expect(state.claims).toHaveLength(0);
    expect(state.policy?.currentSequence).toBe(1);
  });
});
