declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(
    ([path, mod]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, mod],
  ),
);
const rateModules = import.meta.glob(
  "../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

const identity = (subject: string) => ({
  subject,
  tokenIdentifier: `https://school.test|${subject}`,
});
const fixtureTime = Date.parse("2026-10-15T10:00:00Z");
const stamp = { createdAt: 1, updatedAt: 1 };
const confirmation =
  "I reviewed this roster and understand that releasing it makes these reports visible to families.";

const obs = api.functions.academic.resultObservability;
const portalViews = api.functions.portalResultViews;
const releases = api.functions.academic.resultPublication;
const reportCards = api.functions.academic.reportCards;
const portalApi = api.functions.portal;
const commsWorker = internal.functions.academic.comms.processCommsCampaignBatch;

async function setupFixture() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);

  const ids = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", {
      ...stamp,
      name: "Oakridge Academy",
      slug: "oakridge",
      status: "active",
      timezone: "Africa/Lagos",
      contactEmail: "office@oakridge.test",
    });
    const otherSchoolId = await ctx.db.insert("schools", {
      ...stamp,
      name: "Other School",
      slug: "other-school",
      status: "active",
    });

    const adminId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "admin-1",
      authTokenIdentifier: identity("admin-1").tokenIdentifier,
      name: "Principal Ada",
      email: "admin@oakridge.test",
      role: "admin",
      isSchoolAdmin: true,
    });
    const otherAdminId = await ctx.db.insert("users", {
      ...stamp,
      schoolId: otherSchoolId,
      authId: "other-admin",
      authTokenIdentifier: identity("other-admin").tokenIdentifier,
      name: "Other Admin",
      email: "admin@other.test",
      role: "admin",
      isSchoolAdmin: true,
    });
    const teacherId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "teacher-1",
      authTokenIdentifier: identity("teacher-1").tokenIdentifier,
      name: "Mr. Bello",
      email: "bello@oakridge.test",
      role: "teacher",
    });

    const sessionId = await ctx.db.insert("academicSessions", {
      ...stamp,
      schoolId,
      name: "2026/2027",
      startDate: Date.parse("2026-09-01T00:00:00Z"),
      endDate: Date.parse("2027-07-31T00:00:00Z"),
      isActive: true,
    });
    const termId = await ctx.db.insert("academicTerms", {
      ...stamp,
      schoolId,
      sessionId,
      name: "First Term",
      startDate: Date.parse("2026-09-01T00:00:00Z"),
      endDate: Date.parse("2026-12-20T00:00:00Z"),
      isActive: true,
    });

    const gradedClassId = await ctx.db.insert("classes", {
      ...stamp,
      schoolId,
      name: "JSS 1A",
      level: "Junior",
    });
    const narrativeClassId = await ctx.db.insert("classes", {
      ...stamp,
      schoolId,
      name: "Nursery 1",
      level: "Early Years",
    });
    await ctx.db.insert("classSessionReportModes", {
      schoolId,
      classId: narrativeClassId,
      sessionId,
      mode: "narrative",
      updatedAt: 1,
      updatedBy: adminId,
    });

    const mathId = await ctx.db.insert("subjects", {
      ...stamp,
      schoolId,
      name: "Mathematics",
      code: "MTH",
    });
    const engId = await ctx.db.insert("subjects", {
      ...stamp,
      schoolId,
      name: "English",
      code: "ENG",
    });
    await ctx.db.insert("classSubjects", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      subjectId: mathId,
      teacherId,
    });
    await ctx.db.insert("classSubjects", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      subjectId: engId,
    });
    await ctx.db.insert("teacherAssignments", {
      ...stamp,
      schoolId,
      teacherId,
      classId: gradedClassId,
      subjectId: mathId,
    });
    await ctx.db.insert("gradingBands", {
      ...stamp,
      schoolId,
      minScore: 0,
      maxScore: 100,
      gradeLetter: "A",
      remark: "Excellent",
      isActive: true,
      version: 1,
      updatedBy: adminId,
    });

    // Family 1: active parent with deliverable email + portal credentials (Student 1)
    const parent1Id = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "parent-1",
      authTokenIdentifier: identity("parent-1").tokenIdentifier,
      name: "Mrs. Okafor",
      email: "okafor@family.test",
      role: "parent",
    });
    const family1Id = await ctx.db.insert("families", {
      ...stamp,
      schoolId,
      name: "Okafor Family",
      createdBy: adminId,
      updatedBy: adminId,
    });
    await ctx.db.insert("familyMembers", {
      ...stamp,
      schoolId,
      familyId: family1Id,
      parentUserId: parent1Id,
      relationship: "Mother",
      isPrimaryContact: true,
      createdBy: adminId,
      updatedBy: adminId,
    });
    const student1UserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "student-1",
      authTokenIdentifier: identity("student-1").tokenIdentifier,
      name: "Chidi Okafor",
      email: "chidi@oakridge.local",
      role: "student",
    });
    const student1Id = await ctx.db.insert("students", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      userId: student1UserId,
      familyId: family1Id,
      admissionNumber: "OAK-001",
    });

    // Family 2: active parent with portal credentials ONLY (undeliverable .local email) (Student 2)
    const parent2Id = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "parent-2",
      authTokenIdentifier: identity("parent-2").tokenIdentifier,
      name: "Mr. Musa",
      email: "musa@school.local",
      role: "parent",
    });
    const family2Id = await ctx.db.insert("families", {
      ...stamp,
      schoolId,
      name: "Musa Family",
      createdBy: adminId,
      updatedBy: adminId,
    });
    await ctx.db.insert("familyMembers", {
      ...stamp,
      schoolId,
      familyId: family2Id,
      parentUserId: parent2Id,
      relationship: "Father",
      isPrimaryContact: true,
      createdBy: adminId,
      updatedBy: adminId,
    });
    const student2UserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "student-2",
      authTokenIdentifier: identity("student-2").tokenIdentifier,
      name: "Amina Musa",
      email: "amina@oakridge.local",
      role: "student",
    });
    const student2Id = await ctx.db.insert("students", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      userId: student2UserId,
      familyId: family2Id,
      admissionNumber: "OAK-002",
    });

    // Student 3: no family / unreachable parent
    const student3UserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "student-3",
      authTokenIdentifier: identity("student-3").tokenIdentifier,
      name: "Tunde Ade",
      email: "tunde@oakridge.local",
      role: "student",
    });
    const student3Id = await ctx.db.insert("students", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      userId: student3UserId,
      admissionNumber: "OAK-003",
    });

    // Family 4: excluded student
    const parent4Id = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: `parent:${schoolId}:unprovisioned@family.test`,
      name: "Pending Parent",
      email: "unprovisioned@family.test",
      role: "parent",
    });
    const family4Id = await ctx.db.insert("families", {
      ...stamp,
      schoolId,
      name: "Pending Family",
      createdBy: adminId,
      updatedBy: adminId,
    });
    await ctx.db.insert("familyMembers", {
      ...stamp,
      schoolId,
      familyId: family4Id,
      parentUserId: parent4Id,
      relationship: "Father",
      isPrimaryContact: true,
      createdBy: adminId,
      updatedBy: adminId,
    });
    const student4UserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "student-4",
      authTokenIdentifier: identity("student-4").tokenIdentifier,
      name: "Ngozi Eze",
      email: "ngozi@oakridge.local",
      role: "student",
    });
    const student4Id = await ctx.db.insert("students", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      userId: student4UserId,
      familyId: family4Id,
      admissionNumber: "OAK-004",
    });

    // Student 5 in narrative class (linked to Family 1 so parent1 can also open narrative report)
    const student5UserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "student-5",
      authTokenIdentifier: identity("student-5").tokenIdentifier,
      name: "Zara Okafor",
      email: "zara@oakridge.local",
      role: "student",
    });
    const student5Id = await ctx.db.insert("students", {
      ...stamp,
      schoolId,
      classId: narrativeClassId,
      userId: student5UserId,
      familyId: family1Id,
      admissionNumber: "OAK-005",
    });

    for (const sid of [student1Id, student2Id, student3Id, student4Id]) {
      await ctx.db.insert("studentSubjectSelections", {
        ...stamp,
        schoolId,
        studentId: sid,
        classId: gradedClassId,
        sessionId,
        subjectId: mathId,
      });
      await ctx.db.insert("assessmentRecords", {
        ...stamp,
        schoolId,
        studentId: sid,
        classId: gradedClassId,
        sessionId,
        termId,
        subjectId: mathId,
        ca1: 15,
        ca2: 15,
        ca3: 10,
        examRawScore: 45,
        examScaledScore: 45,
        total: 85,
        gradeLetter: "A",
        remark: "Excellent",
        examInputModeSnapshot: "raw_70",
        examRawMaxSnapshot: 70,
        status: "draft",
        enteredBy: teacherId,
        updatedBy: teacherId,
      });
    }

    // Also enroll student1 in English without a score yet (for score-entry progress)
    await ctx.db.insert("studentSubjectSelections", {
      ...stamp,
      schoolId,
      studentId: student1Id,
      classId: gradedClassId,
      sessionId,
      subjectId: engId,
    });
    await ctx.db.insert("assessmentRecords", {
      ...stamp,
      schoolId,
      studentId: student1Id,
      classId: gradedClassId,
      sessionId,
      termId,
      subjectId: engId,
      ca1: 12,
      ca2: 10,
      ca3: 8,
      examRawScore: 40,
      examScaledScore: 40,
      total: 70,
      gradeLetter: "A",
      remark: "Excellent",
      examInputModeSnapshot: "raw_70",
      examRawMaxSnapshot: 70,
      status: "draft",
      enteredBy: adminId,
      updatedBy: adminId,
    });
    await ctx.db.insert("studentSubjectSelections", {
      ...stamp,
      schoolId,
      studentId: student2Id,
      classId: gradedClassId,
      sessionId,
      subjectId: engId,
    });

    return {
      schoolId,
      otherSchoolId,
      adminId,
      otherAdminId,
      teacherId,
      sessionId,
      termId,
      gradedClassId,
      narrativeClassId,
      mathId,
      engId,
      parent1Id,
      parent2Id,
      student1Id,
      student2Id,
      student3Id,
      student4Id,
      student5Id,
    };
  });

  const admin = t.withIdentity(identity("admin-1"));
  const otherAdmin = t.withIdentity(identity("other-admin"));
  const parent1 = t.withIdentity(identity("parent-1"));
  const parent2 = t.withIdentity(identity("parent-2"));
  const student1 = t.withIdentity(identity("student-1"));

  const certifyAndReleaseGraded = async () => {
    // Give student2 an English score so they can certify, then exclude student4
    await t.run(async (ctx) => {
      await ctx.db.insert("assessmentRecords", {
        ...stamp,
        schoolId: ids.schoolId,
        studentId: ids.student2Id,
        classId: ids.gradedClassId,
        sessionId: ids.sessionId,
        termId: ids.termId,
        subjectId: ids.engId,
        ca1: 10,
        ca2: 10,
        ca3: 10,
        examRawScore: 40,
        examScaledScore: 40,
        total: 70,
        gradeLetter: "A",
        remark: "Excellent",
        examInputModeSnapshot: "raw_70",
        examRawMaxSnapshot: 70,
        status: "draft",
        enteredBy: ids.adminId,
        updatedBy: ids.adminId,
      });
    });
    for (const [sid, adm] of [
      [ids.student1Id, "OAK-001"],
      [ids.student2Id, "OAK-002"],
      [ids.student3Id, "OAK-003"],
    ] as const) {
      const tuple = {
        studentId: sid,
        classId: ids.gradedClassId,
        sessionId: ids.sessionId,
        termId: ids.termId,
      };
      const report = await admin.query(reportCards.getStudentReportCard, tuple);
      await admin.mutation(reportCards.certifyStudentReportCard, {
        ...tuple,
        reviewedKey: reportCardReviewKey(report),
        confirmation: adm,
      });
    }
    await admin.mutation(releases.excludeStudent, {
      schoolId: ids.schoolId,
      classId: ids.gradedClassId,
      sessionId: ids.sessionId,
      termId: ids.termId,
      studentId: ids.student4Id,
      reason: "Outstanding school fee verification pending",
    });
    const readiness = await admin.query(releases.getClassReadiness, {
      schoolId: ids.schoolId,
      classId: ids.gradedClassId,
      sessionId: ids.sessionId,
      termId: ids.termId,
    });
    if (!readiness.reviewKey) throw new Error("Expected ready class reviewKey");
    await admin.mutation(releases.releaseClassResults, {
      schoolId: ids.schoolId,
      classId: ids.gradedClassId,
      sessionId: ids.sessionId,
      termId: ids.termId,
      reviewedKey: readiness.reviewKey,
      confirmation,
    });
  };

  const issueNarrativeReport = async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert("issuedNarrativeReports", {
        schoolId: ids.schoolId,
        classId: ids.narrativeClassId,
        studentId: ids.student5Id,
        sessionId: ids.sessionId,
        termId: ids.termId,
        issuedAt: Date.now(),
        issuedBy: ids.adminId,
        snapshot: {
          schoolName: "Oakridge Academy",
          studentName: "Zara Okafor",
          admissionNumber: "OAK-005",
          className: "Nursery 1",
          sessionName: "2026/2027",
          termName: "First Term",
          subjects: [{ subjectId: ids.mathId, name: "Numeracy", order: 0, comment: "Curious learner" }],
        },
      });
    });
  };

  return {
    t,
    ids,
    admin,
    otherAdmin,
    parent1,
    parent2,
    student1,
    certifyAndReleaseGraded,
    issueNarrativeReport,
  };
}

describe("Slice A: result opens, reminders, closeout, score progress & reachability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(fixtureTime);
    vi.stubEnv("RESEND_API_KEY", "mock-resend-key");
    vi.stubEnv("MELO_EMAIL_FROM", "Melo <notices@oakridge.test>");
    vi.stubEnv("PORTAL_BASE_URL", "https://portal.oakridge.test");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, req) => {
      const payload = JSON.parse(String(req?.body)) as unknown[];
      return new Response(
        JSON.stringify({ data: payload.map((_, i) => ({ id: `resend-msg-${i}` })) }),
        { status: 200 },
      );
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("records authenticated parent & student views with dwell debounce, immediate print, and release gating", async () => {
    const f = await setupFixture();

    // Before release: fails closed without recording
    const beforeRelease = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });
    expect(beforeRelease).toEqual({ recorded: false, firstOpen: false, viewCount: 0, printCount: 0 });

    // Class engagement reports not_released before release
    expect(
      await f.admin.query(obs.getClassResultEngagement, {
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        sessionId: f.ids.sessionId,
        termId: f.ids.termId,
        now: Date.now(),
      }),
    ).toMatchObject({ status: "not_released", rows: [] });

    await f.certifyAndReleaseGraded();

    // Unrelated parent cannot record view for student1
    await expect(
      f.parent2.mutation(portalViews.recordResultView, {
        schoolId: f.ids.schoolId,
        studentId: f.ids.student1Id,
        sessionId: f.ids.sessionId,
        termId: f.ids.termId,
        reportKind: "graded",
        trigger: "dwell",
      }),
    ).rejects.toThrow(/Student record not found/);

    // Student opens their own report -> tracked as studentOnlyOpenedCount, NOT parentOpened
    const studentOpen = await f.student1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });
    expect(studentOpen).toEqual({ recorded: true, firstOpen: true, viewCount: 1, printCount: 0 });

    const afterStudentOnly = await f.admin.query(obs.getClassResultEngagement, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      now: Date.now(),
    });
    expect(afterStudentOnly.status).toBe("available");
    expect(afterStudentOnly.summary).toMatchObject({
      releasedCount: 3,
      parentOpenedCount: 0,
      studentOnlyOpenedCount: 1,
      unopenedCount: 3,
      openRatePercent: 0,
      reachableUnopenedCount: 2,
    });

    // Parent opens report (>5s dwell)
    const firstParent = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });
    expect(firstParent).toEqual({ recorded: true, firstOpen: true, viewCount: 1, printCount: 0 });

    // Repeat dwell within 60s is debounced
    vi.setSystemTime(fixtureTime + 30_000);
    const debounced = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });
    expect(debounced).toEqual({ recorded: false, firstOpen: false, viewCount: 1, printCount: 0 });

    // Print records immediately even inside 60s window
    const printed = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "print",
    });
    expect(printed).toEqual({ recorded: true, firstOpen: false, viewCount: 1, printCount: 1 });

    // After 61s, dwell increments viewCount
    vi.setSystemTime(fixtureTime + 95_000);
    const secondDwell = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });
    expect(secondDwell).toEqual({ recorded: true, firstOpen: false, viewCount: 2, printCount: 1 });

    const engagement = await f.admin.query(obs.getClassResultEngagement, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      now: Date.now(),
    });
    expect(engagement.summary).toMatchObject({
      releasedCount: 3,
      parentOpenedCount: 1,
      studentOnlyOpenedCount: 0,
      printedCount: 1,
      unopenedCount: 2,
      openRatePercent: 33,
      reachableUnopenedCount: 1,
    });
    const byId = new Map(engagement.rows.map((r) => [r.studentId, r]));
    expect(byId.get(f.ids.student1Id)).toMatchObject({
      parentOpened: true,
      parentViewCount: 2,
      studentViewed: true,
      printCount: 1,
      canRemind: false,
      remindBlockedReason: "already_opened",
    });
    expect(byId.get(f.ids.student2Id)).toMatchObject({
      parentOpened: false,
      canRemind: true,
      remindBlockedReason: null,
    });
    expect(byId.get(f.ids.student3Id)).toMatchObject({
      parentOpened: false,
      canRemind: false,
      remindBlockedReason: "no_reachable_parent",
    });
    expect(byId.get(f.ids.student4Id)).toMatchObject({
      parentOpened: false,
      canRemind: false,
      remindBlockedReason: "excluded",
    });

    // Narrative report open also works
    await f.issueNarrativeReport();
    const narrativeOpen = await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student5Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "narrative",
      trigger: "dwell",
    });
    expect(narrativeOpen).toEqual({ recorded: true, firstOpen: true, viewCount: 1, printCount: 0 });
  }, 30_000);

  it("previews, sends idempotent reminders with cooldown/cap, injects & auto-clears portal badge, and skips email if opened before dispatch", async () => {
    const f = await setupFixture();
    await f.certifyAndReleaseGraded();

    // Preview for whole class before anyone opens
    const preview = await f.admin.query(obs.previewResultReminder, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      now: Date.now(),
    });
    expect(preview).toMatchObject({
      eligibleStudentCount: 2, // student1 (email + portal), student2 (portal-only)
      emailRecipientCount: 1, // parent1 only (parent2 has .local email)
      portalOnlyStudentCount: 1, // student2
      skippedCounts: {
        alreadyOpened: 0,
        cooldown: 0,
        capReached: 0,
        excluded: 1, // student4
        noReachableParent: 1, // student3
      },
      cooldownHours: 24,
      maxRemindersPerTerm: 2,
    });
    expect(preview.sampleSubject).toContain("Oakridge Academy");

    // Send first reminder batch
    const sent1 = await f.admin.mutation(obs.sendResultReminders, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      idempotencyKey: "rem-batch-1",
    });
    expect(sent1).toMatchObject({
      replayed: false,
      remindedStudentCount: 2,
      skippedCounts: { alreadyOpened: 0, cooldown: 0, capReached: 0, excluded: 1, noReachableParent: 1 },
    });
    expect(sent1.emailCampaignId).toBeTruthy();

    // Exact replay returns cached result without double-sending
    const replay = await f.admin.mutation(obs.sendResultReminders, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      idempotencyKey: "rem-batch-1",
    });
    expect(replay).toEqual({ ...sent1, replayed: true });

    // Reusing same key with different targets fails
    await expect(
      f.admin.mutation(obs.sendResultReminders, {
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        sessionId: f.ids.sessionId,
        termId: f.ids.termId,
        studentIds: [f.ids.student1Id],
        idempotencyKey: "rem-batch-1",
      }),
    ).rejects.toThrow(/different reminder request/);

    // Parent1 sees unread reminder notification in portal workspace; Student1 does NOT
    const parentWsBefore = await f.parent1.query(portalApi.getWorkspaceData, {
      now: Date.now(),
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    });
    expect(
      parentWsBefore.notifications.some((n) => n.id.startsWith("result-reminder-") && n.tone === "warning"),
    ).toBe(true);

    const studentWs = await f.student1.query(portalApi.getWorkspaceData, {
      now: Date.now(),
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    });
    expect(studentWs.notifications.some((n) => n.id.startsWith("result-reminder-"))).toBe(false);

    // Parent1 opens report BEFORE email worker dispatches -> badge auto-clears AND email delivery is skipped!
    await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });

    const parentWsAfter = await f.parent1.query(portalApi.getWorkspaceData, {
      now: Date.now(),
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    });
    expect(parentWsAfter.notifications.some((n) => n.id.startsWith("result-reminder-"))).toBe(false);

    // Run comms dispatch worker -> parent1's delivery is skipped as already_opened, fetch not called
    await f.t.action(commsWorker, { campaignId: sent1.emailCampaignId! });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    const deliveries = await f.t.run((ctx) =>
      ctx.db
        .query("commsDeliveries")
        .withIndex("by_campaign_and_dedupeKey", (q) => q.eq("campaignId", sent1.emailCampaignId!))
        .collect(),
    );
    expect(deliveries).toMatchObject([{ state: "skipped", lastErrorCode: "already_opened" }]);
    const campaignAfter = await f.t.run((ctx) => ctx.db.get(sent1.emailCampaignId!));
    expect(campaignAfter?.status).toBe("completed");

    // Cooldown blocks reminding student2 immediately
    const previewInCooldown = await f.admin.query(obs.previewResultReminder, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      studentIds: [f.ids.student2Id],
      now: Date.now(),
    });
    expect(previewInCooldown.eligibleStudentCount).toBe(0);
    expect(previewInCooldown.skippedCounts.cooldown).toBe(1);

    // Advance 25 hours -> 2nd reminder succeeds for student2 (portal-only)
    vi.setSystemTime(fixtureTime + 25 * 60 * 60 * 1000);
    const sent2 = await f.admin.mutation(obs.sendResultReminders, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      studentIds: [f.ids.student2Id],
      idempotencyKey: "rem-batch-2",
    });
    expect(sent2).toMatchObject({
      replayed: false,
      remindedStudentCount: 1,
      emailCampaignId: null,
    });

    // Advance another 25 hours -> 3rd reminder blocked by cap_reached (max 2 per term)
    vi.setSystemTime(fixtureTime + 50 * 60 * 60 * 1000);
    const previewCapped = await f.admin.query(obs.previewResultReminder, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      studentIds: [f.ids.student2Id],
      now: Date.now(),
    });
    expect(previewCapped.eligibleStudentCount).toBe(0);
    expect(previewCapped.skippedCounts.capReached).toBe(1);

    // Audit trail was recorded for reminder batches under canonical singular "academic" module
    const audits = await f.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_school", (q) => q.eq("schoolId", f.ids.schoolId))
        .collect(),
    );
    expect(
      audits.some((a) => a.action === "result_release.send_reminders" && a.module === "academic"),
    ).toBe(true);

    // Omitting `now` fails closed into cooldown whenever a reminder has already been sent
    const previewWithoutNow = await f.admin.query(obs.previewResultReminder, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      studentIds: [f.ids.student2Id],
    });
    expect(previewWithoutNow.eligibleStudentCount).toBe(0);
    expect(previewWithoutNow.skippedCounts.capReached).toBe(1);
  }, 30_000);

  it.each(["new-address@oakridge.test", ""])("skips a queued reminder when its guardian email changes to %j", async (email) => {
    const f = await setupFixture();
    const validEmail = "parent2@oakridge.test";
    await f.certifyAndReleaseGraded();
    const queuedEmail = await f.t.run(async (ctx) => {
      await ctx.db.patch(f.ids.parent2Id, { email: validEmail });
      return (await ctx.db.get(f.ids.parent1Id))?.email;
    });
    const { emailCampaignId } = await f.admin.mutation(obs.sendResultReminders, {
      schoolId: f.ids.schoolId,
      classId: f.ids.gradedClassId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      studentIds: [f.ids.student1Id, f.ids.student2Id],
      idempotencyKey: "rem-guardian-email-changed",
    });
    if (!emailCampaignId) throw new Error("Expected a queued campaign");
    await f.t.run((ctx) => ctx.db.patch(f.ids.parent1Id, { email }));

    await f.t.action(commsWorker, { campaignId: emailCampaignId });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const request = vi.mocked(globalThis.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toEqual([expect.objectContaining({ to: [validEmail] })]);
    const deliveries = await f.t.run((ctx) =>
      ctx.db.query("commsDeliveries")
        .withIndex("by_campaign_and_dedupeKey", (q) => q.eq("campaignId", emailCampaignId))
        .collect(),
    );
    expect(deliveries.find((row) => row.recipientEmail === queuedEmail)).toMatchObject({
      state: "skipped",
      attemptCount: 0,
      lastErrorCode: "recipient_no_longer_eligible",
    });
    expect(deliveries.find((row) => row.recipientEmail === validEmail)?.state).toBe("sent");
  });

  it("counts a student graduating in the active class session, as on the entry sheet", async () => {
    const f = await setupFixture();
    const { schoolId, sessionId, termId, gradedClassId: classId, mathId: subjectId, student1Id } = f.ids;
    await f.t.run((ctx) => ctx.db.patch(student1Id, {
      enrollmentStatus: "graduated",
      graduatingClassId: classId,
      graduatingSessionId: sessionId,
    }));

    const scope = { schoolId, sessionId, termId, classId };
    const sheet = await f.admin.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      ...scope, subjectId,
    });
    expect(sheet.roster.find((row) => row.studentId === student1Id)?.assessmentRecord).toBeTruthy();
    const progress = await f.admin.query(obs.getScoreEntryCompletionProgress, {
      ...scope,
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(progress.page.find((row) => row.subjectId === subjectId)).toMatchObject({
      expectedStudentCount: sheet.roster.length,
      recordedScoreCount: sheet.roster.filter((row) => row.assessmentRecord !== null).length,
      missingScoreCount: 0,
    });
  });

  it("returns school-wide closeout summary, paginated score-entry progress, and portal reachability with RBAC enforcement", async () => {
    const f = await setupFixture();

    // Score-entry progress BEFORE adding student2's English score: Math 4/4 (complete), English 1/2 (in_progress)
    const progress = await f.admin.query(obs.getScoreEntryCompletionProgress, {
      schoolId: f.ids.schoolId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      classId: f.ids.gradedClassId,
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(progress.status).toBe("available");
    expect(progress.isDone).toBe(true);
    expect(progress.summary.pageIncompleteCount).toBe(1);
    const mathRow = progress.page.find((r) => r.subjectId === f.ids.mathId);
    const engRow = progress.page.find((r) => r.subjectId === f.ids.engId);
    expect(mathRow).toMatchObject({
      expectedStudentCount: 4,
      recordedScoreCount: 4,
      missingScoreCount: 0,
      completionPercent: 100,
      status: "complete",
      teacherNames: ["Mr. Bello"],
    });
    expect(engRow).toMatchObject({
      expectedStudentCount: 2,
      recordedScoreCount: 1,
      missingScoreCount: 1,
      completionPercent: 50,
      status: "in_progress",
    });

    // Release graded + narrative & open one graded report
    await f.certifyAndReleaseGraded();
    await f.issueNarrativeReport();
    await f.parent1.mutation(portalViews.recordResultView, {
      schoolId: f.ids.schoolId,
      studentId: f.ids.student1Id,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      reportKind: "graded",
      trigger: "dwell",
    });

    const closeout = await f.admin.query(obs.getSchoolResultCloseoutSummary, {
      schoolId: f.ids.schoolId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    });
    expect(closeout.status).toBe("available");
    expect(closeout.totals).toMatchObject({
      classCount: 2,
      studentCount: 5,
      certifiedCount: 4, // 3 graded + 1 narrative
      releasedCount: 4,
      excludedCount: 1,
      parentOpenedCount: 1,
      openRatePercent: 25,
    });

    // Portal reachability summary:
    // student1: linked + email + active portal (reachable)
    // student2: linked + active portal, no deliverable email (reachable)
    // student3: no family (unreachable)
    // student4: linked + deliverable email, placeholder authId (reachable by email, NOT active portal)
    // student5: linked + email + active portal (reachable)
    const reach = await f.admin.query(obs.getPortalReachabilitySummary, {
      schoolId: f.ids.schoolId,
    });
    expect(reach).toMatchObject({
      status: "available",
      totalStudents: 5,
      withLinkedParent: 4,
      withDeliverableEmail: 3,
      withActivePortalAccount: 3,
      unreachableCount: 1,
    });
    expect(reach.byClass).toHaveLength(2);

    // Cross-tenant admin & parent are denied
    await expect(
      f.otherAdmin.query(obs.getSchoolResultCloseoutSummary, {
        schoolId: f.ids.schoolId,
        sessionId: f.ids.sessionId,
        termId: f.ids.termId,
      }),
    ).rejects.toThrow();
    await expect(
      f.parent1.query(obs.getPortalReachabilitySummary, {
        schoolId: f.ids.schoolId,
      }),
    ).rejects.toThrow();
  }, 30_000);

  it("enforces review-hardened semantics for selections, teacher scoping, cooldown fail-closed, placements, unprovisioned personId parents, and archived students", async () => {
    const f = await setupFixture();
    const teacher = f.t.withIdentity(identity("teacher-1"));

    // S1: Add an unselected elective, an active umbrella subject, a classSubject on the narrative class,
    // and a new student with NO explicit selections (falls back to all class subjects).
    const extra = await f.t.run(async (ctx) => {
      const electiveId = await ctx.db.insert("subjects", {
        ...stamp,
        schoolId: f.ids.schoolId,
        name: "French",
        code: "FRN",
      });
      const umbrellaId = await ctx.db.insert("subjects", {
        ...stamp,
        schoolId: f.ids.schoolId,
        name: "Combined Science",
        code: "SCI",
      });
      await ctx.db.insert("classSubjects", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        subjectId: electiveId,
      });
      await ctx.db.insert("classSubjects", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        subjectId: umbrellaId,
      });
      await ctx.db.insert("classSubjects", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.narrativeClassId,
        subjectId: f.ids.mathId,
      });
      await ctx.db.insert("classSubjectAggregations", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        umbrellaSubjectId: umbrellaId,
        strategy: "fixed_contribution",
        reportDisplayMode: "umbrella_only",
        isActive: true,
        updatedBy: f.ids.adminId,
      });

      // S2: Give teacher-1 a permission-managed membership with ONLY academic.assessments.enter
      const teacherRoleId = await ctx.db.insert("roleTemplates", {
        ...stamp,
        code: "subject_teacher",
        name: "Subject Teacher",
        description: "Scores only",
        scope: "branch",
        schoolId: f.ids.schoolId,
        capabilities: ["academic.assessments.enter"],
        isSystem: false,
      });
      const teacherPersonId = await ctx.db.insert("persons", {
        ...stamp,
        authTokenIdentifier: identity("teacher-1").tokenIdentifier,
        email: "bello@oakridge.test",
        name: "Mr. Bello",
        status: "active",
      });
      const teacherMembershipId = await ctx.db.insert("branchMemberships", {
        personId: teacherPersonId,
        schoolId: f.ids.schoolId,
        legacyUserId: f.ids.teacherId,
        status: "active",
        isDefaultBranch: true,
        permissionsManagedAt: 1,
        joinedAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("membershipRoleAssignments", {
        membershipId: teacherMembershipId,
        roleTemplateId: teacherRoleId,
        assignedAt: 1,
      });
      await ctx.db.patch(f.ids.teacherId, {
        personId: teacherPersonId,
      });

      // S7: Unprovisioned parent with personId set but NO authTokenIdentifier and NO deliverable email
      const unprovPersonId = await ctx.db.insert("persons", {
        ...stamp,
        email: "unprov@oakridge.local",
        name: "Unprovisioned Parent",
        status: "active",
      });
      const unprovParentId = await ctx.db.insert("users", {
        ...stamp,
        schoolId: f.ids.schoolId,
        authId: "parent:unprov-1",
        personId: unprovPersonId,
        name: "Unprovisioned Parent",
        email: "unprov@oakridge.local",
        role: "parent",
      });
      const unprovFamilyId = await ctx.db.insert("families", {
        ...stamp,
        schoolId: f.ids.schoolId,
        name: "Unprov Family",
        createdBy: f.ids.adminId,
        updatedBy: f.ids.adminId,
      });
      await ctx.db.insert("familyMembers", {
        ...stamp,
        schoolId: f.ids.schoolId,
        familyId: unprovFamilyId,
        parentUserId: unprovParentId,
        relationship: "Father",
        isPrimaryContact: true,
        createdBy: f.ids.adminId,
        updatedBy: f.ids.adminId,
      });
      const student6UserId = await ctx.db.insert("users", {
        ...stamp,
        schoolId: f.ids.schoolId,
        authId: "student:6",
        name: "No-Selection Student",
        email: "s6@oakridge.local",
        role: "student",
      });
      // Student 6 in gradedClassId with NO explicit selections -> expected in Math, English, AND French
      const student6Id = await ctx.db.insert("students", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        userId: student6UserId,
        familyId: unprovFamilyId,
        admissionNumber: "OAK-006",
      });

      // S5: Promote student3 into a new class in the active session -> must NOT be double-counted in gradedClassId
      const targetClassId = await ctx.db.insert("classes", {
        ...stamp,
        schoolId: f.ids.schoolId,
        name: "JSS 1B",
        level: "Junior",
      });
    const promoId = await ctx.db.insert("studentPromotions", {
        schoolId: f.ids.schoolId,
        studentId: f.ids.student3Id,
        fromClassId: f.ids.gradedClassId,
        toClassId: targetClassId,
        fromSessionId: f.ids.sessionId,
        toSessionId: f.ids.sessionId,
        subjectEnrollmentMode: "none",
        subjectEnrollmentCount: 0,
        batchKey: "move-1",
        createdAt: 10,
        createdBy: f.ids.adminId,
      });

      return { electiveId, umbrellaId, student6Id, targetClassId, promoId };
    });

    // S1: Admin sees Math, English, French (NOT umbrella SCI, NOT narrative class)
    // Active students in gradedClassId = student1, student2, student4, student6 (student3 moved to JSS 1B) = 4
    // student1, student2, student4 have explicit selections; student6 has NONE (falls back to all 3 subjects)
    const adminProgress = await f.admin.query(obs.getScoreEntryCompletionProgress, {
      schoolId: f.ids.schoolId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(adminProgress.page.some((r) => r.classId === f.ids.narrativeClassId)).toBe(false);
    expect(adminProgress.page.some((r) => r.subjectId === extra.umbrellaId)).toBe(false);
    const frenchRow = adminProgress.page.find((r) => r.subjectId === extra.electiveId);
    const engRow = adminProgress.page.find((r) => r.subjectId === f.ids.engId);
    const mathRow = adminProgress.page.find((r) => r.subjectId === f.ids.mathId);
    expect(frenchRow?.expectedStudentCount).toBe(1); // Only student6 (no explicit selections)
    expect(engRow?.expectedStudentCount).toBe(3); // student1, student2, student6
    expect(mathRow?.expectedStudentCount).toBe(4); // student1, student2, student4, student6 (student3 moved)

    // S2: Teacher with only academic.assessments.enter sees ONLY assigned Math row
    const teacherProgress = await teacher.query(obs.getScoreEntryCompletionProgress, {
      schoolId: f.ids.schoolId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(teacherProgress.page).toHaveLength(1);
    expect(teacherProgress.page[0]?.subjectId).toBe(f.ids.mathId);

    // A form teacher can open offered sheets without a subject assignment.
    await f.t.run((ctx) => ctx.db.patch(f.ids.gradedClassId, { formTeacherId: f.ids.teacherId }));
    const formTeacherScope = { schoolId: f.ids.schoolId, sessionId: f.ids.sessionId, termId: f.ids.termId };
    const englishSheet = await teacher.query(api.functions.academic.assessmentRecords.getExamEntrySheet, {
      ...formTeacherScope, classId: f.ids.gradedClassId, subjectId: f.ids.engId,
    });
    expect(englishSheet.roster.length).toBeGreaterThan(0);
    const formTeacherProgress = await teacher.query(obs.getScoreEntryCompletionProgress, {
      ...formTeacherScope, paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(formTeacherProgress.page.map((row) => row.subjectId)).toEqual([
      f.ids.mathId, f.ids.engId, extra.electiveId,
    ]);

    // S5: Closeout summary does not double-count promoted student3 across JSS 1A and JSS 1B
    const closeout = await f.admin.query(obs.getSchoolResultCloseoutSummary, {
      schoolId: f.ids.schoolId,
      sessionId: f.ids.sessionId,
      termId: f.ids.termId,
    });
    expect(closeout.status).toBe("available");
    expect(closeout.totals.studentCount).toBe(6);
    expect(closeout.classes.find((c) => c.classId === f.ids.gradedClassId)?.studentCount).toBe(4);
    expect(closeout.classes.find((c) => c.classId === extra.targetClassId)?.studentCount).toBe(1);

    // S7: Unprovisioned personId parent (no authTokenIdentifier, no deliverable email) is NOT active/reachable
    const reach = await f.admin.query(obs.getPortalReachabilitySummary, {
      schoolId: f.ids.schoolId,
    });
    expect(reach).toMatchObject({
      status: "available",
      totalStudents: 6,
      withLinkedParent: 5,
      withDeliverableEmail: 3,
      withActivePortalAccount: 3,
      unreachableCount: 2, // student3 (no family) + student6 (unprovisioned personId parent)
    });

    // S5 (historical): A graduated student in a past inactive session is included in historical studentCount
    const hist = await f.t.run(async (ctx) => {
      const oldSessionId = await ctx.db.insert("academicSessions", {
        ...stamp,
        schoolId: f.ids.schoolId,
        name: "2025/2026",
        startDate: Date.parse("2025-09-01T00:00:00Z"),
        endDate: Date.parse("2026-07-31T00:00:00Z"),
        isActive: false,
      });
      const oldTermId = await ctx.db.insert("academicTerms", {
        ...stamp,
        schoolId: f.ids.schoolId,
        sessionId: oldSessionId,
        name: "Third Term",
        startDate: Date.parse("2026-04-01T00:00:00Z"),
        endDate: Date.parse("2026-07-31T00:00:00Z"),
        isActive: false,
      });
      const gradUserId = await ctx.db.insert("users", {
        ...stamp,
        schoolId: f.ids.schoolId,
        authId: "student:grad-1",
        name: "Graduated Alumni",
        email: "alumni@oakridge.local",
        role: "student",
      });
      const gradStudentId = await ctx.db.insert("students", {
        ...stamp,
        schoolId: f.ids.schoolId,
        classId: f.ids.gradedClassId,
        userId: gradUserId,
        admissionNumber: "OAK-OLD-1",
        enrollmentStatus: "graduated",
        graduatingSessionId: oldSessionId,
        graduatingClassId: f.ids.gradedClassId,
      });
      await ctx.db.insert("studentGraduations", {
        schoolId: f.ids.schoolId,
        studentId: gradStudentId,
        classId: f.ids.gradedClassId,
        sessionId: oldSessionId,
        graduationDate: Date.parse("2026-07-20T00:00:00Z"),
        createdAt: 1,
        createdBy: f.ids.adminId,
      });
      return { oldSessionId, oldTermId };
    });
    const histCloseout = await f.admin.query(obs.getSchoolResultCloseoutSummary, {
      schoolId: f.ids.schoolId,
      sessionId: hist.oldSessionId,
      termId: hist.oldTermId,
    });
    expect(histCloseout.status).toBe("available");
    expect(histCloseout.classes.find((c) => c.classId === f.ids.gradedClassId)?.studentCount).toBe(1);

    // S3 & S9: On a clean released class, omitting `now` fails closed into cooldown,
    // and archiving a student after release marks them non-remindable.
    const f2 = await setupFixture();
    await f2.certifyAndReleaseGraded();
    await f2.admin.mutation(obs.sendResultReminders, {
      schoolId: f2.ids.schoolId,
      classId: f2.ids.gradedClassId,
      sessionId: f2.ids.sessionId,
      termId: f2.ids.termId,
      studentIds: [f2.ids.student1Id],
      idempotencyKey: "rem-failclosed-1",
    });
    const engNoNow = await f2.admin.query(obs.getClassResultEngagement, {
      schoolId: f2.ids.schoolId,
      classId: f2.ids.gradedClassId,
      sessionId: f2.ids.sessionId,
      termId: f2.ids.termId,
    });
    expect(engNoNow.rows.find((r) => r.studentId === f2.ids.student1Id)).toMatchObject({
      canRemind: false,
      remindBlockedReason: "cooldown",
    });

    // S9: Archive student2 after release -> excluded from reminder eligibility
    await f2.t.run((ctx) => ctx.db.patch(f2.ids.student2Id, { isArchived: true }));
    const engArchived = await f2.admin.query(obs.getClassResultEngagement, {
      schoolId: f2.ids.schoolId,
      classId: f2.ids.gradedClassId,
      sessionId: f2.ids.sessionId,
      termId: f2.ids.termId,
      now: Date.now(),
    });
    expect(engArchived.rows.find((r) => r.studentId === f2.ids.student2Id)).toMatchObject({
      canRemind: false,
      remindBlockedReason: "excluded",
    });
  }, 30_000);
});
