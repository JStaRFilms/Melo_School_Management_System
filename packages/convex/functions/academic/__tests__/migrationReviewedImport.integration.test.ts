import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";
import type { Id } from "../../../_generated/dataModel";
import { FACTORY_DEFAULT_GRADING_BANDS, scoreRowPolicy } from "@school/shared/exam-recording";

declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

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

async function fixture() {
  const t = convexTest(schema, modules);
  const data = await t.run(async (ctx) => {
    const now = 1;
    const schoolId = await ctx.db.insert("schools", {
      name: "Review School",
      slug: "review-school",
      createdAt: now,
      updatedAt: now,
    });
    const otherSchoolId = await ctx.db.insert("schools", {
      name: "Other School",
      slug: "other-school",
      createdAt: now,
      updatedAt: now,
    });
    const actorUserId = await ctx.db.insert("users", {
      schoolId,
      authId: "reviewer",
      authTokenIdentifier: "test|reviewer",
      name: "Review Owner",
      email: "reviewer@example.test",
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const personId = await ctx.db.insert("persons", {
      authTokenIdentifier: "test|reviewer",
      identityReconciliationState: "resolved",
      email: "reviewer@example.test",
      name: "Review Owner",
      status: "active",
      primarySchoolId: schoolId,
      createdAt: now,
      updatedAt: now,
    });
    const membershipId = await ctx.db.insert("branchMemberships", {
      personId,
      schoolId,
      status: "active",
      permissionsManagedAt: now,
      isDefaultBranch: true,
      legacyUserId: actorUserId,
      joinedAt: now,
      updatedAt: now,
    });
    for (const capability of [
      "system.migration.execute",
      "enrollment.admissions.override_number",
      "academic.assessments.enter",
    ]) {
      await ctx.db.insert("membershipDirectGrants", {
        membershipId,
        capability,
        grantedAt: now,
      });
    }
    const classId = await ctx.db.insert("classes", {
      schoolId,
      name: "JSS 1A",
      level: "JSS 1",
      createdAt: now,
      updatedAt: now,
    });
    const otherClassId = await ctx.db.insert("classes", {
      schoolId: otherSchoolId,
      name: "Foreign",
      level: "1",
      createdAt: now,
      updatedAt: now,
    });
    const familyId = await ctx.db.insert("families", {
      schoolId,
      name: "Reviewed Family",
      createdBy: actorUserId,
      updatedBy: actorUserId,
      createdAt: now,
      updatedAt: now,
    });
    const otherFamilyId = await ctx.db.insert("families", {
      schoolId: otherSchoolId,
      name: "Foreign Family",
      createdBy: actorUserId,
      updatedBy: actorUserId,
      createdAt: now,
      updatedAt: now,
    });
    const sessionId = await ctx.db.insert("academicSessions", {
      schoolId,
      name: "2026/2027",
      startDate: Date.UTC(2026, 8, 1),
      endDate: Date.UTC(2027, 6, 1),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const termId = await ctx.db.insert("academicTerms", {
      schoolId,
      sessionId,
      name: "First",
      startDate: Date.UTC(2026, 8, 1),
      endDate: Date.UTC(2026, 11, 1),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const subjectId = await ctx.db.insert("subjects", {
      schoolId,
      name: "Mathematics",
      code: "MATH",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolAssessmentSettings", {
      schoolId,
      examInputMode: "raw40",
      ca1Max: 20,
      ca2Max: 20,
      ca3Max: 20,
      examContributionMax: 40,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      updatedBy: actorUserId,
    });
    for (const band of FACTORY_DEFAULT_GRADING_BANDS) {
      await ctx.db.insert("gradingBands", {
        schoolId,
        gradeLetter: band.gradeLetter,
        minScore: band.minScore,
        maxScore: band.maxScore,
        gradePoints: band.gradePoints,
        remark: band.remark,
        colorHex: band.colorHex,
        isActive: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: actorUserId,
      });
    }
    const policyId = await ctx.db.insert("admissionNumberPolicies", {
      schoolId,
      version: 1,
      resetPeriod: "continuous",
      pattern: "{SCHOOL}/{YEAR}/{SEQ:4}",
      schoolCode: "SCH",
      campusCode: "MAIN",
      currentSequence: 10,
      resetFrequency: "continuous",
      createdAt: now,
      updatedAt: now,
    });
    const studentUserIds: Id<"users">[] = [];
    for (let index = 0; index < 4; index += 1) {
      studentUserIds.push(
        await ctx.db.insert("users", {
          schoolId,
          authId: `existing-student-identity-${index}`,
          name: `Student Identity ${index}`,
          email: `student${index}@example.test`,
          role: "student",
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    return {
      schoolId,
      otherSchoolId,
      actorUserId,
      personId,
      membershipId,
      classId,
      otherClassId,
      familyId,
      otherFamilyId,
      sessionId,
      termId,
      subjectId,
      policyId,
      studentUserIds,
    };
  });
  return {
    t,
    session: t.withIdentity({
      subject: "reviewer",
      tokenIdentifier: "test|reviewer",
    }),
    ...data,
  };
}

async function createWorkspace(
  f: Awaited<ReturnType<typeof fixture>>,
  name = "Reviewed import",
) {
  return await f.session.mutation(
    api.functions.academic.migrationWorkspace.createWorkspace,
    {
      schoolId: f.schoolId,
      name,
      mode: "school_admin",
    },
  );
}

async function stageStudent(
  f: Awaited<ReturnType<typeof fixture>>,
  workspaceId: Id<"importWorkspaces">,
  rowNumber: number,
  admissionNumber?: string,
) {
  await f.session.mutation(
    api.functions.academic.migrationIngest.stageRecordsBatch,
    {
      schoolId: f.schoolId,
      workspaceId,
      records: [
        {
          rowNumber,
          rawPayload: { ignoredSecretCopy: "not persisted" },
          entityType: "student",
          parsedData: {
            firstName: `Student${rowNumber}`,
            lastName: "Reviewed",
            admissionNumber,
            gender: "Female",
            className: "untrusted class label",
          },
        },
      ],
    },
  );
  const records = await f.session.query(
    api.functions.academic.migrationWorkspace.getWorkspaceRecords,
    {
      schoolId: f.schoolId,
      workspaceId,
      limit: 1000,
    },
  );
  return records.find((record) => record.rowNumber === rowNumber)!;
}

async function stageGrade(
  f: Awaited<ReturnType<typeof fixture>>,
  workspaceId: Id<"importWorkspaces">,
  scores: { ca1: number; ca2: number; exam: number },
) {
  await f.session.mutation(
    api.functions.academic.migrationIngest.stageRecordsBatch,
    {
      schoolId: f.schoolId,
      workspaceId,
      records: [{
        rowNumber: 1,
        rawPayload: {},
        entityType: "grade_record",
        parsedData: {
          firstName: "Student",
          lastName: "Reviewed",
          gender: "Female",
          className: "Reviewed class",
          subjectName: "Mathematics",
          ...scores,
        },
      }],
    },
  );
  return (
    await f.session.query(api.functions.academic.migrationWorkspace.getWorkspaceRecords, {
      schoolId: f.schoolId,
      workspaceId,
      limit: 10,
    })
  )[0];
}

async function reviewGrade(
  f: Awaited<ReturnType<typeof fixture>>,
  recordId: Id<"stagedImportRecords">,
  overrides: Partial<{
    selectedStudentId: Id<"students">;
    selectedClassId: Id<"classes">;
    selectedSubjectId: Id<"subjects">;
    selectedSessionId: Id<"academicSessions">;
    selectedTermId: Id<"academicTerms">;
  }> = {},
) {
  return f.session.mutation(api.functions.academic.migrationAutosave.reviewStagedRecord, {
    schoolId: f.schoolId,
    recordId,
    expectedRowRevision: 1,
    resolutionAction: "create_new",
    selectedClassId: f.classId,
    selectedSubjectId: f.subjectId,
    selectedSessionId: f.sessionId,
    selectedTermId: f.termId,
    ...overrides,
  });
}

async function createExistingStudent(f: Awaited<ReturnType<typeof fixture>>) {
  return f.t.run(ctx => ctx.db.insert("students", {
    schoolId: f.schoolId,
    classId: f.classId,
    userId: f.studentUserIds[0],
    admissionNumber: `GRADE-${Math.random()}`,
    gender: "Female",
    enrollmentStatus: "active",
    createdAt: 1,
    updatedAt: 1,
  }));
}

async function approveAll(
  f: Awaited<ReturnType<typeof fixture>>,
  workspaceId: Id<"importWorkspaces">,
  batchSize = 1,
) {
  let done = false;
  while (!done) {
    const result = await f.session.mutation(
      api.functions.academic.migrationMerge.approveImportWorkspace,
      {
        schoolId: f.schoolId,
        workspaceId,
        batchSize,
      },
    );
    done = result.done;
  }
}

async function commitAll(
  f: Awaited<ReturnType<typeof fixture>>,
  workspaceId: Id<"importWorkspaces">,
  batchSize = 1,
) {
  const receipts: string[] = [];
  let done = false;
  while (!done) {
    const result = await f.session.mutation(
      api.functions.academic.migrationMerge.commitImportWorkspace,
      {
        schoolId: f.schoolId,
        workspaceId,
        batchSize,
      },
    );
    if (result.receiptId) receipts.push(result.receiptId);
    done = result.done;
  }
  return receipts;
}

describe("R1 reviewed import remediation", () => {
  it.each(["live legacy", "live structured", "same batch", "previous batch"] as const)("warns for full-name-only duplicates against %s without changing name parts", async (source) => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const parsedData = { name: "Mary Anne De La Cruz", firstName: "", lastName: "", gender: "Female", className: "JSS 1A" };
    let liveStudentId: Id<"students"> | undefined;
    if (source.startsWith("live")) {
      await f.t.run(ctx => ctx.db.patch(f.studentUserIds[0], {
        name: parsedData.name,
        ...(source === "live structured" ? { firstName: "Mary", middleName: "Anne", lastName: "De La Cruz" } : {}),
      }));
      liveStudentId = await createExistingStudent(f);
    }
    const row = (rowNumber: number) => ({ rowNumber, rawPayload: {}, entityType: "student" as const, parsedData });
    if (source === "previous batch") await f.session.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, {
      schoolId: f.schoolId, workspaceId, records: [row(1)],
    });
    await f.session.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, {
      schoolId: f.schoolId, workspaceId, records: source === "same batch" ? [row(1), row(2)] : [row(2)],
    });
    const records = await f.session.query(api.functions.academic.migrationWorkspace.getWorkspaceRecords, { schoolId: f.schoolId, workspaceId, limit: 10 });
    const duplicate = records.find(record => record.rowNumber === 2);
    expect(duplicate).toMatchObject({ validationStatus: "warning", parsedData, validationErrors: [] });
    if (liveStudentId) expect(duplicate?.existingStudentId).toBe(liveStudentId);
    else expect(duplicate?.clashCandidateId).toBe(records.find(record => record.rowNumber === 1)?._id);
  });

  it("keeps full-name siblings and nameless rows out of duplicate warnings and isolates other schools/workspaces", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const otherWorkspaceId = await createWorkspace(f, "Other workspace");
    const common = { firstName: "", lastName: "", className: "JSS 1A", gender: "Female", guardianPhone: "08031234567" };
    const row = (rowNumber: number, name: string) => ({ rowNumber, rawPayload: {}, entityType: "student" as const, parsedData: { ...common, name } });
    await f.session.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, { schoolId: f.schoolId, workspaceId: otherWorkspaceId, records: [row(1, "Amina Adeyemi")] });
    await f.t.run(async ctx => {
      const userId = await ctx.db.insert("users", { schoolId: f.otherSchoolId, authId: "foreign-duplicate", name: "Amina Adeyemi", email: "foreign@example.test", role: "student", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("students", { schoolId: f.otherSchoolId, classId: f.otherClassId, userId, admissionNumber: "FOREIGN", guardianPhone: common.guardianPhone, gender: "Female", createdAt: 1, updatedAt: 1 });
    });
    await f.session.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, { schoolId: f.schoolId, workspaceId, records: [row(1, "Amina Adeyemi"), row(2, "Zainab Adeyemi"), row(3, "")] });
    const records = await f.session.query(api.functions.academic.migrationWorkspace.getWorkspaceRecords, { schoolId: f.schoolId, workspaceId, limit: 10 });
    expect(records.map(record => record.validationStatus)).toEqual(["valid", "valid", "error"]);
    for (const record of records) {
      expect(record.existingStudentId).toBeUndefined();
      expect(record.clashCandidateId).toBeUndefined();
    }
  });

  it("commits middle names and legacy full names without inference or truncation", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f, "Name contracts");
    await f.session.mutation(api.functions.academic.migrationIngest.stageRecordsBatch, {
      schoolId: f.schoolId, workspaceId, records: [
        { rowNumber: 1, rawPayload: {}, entityType: "student", parsedData: { firstName: "Mary Anne", middleName: "Helen", lastName: "Van Dyke", gender: "Female", className: "JSS 1A", dateOfBirth: Date.UTC(2018, 1, 1), address: "Imported home", guardianName: "Legacy carer", guardianPhone: "08012345678" } },
        { rowNumber: 2, rawPayload: {}, entityType: "student", parsedData: { name: "Legacy Full Name With No Guessed Parts", firstName: "", lastName: "", gender: "Female", className: "JSS 1A" } },
        { rowNumber: 3, rawPayload: {}, entityType: "student", parsedData: { firstName: "Jo Anne", lastName: "Van Dyke", gender: "Female", className: "JSS 1A" } },
      ],
    });
    const records = await f.session.query(api.functions.academic.migrationWorkspace.getWorkspaceRecords, { schoolId: f.schoolId, workspaceId, limit: 10 });
    for (const record of records) await f.session.mutation(api.functions.academic.migrationAutosave.reviewStagedRecord, {
      schoolId: f.schoolId, recordId: record._id, expectedRowRevision: record.rowRevision ?? 1, resolutionAction: "create_new", selectedClassId: f.classId, selectedFamilyId: f.familyId,
      admissionNumberMode: "official_generated", expectedNumberPolicyVersion: 1, expectedNumberFormatVersion: "branch:1:0",
      expectedNumberCounterKey: "default", expectedNumberCounterVersion: 0, expectedNumberSessionId: f.sessionId, expectedNumberResetPeriod: "continuous",
    });
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const users = await f.t.run(ctx => ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).collect());
    expect(users.find(user => user.name === "Mary Anne Helen Van Dyke")).toMatchObject({ firstName: "Mary Anne", middleName: "Helen", lastName: "Van Dyke", email: expect.stringMatching(/@review-school\.students\.local$/) });
    const legacy = users.find(user => user.name === "Legacy Full Name With No Guessed Parts");
    expect(legacy).toBeDefined();
    expect(legacy?.firstName).toBeUndefined();
    expect(legacy?.lastName).toBeUndefined();
    await f.t.run(ctx => ctx.db.insert("membershipDirectGrants", { membershipId: f.membershipId, capability: "enrollment.intakes.manage", grantedAt: 1 }));
    const students = await f.t.run(ctx => ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).collect());
    const profiles = await Promise.all(students.map(student => f.session.query(api.functions.academic.studentEnrollment.getStudentProfile, { studentId: student._id })));
    expect(profiles.find(profile => profile.name === "Mary Anne Helen Van Dyke")).toMatchObject({ firstName: "Mary Anne", middleName: "Helen", lastName: "Van Dyke", gender: "Female", dateOfBirth: Date.UTC(2018, 1, 1), address: "Imported home", addressSource: "legacy", emergencyContact: { source: "legacy", name: "Legacy carer" } });
    expect(profiles.find(profile => profile.name === "Jo Anne Van Dyke")).toMatchObject({ firstName: "Jo", middleName: "Anne", lastName: "Van Dyke" });
    expect(students.every(student => student.familyId === f.familyId)).toBe(true);
    expect(students.map(student => student.enrollmentStatus)).toEqual(["active", "active", "active"]);

    const platformIdentity = { subject: "import-platform", tokenIdentifier: "test|import-platform", issuer: "test" };
    await f.t.run(async ctx => {
      await ctx.db.patch(f.schoolId, { status: "active" });
      await ctx.db.insert("platformAdmins", {
        authId: platformIdentity.subject, authTokenIdentifier: platformIdentity.tokenIdentifier,
        email: "platform@example.test", name: "Platform operator", isActive: true, createdAt: 1, updatedAt: 1,
      });
    });
    const platform = f.t.withIdentity(platformIdentity);
    const split = api.functions.academic.splitBilling;
    expect(await platform.query(split.getSchoolReceivablesStatement, { schoolId: f.schoolId })).toMatchObject({
      activeBillableStudents: 3, excludedStudents: 0, balanceComplete: true,
    });
    const summary = await platform.query(split.getPlatformReceivablesSummary, {});
    expect(summary.rows.find(row => row.schoolId === f.schoolId)).toMatchObject({
      activeBillableStudents: 3, rosterCountComplete: true,
    });
  });

  it("hard-fails legacy public commit and import-local numbering until a plan is approved", async () => {
    const f = await fixture();
    await expect(
      f.session.mutation(
        api.functions.academic.migrationWorkspace.createWorkspace,
        {
          schoolId: f.schoolId,
          name: "Unsafe seed",
          mode: "school_admin",
          admissionNumberPrefix: "LOCAL/",
          nextAdmissionSequence: 1,
        },
      ),
    ).rejects.toThrow("Import-local numbering is disabled");
    const workspaceId = await createWorkspace(f);
    await stageStudent(f, workspaceId, 1);
    await stageStudent(f, workspaceId, 1);
    const staged = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    const summary = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceSummary,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(staged).toHaveLength(1);
    expect(summary.totalRecords).toBe(1);
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.bulkResolveAdmissionNumbers,
        {
          schoolId: f.schoolId,
          workspaceId,
        },
      ),
    ).rejects.toThrow("Import-local numbering is disabled");
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        {
          schoolId: f.schoolId,
          workspaceId,
        },
      ),
    ).rejects.toThrow("disabled until every row");
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
  });

  it("allows a malformed row only as an explicit audited ignore outcome", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    await f.session.mutation(
      api.functions.academic.migrationIngest.stageRecordsBatch,
      {
        schoolId: f.schoolId,
        workspaceId,
        records: [
          {
            rowNumber: 1,
            rawPayload: {},
            entityType: "student",
            parsedData: {
              firstName: "",
              lastName: "",
              gender: "Unspecified",
              className: "",
            },
          },
        ],
      },
    );
    const record = (
      await f.session.query(
        api.functions.academic.migrationWorkspace.getWorkspaceRecords,
        { schoolId: f.schoolId, workspaceId, limit: 10 },
      )
    )[0];
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: 1,
        resolutionAction: "ignore",
      },
    );
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const outcome = (
      await f.session.query(
        api.functions.academic.migrationWorkspace.getWorkspaceRecords,
        { schoolId: f.schoolId, workspaceId, limit: 10 },
      )
    )[0];
    expect(outcome.commitOutcome).toBe("ignored");
    expect(outcome.commitReceiptId).toBeTruthy();
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
  });

  it("returns a chunked approval to review when its numbering counter drifts", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f, "Counter drift recovery");
    const records = [
      await stageStudent(f, workspaceId, 1),
      await stageStudent(f, workspaceId, 2),
    ];
    for (const [index, record] of records.entries()) {
      await f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: record.rowRevision ?? 1,
          resolutionAction: "create_new",
          selectedClassId: f.classId,
          selectedUserId: f.studentUserIds[index],
          selectedFamilyId: f.familyId,
          admissionNumberMode: "official_generated",
          expectedNumberPolicyVersion: 1,
          expectedNumberFormatVersion: "branch:1:0",
          expectedNumberCounterKey: "default",
          expectedNumberCounterVersion: 0,
          expectedNumberSessionId: f.sessionId,
          expectedNumberResetPeriod: "continuous",
        },
      );
    }

    const firstBatch = await f.session.mutation(
      api.functions.academic.migrationMerge.approveImportWorkspace,
      { schoolId: f.schoolId, workspaceId, batchSize: 1 },
    );
    expect(firstBatch.done).toBe(false);
    await f.t.run(ctx =>
      ctx.db.patch(f.policyId, { currentSequence: 20, updatedAt: Date.now() }),
    );

    const recovery = await f.session.mutation(
      api.functions.academic.migrationMerge.approveImportWorkspace,
      { schoolId: f.schoolId, workspaceId, batchSize: 1 },
    );
    expect(recovery).toMatchObject({
      success: false,
      done: false,
      restartRequired: true,
      processedRecords: 0,
    });
    const workspace = await f.t.run(ctx => ctx.db.get(workspaceId));
    expect(workspace).toMatchObject({ status: "reviewing" });
    expect(workspace?.planningCursor).toBeUndefined();
    expect(workspace?.planningCounters).toBeUndefined();
  });

  it("creates only with reviewed existing identities/classes and allocates exact H4 proposals transactionally", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const first = await stageStudent(f, workspaceId, 1);
    const second = await stageStudent(f, workspaceId, 2);
    for (const [record, selectedUserId] of [
      [first, f.studentUserIds[0]],
      [second, f.studentUserIds[1]],
    ] as const) {
      await f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: record.rowRevision ?? 1,
          resolutionAction: "create_new",
          selectedClassId: f.classId,
          selectedUserId,
          selectedFamilyId: f.familyId,
          admissionNumberMode: "official_generated",
          expectedNumberPolicyVersion: 1,
          expectedNumberFormatVersion: "branch:1:0",
          expectedNumberCounterKey: "default",
          expectedNumberCounterVersion: 0,

          expectedNumberSessionId: f.sessionId,

          expectedNumberResetPeriod: "continuous",
        },
      );
    }
    await f.t.run((ctx) =>
      ctx.db.insert("admissionNumberClaims", {
        schoolId: f.schoolId,
        number: "SCH/2026/0011",
        createdAt: Date.now(),
      }),
    );
    await approveAll(f, workspaceId, 1);
    const planned = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 1000 },
    );
    expect(planned.map((record) => record.proposedAdmissionNumber)).toEqual([
      "SCH/2026/0010",
      "SCH/2026/0012",
    ]);
    const receipts = await commitAll(f, workspaceId, 1);
    expect(receipts).toHaveLength(2);
    const students = await f.t.run((ctx) =>
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
        .collect(),
    );
    expect(students.map((student) => student.admissionNumber)).toEqual([
      "SCH/2026/0010",
      "SCH/2026/0012",
    ]);
    expect(students.map((student) => student.userId)).toEqual([
      f.studentUserIds[0],
      f.studentUserIds[1],
    ]);
    expect(
      await f.t.run(
        async (ctx) => (await ctx.db.get(f.policyId))?.currentSequence,
      ),
    ).toBe(13);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("classes")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(1);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("users")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(5);
    const replay = await f.session.mutation(
      api.functions.academic.migrationMerge.commitImportWorkspace,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(replay.alreadyCommitted).toBe(true);
    const importedPeriods = await f.t.run(ctx => ctx.db.query("studentEnrollmentPeriods").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).collect());
    expect(importedPeriods).toHaveLength(2);
    expect(importedPeriods.every(period => period.startProvenance === "import_unknown" && period.startDay === undefined)).toBe(true);
    const importEvents = await f.t.run(ctx => ctx.db.query("studentEnrollmentEvents").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).collect());
    expect(importEvents.map(event => event.type)).toEqual(["imported", "imported"]);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(2);
    const rows = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 1000 },
    );
    expect(rows.every((row) => row.commitReceiptId && row.isCommitted)).toBe(
      true,
    );
  });

  it("reopens only incomplete rows after a partial receipt and replans stale H4 numbers without replay", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const first = await stageStudent(f, workspaceId, 1);
    const second = await stageStudent(f, workspaceId, 2);
    for (const [record, selectedUserId] of [
      [first, f.studentUserIds[0]],
      [second, f.studentUserIds[1]],
    ] as const) {
      await f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: 1,
          resolutionAction: "create_new",
          selectedClassId: f.classId,
          selectedUserId,
          admissionNumberMode: "official_generated",
          expectedNumberPolicyVersion: 1,
          expectedNumberFormatVersion: "branch:1:0",
          expectedNumberCounterKey: "default",
          expectedNumberCounterVersion: 0,

          expectedNumberSessionId: f.sessionId,

          expectedNumberResetPeriod: "continuous",
        },
      );
    }
    await approveAll(f, workspaceId, 1);
    const firstBatch = await f.session.mutation(
      api.functions.academic.migrationMerge.commitImportWorkspace,
      { schoolId: f.schoolId, workspaceId, batchSize: 1 },
    );
    expect(firstBatch.done).toBe(false);
    const before = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    const firstReceipt = before[0].commitReceiptId;
    await f.t.run((ctx) => ctx.db.patch(f.policyId, { currentSequence: 12 }));
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId, batchSize: 1 },
      ),
    ).rejects.toThrow("changed; repeat approval");
    const reopen = await f.session.mutation(
      api.functions.academic.migrationMerge.reopenIncompleteImportReview,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(reopen.firstIncompleteRow).toBe(2);
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.patchStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: before[0]._id,
          parsedDataPatch: { firstName: "Replay" },
        },
      ),
    ).rejects.toThrow("immutable");
    await approveAll(f, workspaceId, 1);
    const replanned = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    expect(replanned[1].proposedAdmissionNumber).toBe("SCH/2026/0012");
    await commitAll(f, workspaceId, 1);
    const after = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    expect(after[0].commitReceiptId).toBe(firstReceipt);
    expect(after.map((row) => row.commitOutcome)).toEqual([
      "created",
      "created",
    ]);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(2);
  });

  it("plans independent level and branch counters together and rejects stale commit", async () => {
    const f = await fixture();
    await f.t.run((ctx) =>
      ctx.db.insert("admissionNumberSequences", {
        schoolId: f.schoolId,
        key: "jss",
        name: "Junior secondary",
        level: "jss 1",
        currentSequence: 700,
        resetFrequency: "continuous",
        resetPeriod: "continuous",
        status: "active",
        configVersion: 1,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const primaryClassId = await f.t.run((ctx) =>
      ctx.db.insert("classes", {
        schoolId: f.schoolId,
        name: "Primary 1",
        level: "Primary 1",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const workspaceId = await createWorkspace(f);
    const record = await stageStudent(f, workspaceId, 1);
    const branchRecord = await stageStudent(f, workspaceId, 2);
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: 1,
        resolutionAction: "create_new",
        selectedClassId: f.classId,
        selectedUserId: f.studentUserIds[0],
        admissionNumberMode: "official_generated",
        expectedNumberPolicyVersion: 1,
        expectedNumberFormatVersion: "branch:1:0",
        expectedNumberCounterKey: "jss",
        expectedNumberCounterVersion: 1,

        expectedNumberSessionId: f.sessionId,

        expectedNumberResetPeriod: "continuous",
      },
    );
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: branchRecord._id,
        expectedRowRevision: 1,
        resolutionAction: "create_new",
        selectedClassId: primaryClassId,
        selectedUserId: f.studentUserIds[1],
        admissionNumberMode: "official_generated",
        expectedNumberPolicyVersion: 1,
        expectedNumberFormatVersion: "branch:1:0",
        expectedNumberCounterKey: "default",
        expectedNumberCounterVersion: 0,

        expectedNumberSessionId: f.sessionId,

        expectedNumberResetPeriod: "continuous",
      },
    );
    await approveAll(f, workspaceId, 2);
    const planned = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    expect(planned.map((item) => item.proposedAdmissionNumber)).toEqual([
      "SCH/2026/0700",
      "SCH/2026/0010",
    ]);
    await f.t.run(async (ctx) => {
      const sequence = await ctx.db
        .query("admissionNumberSequences")
        .withIndex("by_school_and_key", (q) =>
          q.eq("schoolId", f.schoolId).eq("key", "jss"),
        )
        .unique();
      if (sequence)
        await ctx.db.patch(sequence._id, {
          configVersion: 2,
          status: "paused",
        });
    });
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("changed");
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
  });

  it("rejects accidental collisions and permits only explicit same-tenant merge", async () => {
    const f = await fixture();
    const existingStudentId = await f.t.run((ctx) =>
      ctx.db.insert("students", {
        schoolId: f.schoolId,
        classId: f.classId,
        userId: f.studentUserIds[0],
        admissionNumber: "HIST-001",
        gender: "Female",
        enrollmentStatus: "active",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const foreignStudentId = await f.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        schoolId: f.otherSchoolId,
        authId: "foreign",
        name: "Foreign",
        email: "foreign@example.test",
        role: "student",
        createdAt: 1,
        updatedAt: 1,
      });
      return await ctx.db.insert("students", {
        schoolId: f.otherSchoolId,
        classId: f.otherClassId,
        userId,
        admissionNumber: "FOREIGN-1",
        gender: "Male",
        enrollmentStatus: "active",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageStudent(f, workspaceId, 1, "HIST-001");
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: record.rowRevision ?? 1,
          resolutionAction: "create_new",
          selectedClassId: f.classId,
          selectedUserId: f.studentUserIds[1],
          admissionNumberMode: "supplied",
          manualNumberConfirmed: true,
          manualNumberReason: "Reviewed historical identifier",
        },
      ),
    ).rejects.toThrow("already assigned");
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: record.rowRevision ?? 1,
          resolutionAction: "merge_existing",
          selectedStudentId: foreignStudentId,
        },
      ),
    ).rejects.toThrow("outside this school");
    await f.t.run((ctx) =>
      ctx.db.patch(existingStudentId, { enrollmentStatus: "transferred_out" }),
    );
    const inactiveOptions = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceReviewOptions,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(inactiveOptions.students.map((item) => item.id)).not.toContain(
      existingStudentId,
    );
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: record.rowRevision ?? 1,
          resolutionAction: "merge_existing",
          selectedStudentId: existingStudentId,
        },
      ),
    ).rejects.toThrow("inactive");
    await f.t.run((ctx) =>
      ctx.db.patch(existingStudentId, { enrollmentStatus: "active" }),
    );
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: record.rowRevision ?? 1,
        resolutionAction: "merge_existing",
        selectedStudentId: existingStudentId,
      },
    );
    await approveAll(f, workspaceId);
    await f.t.run((ctx) =>
      ctx.db.patch(existingStudentId, { enrollmentStatus: "withdrawn" }),
    );
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("inactive");
    await f.t.run((ctx) =>
      ctx.db.patch(existingStudentId, { enrollmentStatus: "active" }),
    );
    await commitAll(f, workspaceId);
    const students = await f.t.run((ctx) =>
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
        .collect(),
    );
    expect(students).toHaveLength(1);
    const outcome = (
      await f.session.query(
        api.functions.academic.migrationWorkspace.getWorkspaceRecords,
        { schoolId: f.schoolId, workspaceId, limit: 10 },
      )
    )[0];
    expect(outcome).toMatchObject({
      commitOutcome: "merged",
      committedStudentId: existingStudentId,
    });
  });

  it("revalidates a post-approval collision and never silently binds the new row", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const record = await stageStudent(f, workspaceId, 1, "RACE-001");
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: 1,
        resolutionAction: "create_new",
        selectedClassId: f.classId,
        selectedUserId: f.studentUserIds[0],
        admissionNumberMode: "supplied",
        manualNumberConfirmed: true,
        manualNumberReason: "Historical source reviewed before race",
      },
    );
    await approveAll(f, workspaceId);
    const concurrentStudentId = await f.t.run((ctx) =>
      ctx.db.insert("students", {
        schoolId: f.schoolId,
        classId: f.classId,
        userId: f.studentUserIds[1],
        admissionNumber: "RACE-001",
        gender: "Female",
        enrollmentStatus: "active",
        createdAt: 2,
        updatedAt: 2,
      }),
    );
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("already assigned");
    const students = await f.t.run((ctx) =>
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
        .collect(),
    );
    expect(students).toHaveLength(1);
    expect(students[0]._id).toBe(concurrentStudentId);
    const unchanged = (
      await f.session.query(
        api.functions.academic.migrationWorkspace.getWorkspaceRecords,
        { schoolId: f.schoolId, workspaceId, limit: 10 },
      )
    )[0];
    expect(unchanged.isCommitted).toBe(false);
    expect(unchanged.committedStudentId).toBeUndefined();
  });

  it("preserves supplied history and advances the official counter only by exact reviewed choice", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const record = await stageStudent(f, workspaceId, 1, "LEGACY-A-77");
    const generatedRecord = await stageStudent(f, workspaceId, 2);
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: record.rowRevision ?? 1,
        resolutionAction: "create_new",
        selectedClassId: f.classId,
        selectedUserId: f.studentUserIds[0],
        admissionNumberMode: "supplied",
        manualNumberConfirmed: true,
        manualNumberReason: "Historical register source reviewed",
        advanceCounterTo: 50,
        expectedNumberPolicyVersion: 1,
        expectedNumberFormatVersion: "branch:1:0",
        expectedNumberCounterKey: "default",
        expectedNumberCounterVersion: 0,

        expectedNumberSessionId: f.sessionId,

        expectedNumberResetPeriod: "continuous",
      },
    );
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: generatedRecord._id,
        expectedRowRevision: 1,
        resolutionAction: "create_new",
        selectedClassId: f.classId,
        selectedUserId: f.studentUserIds[1],
        admissionNumberMode: "official_generated",
        expectedNumberPolicyVersion: 1,
        expectedNumberFormatVersion: "branch:1:0",
        expectedNumberCounterKey: "default",
        expectedNumberCounterVersion: 0,

        expectedNumberSessionId: f.sessionId,

        expectedNumberResetPeriod: "continuous",
      },
    );
    await approveAll(f, workspaceId, 1);
    const planned = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceRecords,
      { schoolId: f.schoolId, workspaceId, limit: 10 },
    );
    expect(planned[1].proposedAdmissionNumber).toBe("SCH/2026/0050");
    await commitAll(f, workspaceId, 1);
    const students = await f.t.run((ctx) =>
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
        .collect(),
    );
    expect(students.map((student) => student.admissionNumber)).toEqual([
      "LEGACY-A-77",
      "SCH/2026/0050",
    ]);
    expect(
      await f.t.run(
        async (ctx) => (await ctx.db.get(f.policyId))?.currentSequence,
      ),
    ).toBe(51);
    const audit = await f.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_school_and_timestamp", (q) =>
          q.eq("schoolId", f.schoolId),
        )
        .collect(),
    );
    expect(
      audit.some(
        (event) =>
          event.action === "admission_number.override" &&
          event.safeSummary.includes("explicit next 50"),
      ),
    ).toBe(true);
    expect(
      audit.some(
        (event) =>
          event.action === "reviewed_import.plan_approved" &&
          event.actorKind === "user" &&
          event.actorPersonId === f.personId &&
          event.actorMembershipId === f.membershipId,
      ),
    ).toBe(true);
    expect(
      audit.some(
        (event) =>
          event.action === "reviewed_import.batch_commit" &&
          event.actorKind === "user",
      ),
    ).toBe(true);
  });

  it("rejects foreign placement/family, missing explicit mapping, stale review and changed numbering", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const record = await stageStudent(f, workspaceId, 1);
    const base = {
      schoolId: f.schoolId,
      recordId: record._id,
      expectedRowRevision: record.rowRevision ?? 1,
      resolutionAction: "create_new" as const,
      selectedUserId: f.studentUserIds[0],
      admissionNumberMode: "official_generated" as const,
      expectedNumberPolicyVersion: 1,
      expectedNumberFormatVersion: "branch:1:0",
      expectedNumberCounterKey: "default",
      expectedNumberCounterVersion: 0,

      expectedNumberSessionId: f.sessionId,

      expectedNumberResetPeriod: "continuous",
    };
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        base,
      ),
    ).rejects.toThrow("existing class");
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        { ...base, selectedClassId: f.otherClassId },
      ),
    ).rejects.toThrow("outside this school");
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          ...base,
          selectedClassId: f.classId,
          selectedFamilyId: f.otherFamilyId,
        },
      ),
    ).rejects.toThrow("family is outside");
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      { ...base, selectedClassId: f.classId },
    );
    await approveAll(f, workspaceId);
    await f.t.run((ctx) => ctx.db.patch(f.classId, { isArchived: true }));
    const reviewOptions = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceReviewOptions,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(reviewOptions.classes.map((item) => item.id)).not.toContain(f.classId);
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("archived");
    await f.t.run((ctx) => ctx.db.patch(f.classId, { isArchived: false }));
    await f.t.run((ctx) => ctx.db.patch(f.policyId, { currentSequence: 11 }));
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("changed; repeat approval");
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("admissionNumberClaims")
          .withIndex("by_school_number", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
    await f.session.mutation(
      api.functions.academic.migrationAutosave.patchStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        parsedDataPatch: { firstName: "Corrected" },
      },
    );
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("disabled until every row");
  });

  it("finds active review options beyond archived lifecycle rows", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f);
    const now = Date.now();
    const lateOptions = await f.t.run(async (ctx) => {
      for (let index = 0; index < 205; index += 1) {
        await ctx.db.insert("classes", {
          schoolId: f.schoolId,
          name: `Archived class ${index}`,
          level: "Primary",
          isArchived: true,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("subjects", {
          schoolId: f.schoolId,
          name: `Archived subject ${index}`,
          code: `OLD-${index}`,
          isArchived: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      const classId = await ctx.db.insert("classes", {
        schoolId: f.schoolId,
        name: "Late active class",
        level: "Primary",
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      });
      const subjectId = await ctx.db.insert("subjects", {
        schoolId: f.schoolId,
        name: "Late active subject",
        code: "LATE",
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      });
      for (let index = 0; index < 505; index += 1) {
        await ctx.db.insert("students", {
          schoolId: f.schoolId,
          classId,
          userId: f.studentUserIds[0],
          admissionNumber: `ARCHIVED-${index}`,
          isArchived: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      const studentId = await ctx.db.insert("students", {
        schoolId: f.schoolId,
        classId,
        userId: f.studentUserIds[1],
        admissionNumber: "LATE-ACTIVE",
        isArchived: false,
        enrollmentStatus: "active",
        createdAt: now,
        updatedAt: now,
      });
      return { classId, subjectId, studentId };
    });

    const options = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceReviewOptions,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(options.classes.map((item) => item.id)).toContain(lateOptions.classId);
    expect(options.subjects.map((item) => item.id)).toContain(lateOptions.subjectId);
    expect(options.students.map((item) => item.id)).toContain(lateOptions.studentId);
  });

  it("requires explicit grade mappings and applies reviewed raw40 policy snapshots", async () => {
    const f = await fixture();
    const existingStudentId = await f.t.run((ctx) =>
      ctx.db.insert("students", {
        schoolId: f.schoolId,
        classId: f.classId,
        userId: f.studentUserIds[0],
        admissionNumber: "GRADE-1",
        gender: "Female",
        enrollmentStatus: "active",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const workspaceId = await createWorkspace(f);
    await f.session.mutation(
      api.functions.academic.migrationIngest.stageRecordsBatch,
      {
        schoolId: f.schoolId,
        workspaceId,
        records: [
          {
            rowNumber: 1,
            rawPayload: {},
            entityType: "grade_record",
            parsedData: {
              firstName: "Student",
              lastName: "One",
              gender: "Female",
              className: "Invented class",
              subjectName: "Invented subject",
              ca1: 10,
              ca2: 10,
              exam: 40,
            },
          },
        ],
      },
    );
    const record = (
      await f.session.query(
        api.functions.academic.migrationWorkspace.getWorkspaceRecords,
        { schoolId: f.schoolId, workspaceId, limit: 10 },
      )
    )[0];
    await expect(
      f.session.mutation(
        api.functions.academic.migrationAutosave.reviewStagedRecord,
        {
          schoolId: f.schoolId,
          recordId: record._id,
          expectedRowRevision: 1,
          resolutionAction: "create_new",
          selectedStudentId: existingStudentId,
        },
      ),
    ).rejects.toThrow(
      "requires existing student, class, subject, session, and term",
    );
    await f.t.run((ctx) => ctx.db.patch(f.subjectId, { isArchived: true }));
    const archivedSubjectOptions = await f.session.query(
      api.functions.academic.migrationWorkspace.getWorkspaceReviewOptions,
      { schoolId: f.schoolId, workspaceId },
    );
    expect(
      archivedSubjectOptions.subjects.map((item) => item.id),
    ).not.toContain(f.subjectId);
    await expect(
      reviewGrade(f, record._id, { selectedStudentId: existingStudentId }),
    ).rejects.toThrow("subject is unavailable");
    await f.t.run((ctx) => ctx.db.patch(f.subjectId, { isArchived: false }));
    await f.session.mutation(
      api.functions.academic.migrationAutosave.reviewStagedRecord,
      {
        schoolId: f.schoolId,
        recordId: record._id,
        expectedRowRevision: 1,
        resolutionAction: "create_new",
        selectedStudentId: existingStudentId,
        selectedClassId: f.classId,
        selectedSubjectId: f.subjectId,
        selectedSessionId: f.sessionId,
        selectedTermId: f.termId,
      },
    );
    await approveAll(f, workspaceId);
    await f.t.run((ctx) => ctx.db.patch(f.subjectId, { isArchived: true }));
    await expect(
      f.session.mutation(
        api.functions.academic.migrationMerge.commitImportWorkspace,
        { schoolId: f.schoolId, workspaceId },
      ),
    ).rejects.toThrow("subject is unavailable");
    await f.t.run((ctx) => ctx.db.patch(f.subjectId, { isArchived: false }));
    await commitAll(f, workspaceId);
    const assessments = await f.t.run((ctx) =>
      ctx.db
        .query("assessmentRecords")
        .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
        .collect(),
    );
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      examRawScore: 40,
      examScaledScore: 40,
      total: 60,
      examInputModeSnapshot: "raw40",
      examRawMaxSnapshot: 40,
      assessmentPolicySnapshot: { examInputMode: "raw40" },
      gradingPolicySnapshot: { version: 1 },
    });
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("classes")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(1);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("subjects")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(1);
  });

  it("rejects a same-school grade mapping when the student has no selected-class relationship", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    const otherClassId = await f.t.run(ctx => ctx.db.insert("classes", {
      schoolId: f.schoolId,
      name: "JSS 2B",
      level: "JSS 2",
      createdAt: 1,
      updatedAt: 1,
    }));
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    await expect(reviewGrade(f, record._id, {
      selectedStudentId: studentId,
      selectedClassId: otherClassId,
    })).rejects.toThrow("no reviewed student-class relationship");
  });

  it("scales raw60 reviewed imports with the canonical scoring helper", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(async ctx => {
      const settings = await ctx.db.query("schoolAssessmentSettings").withIndex("by_school_active", q => q.eq("schoolId", f.schoolId).eq("isActive", true)).unique();
      if (!settings) throw new Error("missing settings");
      await ctx.db.patch(settings._id, { examInputMode: "raw60_scaled_to_40" });
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 60 });
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const assessment = await f.t.run(ctx => ctx.db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique());
    expect(assessment).toMatchObject({
      examRawScore: 60,
      examScaledScore: 40,
      total: 60,
      examInputModeSnapshot: "raw60_scaled_to_40",
      examRawMaxSnapshot: 60,
    });
  });

  it("uses the recorded raw40 session policy after the school switches to raw60", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(async ctx => {
      const historicalStudentId = await ctx.db.insert("students", {
        schoolId: f.schoolId, classId: f.classId, userId: f.studentUserIds[1],
        admissionNumber: "HISTORICAL-1", gender: "Female", enrollmentStatus: "active",
        createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("assessmentRecords", {
        schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId,
        classId: f.classId, subjectId: f.subjectId, studentId: historicalStudentId,
        ca1: 10, ca2: 10, ca3: 0, examRawScore: 40, examScaledScore: 40,
        total: 60, gradeLetter: "B", remark: "Good", examInputModeSnapshot: "raw40",
        examRawMaxSnapshot: 40, status: "draft", enteredBy: f.actorUserId,
        updatedBy: f.actorUserId, createdAt: 1, updatedAt: 1,
      });
      const settings = await ctx.db.query("schoolAssessmentSettings")
        .withIndex("by_school_active", q => q.eq("schoolId", f.schoolId).eq("isActive", true)).unique();
      if (!settings) throw new Error("missing settings");
      await ctx.db.patch(settings._id, { examInputMode: "raw60_scaled_to_40" });
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    expect(await f.t.run(ctx => ctx.db.get(record._id))).toMatchObject({
      reviewedAssessmentPolicySnapshot: { examInputMode: "raw40", examRawMax: 40 },
    });
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const assessment = await f.t.run(ctx => ctx.db.query("assessmentRecords")
      .withIndex("by_student_sheet", q => q.eq("schoolId", f.schoolId).eq("sessionId", f.sessionId)
        .eq("termId", f.termId).eq("classId", f.classId).eq("subjectId", f.subjectId)
        .eq("studentId", studentId)).unique());
    expect(assessment).toMatchObject({
      examRawScore: 40, examScaledScore: 40, total: 60,
      examInputModeSnapshot: "raw40", examRawMaxSnapshot: 40,
      assessmentPolicySnapshot: { examInputMode: "raw40", examRawMax: 40 },
    });
    const secondWorkspaceId = await createWorkspace(f, "Invalid historical score");
    const invalid = await stageGrade(f, secondWorkspaceId, { ca1: 10, ca2: 10, exam: 50 });
    await expect(reviewGrade(f, invalid._id, { selectedStudentId: studentId }))
      .rejects.toThrow("examRawScore must be between 0 and 40");
  });

  it("validates and scales imported scores against an explicit /80 worth 50 session policy", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(ctx => ctx.db.insert("sessionScoringPolicies", {
      schoolId: f.schoolId, sessionId: f.sessionId,
      ca1Max: 50, ca2Max: 0, ca3Max: 0, examRawMax: 80,
      examContributionMax: 50, version: 1, updatedAt: 1, updatedBy: f.actorUserId,
    }));
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 0, exam: 80 });
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    expect(await f.t.run(ctx => ctx.db.get(record._id))).toMatchObject({
      reviewedAssessmentPolicySnapshot: { examInputMode: "custom", examRawMax: 80, examContributionMax: 50 },
    });
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const assessment = await f.t.run(ctx => ctx.db.query("assessmentRecords")
      .withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique());
    expect(assessment).toMatchObject({
      examRawScore: 80, examScaledScore: 50, total: 60,
      examInputModeSnapshot: "custom", examRawMaxSnapshot: 80,
      sessionScoringPolicyVersion: 1,
      assessmentPolicySnapshot: { examInputMode: "custom", ca1Max: 50, examRawMax: 80, examContributionMax: 50, sessionScoringPolicyVersion: 1 },
    });
    const sheet = await f.session.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId,
      classId: f.classId, subjectId: f.subjectId,
    });
    const saved = sheet.roster.find(row => row.studentId === studentId)?.assessmentRecord;
    expect(saved?.assessmentPolicySnapshot).toEqual({
      ca1Max: 50, ca2Max: 0, ca3Max: 0, examRawMax: 80, examContributionMax: 50,
    });
    expect(saved).not.toHaveProperty("gradingPolicySnapshot");
    expect(scoreRowPolicy(sheet.settings.examInputMode, undefined, saved)).toEqual({
      ca1Max: 50, ca2Max: 0, ca3Max: 0, examRawMax: 80, examContributionMax: 50,
    });
    expect(await f.t.run(ctx => ctx.db.get(assessment!._id))).toMatchObject({
      assessmentPolicySnapshot: { examInputMode: "custom", sessionScoringPolicyVersion: 1 },
      gradingPolicySnapshot: { version: 1 },
    });
    await expect(f.session.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId,
      classId: f.otherClassId, subjectId: f.subjectId,
    })).rejects.toThrow("Cross-school access denied");
  });

  it("uses the configured grading band and persists its reviewed snapshot", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(async ctx => {
      const bands = await ctx.db.query("gradingBands").withIndex("by_school_active", q => q.eq("schoolId", f.schoolId).eq("isActive", true)).take(100);
      for (const band of bands) await ctx.db.patch(band._id, { isActive: false });
      await ctx.db.insert("gradingBands", {
        schoolId: f.schoolId,
        minScore: 0,
        maxScore: 100,
        gradeLetter: "REVIEWED",
        remark: "Configured result",
        isActive: true,
        version: 2,
        createdAt: 2,
        updatedAt: 2,
        updatedBy: f.actorUserId,
      });
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 20, ca2: 20, exam: 40 });
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    await approveAll(f, workspaceId);
    await commitAll(f, workspaceId);
    const assessment = await f.t.run(ctx => ctx.db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique());
    expect(assessment).toMatchObject({
      gradeLetter: "REVIEWED",
      remark: "Configured result",
      gradingPolicySnapshot: {
        version: 2,
        bands: [{ gradeLetter: "REVIEWED", minScore: 0, maxScore: 100 }],
      },
    });
  });

  it("rejects reviewed imports for derived aggregate subjects", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(ctx => ctx.db.insert("classSubjectAggregations", {
      schoolId: f.schoolId,
      classId: f.classId,
      umbrellaSubjectId: f.subjectId,
      strategy: "raw_combined_normalized",
      reportDisplayMode: "umbrella_only",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
      updatedBy: f.actorUserId,
    }));
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    await expect(reviewGrade(f, record._id, { selectedStudentId: studentId })).rejects.toThrow("derived aggregate subject");
  });

  it("rejects an out-of-range imported total through canonical score validation", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 20, ca2: 20, exam: 100 });
    await expect(reviewGrade(f, record._id, { selectedStudentId: studentId })).rejects.toThrow("examRawScore must be between 0 and 40");
  });

  it("fails closed when reviewed scoring policy changes before commit", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    await approveAll(f, workspaceId);
    await f.t.run(async ctx => {
      const settings = await ctx.db.query("schoolAssessmentSettings").withIndex("by_school_active", q => q.eq("schoolId", f.schoolId).eq("isActive", true)).unique();
      if (!settings) throw new Error("missing settings");
      await ctx.db.patch(settings._id, { examInputMode: "raw60_scaled_to_40" });
    });
    await expect(commitAll(f, workspaceId)).rejects.toThrow("policy evidence changed");
    expect(await f.t.run(ctx => ctx.db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).take(1))).toEqual([]);
  });

  it("rejects stale explicit session policy and a locked session at review or commit", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    const policyId = await f.t.run(ctx => ctx.db.insert("sessionScoringPolicies", {
      schoolId: f.schoolId, sessionId: f.sessionId,
      ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80,
      examContributionMax: 50, version: 1, updatedAt: 1, updatedBy: f.actorUserId,
    }));
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 50 });
    const jobId = await f.t.run(ctx => ctx.db.insert("sessionScoringRegradeJobs", {
      schoolId: f.schoolId, sessionId: f.sessionId, phase: "scanning",
      policy: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 },
      before: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 },
      expectedVersion: 1, scanned: 0, batchSize: 40, invalidCount: 0,
      invalidExamples: [], updated: 0, startedAt: 1, updatedAt: 1, updatedBy: f.actorUserId,
    }));
    await expect(reviewGrade(f, record._id, { selectedStudentId: studentId }))
      .rejects.toThrow("Session scoring regrade");
    await f.t.run(ctx => ctx.db.delete(jobId));
    await reviewGrade(f, record._id, { selectedStudentId: studentId });
    await approveAll(f, workspaceId);
    await f.t.run(ctx => ctx.db.patch(policyId, { version: 2 }));
    await expect(commitAll(f, workspaceId)).rejects.toThrow("policy evidence changed");
    expect(await f.t.run(ctx => ctx.db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).take(1))).toEqual([]);
    await f.t.run(ctx => ctx.db.patch(policyId, { examRawMax: 80, version: 1 }));
    const commitJobId = await f.t.run(ctx => ctx.db.insert("sessionScoringRegradeJobs", {
      schoolId: f.schoolId, sessionId: f.sessionId, phase: "ready",
      policy: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 },
      before: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 },
      expectedVersion: 1, scanned: 0, batchSize: 40, invalidCount: 0,
      invalidExamples: [], updated: 0, startedAt: 1, updatedAt: 1, updatedBy: f.actorUserId,
    }));
    await expect(commitAll(f, workspaceId)).rejects.toThrow("Session scoring regrade");
    await f.t.run(ctx => ctx.db.delete(commitJobId));
    await commitAll(f, workspaceId);
  });

  it("fails closed for inactive or archived terms in the active session after policy changes between terms", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    await f.t.run(async ctx => {
      await ctx.db.patch(f.termId, { isActive: false });
      await ctx.db.insert("academicTerms", {
        schoolId: f.schoolId,
        sessionId: f.sessionId,
        name: "Second",
        startDate: Date.UTC(2027, 0, 1),
        endDate: Date.UTC(2027, 3, 1),
        isActive: true,
        createdAt: 2,
        updatedAt: 2,
      });
      const settings = await ctx.db.query("schoolAssessmentSettings").withIndex("by_school_active", q => q.eq("schoolId", f.schoolId).eq("isActive", true)).unique();
      if (!settings) throw new Error("missing settings");
      await ctx.db.patch(settings._id, { examInputMode: "raw60_scaled_to_40", updatedAt: 2 });
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    const selection = {
      selectedStudentId: studentId,
      selectedTermId: f.termId,
    };
    await expect(reviewGrade(f, record._id, selection)).rejects.toThrow("historical scoring policy evidence is unavailable");

    await f.t.run(ctx => ctx.db.patch(f.termId, { isActive: true, isArchived: true }));
    await expect(reviewGrade(f, record._id, selection)).rejects.toThrow("historical scoring policy evidence is unavailable");
  });

  it("fails closed when historical relationship exists but historical scoring policy evidence is unavailable", async () => {
    const f = await fixture();
    const studentId = await createExistingStudent(f);
    const historical = await f.t.run(async ctx => {
      const sessionId = await ctx.db.insert("academicSessions", {
        schoolId: f.schoolId,
        name: "2025/2026",
        startDate: 1,
        endDate: 2,
        isActive: false,
        createdAt: 1,
        updatedAt: 1,
      });
      const termId = await ctx.db.insert("academicTerms", {
        schoolId: f.schoolId,
        sessionId,
        name: "Historical term",
        startDate: 1,
        endDate: 2,
        isActive: false,
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("studentSubjectSelections", {
        schoolId: f.schoolId,
        studentId,
        classId: f.classId,
        subjectId: f.subjectId,
        sessionId,
        createdAt: 1,
        updatedAt: 1,
      });
      return { sessionId, termId };
    });
    const workspaceId = await createWorkspace(f);
    const record = await stageGrade(f, workspaceId, { ca1: 10, ca2: 10, exam: 40 });
    await expect(reviewGrade(f, record._id, {
      selectedStudentId: studentId,
      selectedSessionId: historical.sessionId,
      selectedTermId: historical.termId,
    })).rejects.toThrow("historical scoring policy evidence is unavailable");
  });

  it("processes more than 1,000 reviewed ignored rows in bounded receipt-backed batches", async () => {
    const f = await fixture();
    const workspaceId = await createWorkspace(f, "Large reviewed ignore");
    for (let offset = 0; offset < 1001; offset += 50) {
      await f.t.run(async (ctx) => {
        for (
          let index = offset;
          index < Math.min(offset + 50, 1001);
          index += 1
        ) {
          await ctx.db.insert("stagedImportRecords", {
            workspaceId,
            schoolId: f.schoolId,
            rowNumber: index + 1,
            entityType: "student",
            rawPayload: {},
            parsedData: {
              firstName: `Ignored${index}`,
              lastName: "Row",
              gender: "Unspecified",
              className: "Not used",
            },
            validationStatus: "valid",
            validationErrors: [],
            isResolved: true,
            resolutionAction: "ignore",
            reviewStatus: "approved",
            rowRevision: 1,
            reviewedRowRevision: 1,
            isCommitted: false,
            updatedAt: 1,
          });
        }
      });
    }
    await f.t.run((ctx) =>
      ctx.db.patch(workspaceId, {
        totalRecords: 1001,
        validRecords: 1001,
        warningRecords: 0,
        errorRecords: 0,
        status: "reviewing",
      }),
    );
    await approveAll(f, workspaceId, 50);
    const receipts = await commitAll(f, workspaceId, 50);
    expect(receipts).toHaveLength(21);
    const committed = await f.t.run((ctx) =>
      ctx.db
        .query("stagedImportRecords")
        .withIndex("by_workspaceId_and_isCommitted", (q) =>
          q.eq("workspaceId", workspaceId).eq("isCommitted", true),
        )
        .collect(),
    );
    expect(committed).toHaveLength(1001);
    expect(new Set(committed.map((row) => row.commitReceiptId)).size).toBe(21);
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", f.schoolId))
          .collect(),
      ),
    ).toHaveLength(0);
  });
});
