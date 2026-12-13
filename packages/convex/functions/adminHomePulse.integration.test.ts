declare global {
  interface ImportMeta {
    glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  }
}

import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import {
  seedReviewedTenantOperator,
  seedReviewedTenantOperatorWithCapabilities,
} from "./academic/__tests__/securityFixtures";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"])).map(([path, load]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    load,
  ]),
);

const { getAdminHomeSummary } = api.functions.adminHome;
const { getSchoolCommsHealth } = api.functions.academic.comms;
const identity = (subject: string) => ({ subject, tokenIdentifier: `test|${subject}` });
const stamp = { createdAt: 100, updatedAt: 100 };

function makeReportSnapshot(args: {
  studentId: Id<"students">;
  classId: Id<"classes">;
  averageScore: number | null;
}) {
  return {
    schoolName: "North Academy",
    schoolLogoUrl: null,
    sessionName: "2026/2027",
    termName: "First Term",
    classId: args.classId,
    className: "JSS 1A",
    generatedAt: 200,
    assessmentConfig: {
      ca1Max: 20,
      ca2Max: 10,
      ca3Max: 10,
      examMax: 60,
    },
    resultCalculationMode: "standalone" as const,
    student: {
      _id: args.studentId,
      name: "Test Student",
      displayName: "Test Student",
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "ADM-1",
      gender: null,
      dateOfBirth: null,
      guardianName: null,
      guardianPhone: null,
      address: null,
      houseName: null,
      nextTermBegins: null,
      photoUrl: null,
    },
    summary: {
      totalSubjects: args.averageScore === null ? 0 : 1,
      recordedSubjects: args.averageScore === null ? 0 : 1,
      pendingSubjects: 0,
      averageScore: args.averageScore,
      totalScore: args.averageScore ?? 0,
    },
    results: [],
    extras: [],
    classTeacherName: null,
    classTeacherComment: null,
    headTeacherComment: null,
  };
}

async function setupPulseFixture({ additionalReleasedStudents = 0, gradedComment = "" } = {}) {
  const t = convexTest({ schema, modules, transactionLimits: { bytesRead: 6 * 1024 * 1024 } });
  const now = Date.parse("2026-10-15T12:00:00Z"); // 2026-10-15 in Africa/Lagos
  const dateKey = "2026-10-15";

  const ids = await t.run(async (ctx) => {
    const features = { admissions: true, billing: true, curriculum: true, knowledgeLibrary: true };
    const schoolId = await ctx.db.insert("schools", {
      ...stamp,
      name: "North Academy",
      slug: "north-academy",
      status: "active",
      timezone: "Africa/Lagos",
      features,
    });
    const siblingSchoolId = await ctx.db.insert("schools", {
      ...stamp,
      name: "South Academy",
      slug: "south-academy",
      status: "active",
      timezone: "Africa/Lagos",
    });

    const owner = await seedReviewedTenantOperator(
      ctx,
      [schoolId, siblingSchoolId],
      identity("owner").tokenIdentifier,
    );
    const ownerUserId = owner.memberships[0].userId;

    const groupId = await ctx.db.insert("schoolGroups", {
      ...stamp,
      name: "Academy Group",
      slug: "academy-group",
      proprietorPersonId: owner.personId,
      status: "active",
      studentTransfersEnabled: true,
    });
    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId,
      linkedAt: 100,
      isHeadquarters: true,
    });
    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId: siblingSchoolId,
      linkedAt: 100,
      isHeadquarters: false,
    });

    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("finance").tokenIdentifier,
      ["finance.reports.view"],
    );
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("academic").tokenIdentifier,
      ["academic.classes.manage", "academic.report_cards.preview", "comms.outbox.view"],
    );
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("classes-only").tokenIdentifier,
      ["academic.classes.manage"],
    );
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("publish-only").tokenIdentifier,
      ["academic.report_cards.publish_final"],
    );
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("teacher-preview").tokenIdentifier,
      ["academic.report_cards.preview"],
      { role: "teacher" },
    );
    const delegatedAuditor = await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("auditor").tokenIdentifier,
      ["audit.branch.view"],
    );
    await ctx.db.patch(delegatedAuditor.memberships[0].membershipId, {
      auditModules: ["finance"],
    });
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [schoolId],
      identity("restricted").tokenIdentifier,
      ["settings.general.view"],
    );
    await seedReviewedTenantOperatorWithCapabilities(
      ctx,
      [siblingSchoolId],
      identity("sibling-only").tokenIdentifier,
      ["comms.outbox.view", "academic.report_cards.preview"],
    );

    const sessionId = await ctx.db.insert("academicSessions", {
      ...stamp,
      schoolId,
      name: "2026/2027",
      startDate: 100,
      endDate: 2000,
      isActive: true,
    });
    const termId = await ctx.db.insert("academicTerms", {
      ...stamp,
      schoolId,
      sessionId,
      name: "First Term",
      startDate: 100,
      endDate: 1000,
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
    const unreleasedClassId = await ctx.db.insert("classes", {
      ...stamp,
      schoolId,
      name: "JSS 2A",
      level: "Junior",
    });
    await ctx.db.insert("classSessionReportModes", {
      schoolId,
      classId: narrativeClassId,
      sessionId,
      mode: "narrative",
      updatedAt: 100,
      updatedBy: ownerUserId,
    });

    const parentUserId = await ctx.db.insert("users", {
      ...stamp,
      schoolId,
      authId: "parent-1",
      authTokenIdentifier: identity("parent-1").tokenIdentifier,
      name: "Mrs. Okafor",
      email: "okafor@family.test",
      role: "parent",
    });

    async function addStudent(name: string, classId: Id<"classes">, code: string) {
      const userId = await ctx.db.insert("users", {
        ...stamp,
        schoolId,
        authId: `student-${code}`,
        name,
        email: `${code}@north.local`,
        role: "student",
      });
      const studentId = await ctx.db.insert("students", {
        ...stamp,
        schoolId,
        classId,
        userId,
        admissionNumber: code,
      });
      return { userId, studentId };
    }

    const s1 = await addStudent("Ada Okafor", gradedClassId, "STU-1");
    const s2 = await addStudent("Bola Ade", gradedClassId, "STU-2");
    const s3 = await addStudent("Chidi Obi", gradedClassId, "STU-3");
    const s4 = await addStudent("Dami Bello", narrativeClassId, "STU-4");

    // Invoices: NGN expected 400.00 (40000 minor), collected 100.00 (10000 minor) -> 25%
    await ctx.db.insert("studentInvoices", {
      ...stamp,
      schoolId,
      classId: gradedClassId,
      studentId: s1.studentId,
      sessionId,
      termId,
      invoiceNumber: "INV-1",
      feePlanNameSnapshot: "Tuition",
      currency: "NGN",
      lineItems: [],
      installmentSchedule: [],
      subtotal: 400,
      totalAmount: 400,
      discountAmount: 0,
      waiverAmount: 0,
      amountPaid: 100,
      balanceDue: 300,
      status: "partially_paid",
      dueDate: 900,
      issuedAt: 100,
      issuedBy: ownerUserId,
    });

    // Graded release with 2 published reports (average 80 and 71 -> 75.5), 1 manual hold (s3),
    // 1 individually-released manual exclusion (s2, must NOT count as held), and 1 policy exclusion (must NOT count as held)
    const card1Id = await ctx.db.insert("issuedReportCards", {
      schoolId,
      studentId: s1.studentId,
      sessionId,
      termId,
      classId: gradedClassId,
      issuedAt: 200,
      issuedBy: ownerUserId,
      report: makeReportSnapshot({
        studentId: s1.studentId,
        classId: gradedClassId,
        averageScore: 80,
      }),
    });
    const card2Id = await ctx.db.insert("issuedReportCards", {
      schoolId,
      studentId: s2.studentId,
      sessionId,
      termId,
      classId: gradedClassId,
      issuedAt: 200,
      issuedBy: ownerUserId,
      report: makeReportSnapshot({
        studentId: s2.studentId,
        classId: gradedClassId,
        averageScore: 71,
      }),
    });
    const pubId = await ctx.db.insert("classResultPublications", {
      schoolId,
      sessionId,
      termId,
      classId: gradedClassId,
      releasedAt: 300,
      releasedBy: ownerUserId,
      reviewKey: "rev-1",
      eligibleCount: 3 + additionalReleasedStudents,
      certifiedCount: 2 + additionalReleasedStudents,
      excludedCount: 1,
      status: "released",
    });
    for (let index = 0; index < additionalReleasedStudents; index++) {
      const { studentId } = await addStudent(`Additional student ${index}`, gradedClassId, `EXTRA-${index}`);
      const issuedReportCardId = await ctx.db.insert("issuedReportCards", {
        schoolId, studentId, sessionId, termId, classId: gradedClassId, issuedAt: 200, issuedBy: ownerUserId,
        report: {
          ...makeReportSnapshot({ studentId, classId: gradedClassId, averageScore: 80 }),
          classTeacherComment: gradedComment || null,
        },
      });
      await ctx.db.insert("classResultPublicationStudents", {
        schoolId, publicationId: pubId, studentId, sessionId, termId, classId: gradedClassId, releasedAt: 300, issuedReportCardId,
      });
    }
    await ctx.db.insert("classResultPublicationStudents", {
      schoolId,
      publicationId: pubId,
      studentId: s1.studentId,
      sessionId,
      termId,
      classId: gradedClassId,
      releasedAt: 300,
      issuedReportCardId: card1Id,
    });
    const clearedExclusionId = await ctx.db.insert("classResultExclusions", {
      schoolId,
      sessionId,
      termId,
      classId: gradedClassId,
      studentId: s2.studentId,
      reason: "Paid late",
      source: "manual",
      approvedBy: ownerUserId,
      approvedAt: 250,
    });
    await ctx.db.insert("classResultPublicationStudents", {
      schoolId,
      publicationId: pubId,
      studentId: s2.studentId,
      sessionId,
      termId,
      classId: gradedClassId,
      releasedAt: 350,
      issuedReportCardId: card2Id,
      individualRelease: {
        exclusionId: clearedExclusionId,
        releasedBy: ownerUserId,
        reason: "Cleared balance",
        notifyFamily: true,
      },
    });
    // Active manual hold on s3 (still held!)
    await ctx.db.insert("classResultExclusions", {
      schoolId,
      sessionId,
      termId,
      classId: gradedClassId,
      studentId: s3.studentId,
      reason: "Outstanding fee balance",
      source: "manual",
      approvedBy: ownerUserId,
      approvedAt: 250,
    });
    // Policy exclusion on s3 in unreleased class (must NOT count as manual finance hold)
    await ctx.db.insert("classResultExclusions", {
      schoolId,
      sessionId,
      termId,
      classId: unreleasedClassId,
      studentId: s3.studentId,
      reason: "Archived before term",
      source: "archived_before_term",
      policyVersion: 1,
      publicationId: pubId,
      frozenAt: 300,
      archivedAt: 50,
      archivedBy: ownerUserId,
      archivedUserId: s3.userId,
      termStartDate: 100,
    });

    // Narrative issued report for s4
    await ctx.db.insert("issuedNarrativeReports", {
      schoolId,
      classId: narrativeClassId,
      studentId: s4.studentId,
      sessionId,
      termId,
      issuedAt: 320,
      issuedBy: ownerUserId,
      snapshot: {
        schoolName: "North Academy",
        studentName: "Dami Bello",
        admissionNumber: "STU-4",
        className: "Nursery 1",
        sessionName: "2026/2027",
        termName: "First Term",
        subjects: [],
      },
    });

    // Result view receipts: parent opened s1 (counts!), student-only opened s2 (must NOT count as parent open!)
    // Total released across graded (2) + narrative (1) = 3; parent opened = 1 -> 33%
    await ctx.db.insert("resultViewReceipts", {
      schoolId,
      sessionId,
      termId,
      classId: gradedClassId,
      studentId: s1.studentId,
      viewerUserId: parentUserId,
      viewerRole: "parent",
      reportKind: "graded",
      firstViewedAt: 400,
      lastViewedAt: 400,
      viewCount: 1,
      printCount: 0,
    });
    await ctx.db.insert("resultViewReceipts", {
      schoolId,
      sessionId,
      termId,
      classId: gradedClassId,
      studentId: s2.studentId,
      viewerUserId: s2.userId,
      viewerRole: "student",
      reportKind: "graded",
      firstViewedAt: 410,
      lastViewedAt: 410,
      viewCount: 1,
      printCount: 0,
    });

    // Decision queue items:
    // 1. Profile correction request (pending "requested" + already "applied" ignored)
    const correctionId = await ctx.db.insert("profileCorrectionRequests", {
      schoolId,
      requesterUserId: parentUserId,
      requesterAuthId: "parent-1",
      requestKey: "corr-req-1",
      reason: "Spelling fix",
      requestedScope: { parentFields: ["firstName"], childFields: [] },
      state: "requested",
      revision: 1,
      draftRevision: 1,
      createdAt: 500,
      updatedAt: 500,
    });
    await ctx.db.insert("profileCorrectionRequests", {
      schoolId,
      requesterUserId: parentUserId,
      requesterAuthId: "parent-1",
      requestKey: "corr-req-2",
      reason: "Old applied",
      requestedScope: { parentFields: ["phone"], childFields: [] },
      state: "applied",
      revision: 2,
      draftRevision: 2,
      createdAt: 450,
      updatedAt: 450,
    });

    // 2. Student transfers: 1 outgoing initiated + 1 incoming source_released + 1 completed (ignored)
    const outgoingTransferId = await ctx.db.insert("studentTransfers", {
      groupId,
      sourceSchoolId: schoolId,
      destinationSchoolId: siblingSchoolId,
      studentId: s1.studentId,
      studentName: "Ada Okafor",
      guardianConsentRecorded: true,
      guardianConsentMethod: "written",
      status: "initiated",
      createdAt: 510,
      updatedAt: 510,
    });
    const incomingTransferId = await ctx.db.insert("studentTransfers", {
      groupId,
      sourceSchoolId: siblingSchoolId,
      destinationSchoolId: schoolId,
      studentId: s2.studentId,
      studentName: "Transfer Student",
      guardianConsentRecorded: true,
      guardianConsentMethod: "written",
      status: "source_released",
      createdAt: 520,
      updatedAt: 520,
    });
    await ctx.db.insert("studentTransfers", {
      groupId,
      sourceSchoolId: schoolId,
      destinationSchoolId: siblingSchoolId,
      studentId: s3.studentId,
      studentName: "Done Transfer",
      guardianConsentRecorded: true,
      guardianConsentMethod: "written",
      status: "completed",
      createdAt: 400,
      updatedAt: 400,
    });

    // 3. Audit alerts: 1 untargeted tier1_critical (academic module) + 1 dismissed (ignored)
    const auditEventId = await ctx.db.insert("auditEvents", {
      eventId: "evt-1",
      schoolId,
      actorKind: "user",
      actorEmailSnapshot: "owner@north.test",
      module: "academic",
      action: "result_release.revoke",
      targetType: "classResultPublications",
      targetId: String(pubId),
      outcome: "success",
      safeSummary: "Revoked a test release",
      correlationId: "corr-1",
      retentionClass: "operational_7yr",
      timestamp: 530,
      createdAt: 530,
    });
    const leadershipAlertId = await ctx.db.insert("auditAlerts", {
      alertId: "alert-1",
      schoolId,
      eventId: auditEventId,
      tier: "tier1_critical",
      title: "Critical Security Event: result_release.revoke",
      message: "Revoked release requires leadership review",
      isDismissed: false,
      createdAt: 530,
    });
    await ctx.db.insert("auditAlerts", {
      alertId: "alert-2",
      schoolId,
      eventId: auditEventId,
      tier: "tier2_warn",
      title: "Dismissed notice",
      message: "Already handled",
      isDismissed: true,
      createdAt: 525,
    });

    // 4. Usage exception requests: 1 pending + 1 already decided (ignored)
    const rate = {
      currency: "NGN",
      perStudentMinor: 0,
      setupMinor: 0,
      minimumMinor: 0,
      discountBps: 0,
      bands: [],
      cadence: "termly" as const,
      proration: "daily" as const,
    };
    const rateVersionId = await ctx.db.insert("commercialRateVersions", {
      code: "test",
      name: "Test",
      version: 1,
      effectiveFrom: now - 10 * 86_400_000,
      rate,
      createdAt: 100,
    });
    const entitlement = {
      allowances: [{ meterType: "ai_tokens" as const, baseUnits: 10_000, graceUnits: 0 }],
      warningPercent: 75,
      criticalPercent: 90,
      hardStopPercent: 100,
      maxFileSizeBytes: 1_000_000,
      maxPagesPerOperation: 20,
      profiles: [],
    };
    const entitlementVersionId = await ctx.db.insert("usageEntitlementVersions", {
      code: "test",
      name: "Test",
      version: 1,
      effectiveFrom: now - 10 * 86_400_000,
      entitlement,
      createdAt: 100,
    });
    const contractId = await ctx.db.insert("commercialContracts", {
      schoolId,
      rateVersionId,
      rate,
      code: "test",
      version: 1,
      effectiveFrom: now - 10 * 86_400_000,
      effectiveTo: now + 30 * 86_400_000,
      setupHandling: "waived",
      setupReason: "test",
      createdAt: 100,
    });
    const cycleId = await ctx.db.insert("usageCycles", {
      schoolId,
      contractId,
      entitlementVersionId,
      code: "2026-10",
      version: 1,
      startAt: now - 5 * 86_400_000,
      endAt: now + 25 * 86_400_000,
      entitlement,
      status: "active",
      createdAt: 100,
    });
    const pendingUsageExceptionId = await ctx.db.insert("usageExceptionRequests", {
      schoolId,
      cycleId,
      meterType: "ai_tokens",
      units: 5000,
      reason: "Exam week burst",
      requestedAt: 540,
    });
    const decidedUsageExceptionId = await ctx.db.insert("usageExceptionRequests", {
      schoolId,
      cycleId,
      meterType: "ocr_pages",
      units: 100,
      reason: "Already approved",
      requestedAt: 500,
    });
    await ctx.db.insert("usageExceptionDecisions", {
      requestId: decidedUsageExceptionId,
      outcome: "approved",
      reason: "Approved",
      createdAt: 505,
    });

    // 5. Comms campaigns:
    // - 1 recent completed_with_errors (inside 14d window): failedCount=2, skippedNoEmailCount=1
    // - 1 recent paused_quota (inside 14d window): pausedCount=3, skippedNoEmailCount=2
    // - 1 old failed campaign (20 days ago, outside 14d window -> excluded when `now` is passed!)
    const failedCampaignId = await ctx.db.insert("commsCampaigns", {
      schoolId,
      audienceKind: "parents",
      triggerKind: "result_reminder",
      status: "completed_with_errors",
      scheduledFor: now - 2 * 86_400_000,
      fromDisplayName: "North Academy",
      templateKey: "result_reminder",
      subject: "Quick reminder: report card available",
      templateDataJson: "{}",
      totalRecipients: 5,
      sentCount: 3,
      failedCount: 2,
      pausedCount: 0,
      skippedNoEmailCount: 1,
      lastErrorCode: "provider_5xx",
      createdBy: ownerUserId,
      createdAt: now - 2 * 86_400_000,
      updatedAt: now - 1 * 86_400_000,
    });
    const pausedCampaignId = await ctx.db.insert("commsCampaigns", {
      schoolId,
      audienceKind: "parents",
      triggerKind: "result_release",
      status: "paused_quota",
      scheduledFor: now - 3 * 86_400_000,
      fromDisplayName: "North Academy",
      templateKey: "result_release",
      subject: "Term results released",
      templateDataJson: "{}",
      totalRecipients: 3,
      sentCount: 0,
      failedCount: 0,
      pausedCount: 3,
      skippedNoEmailCount: 2,
      createdBy: ownerUserId,
      createdAt: now - 3 * 86_400_000,
      updatedAt: now - 3 * 86_400_000,
    });
    // Newer completed campaign with only skippedNoEmailCount=1 -> adds to skippedRecipientCount
    // but must NOT overwrite the more urgent completed_with_errors latestIssue!
    const completedSkippedCampaignId = await ctx.db.insert("commsCampaigns", {
      schoolId,
      audienceKind: "parents",
      triggerKind: "calendar_event",
      status: "completed",
      scheduledFor: now - 12 * 3_600_000,
      fromDisplayName: "North Academy",
      templateKey: "calendar_event",
      subject: "PTA meeting",
      templateDataJson: "{}",
      totalRecipients: 4,
      sentCount: 4,
      failedCount: 0,
      pausedCount: 0,
      skippedNoEmailCount: 1,
      createdBy: ownerUserId,
      createdAt: now - 12 * 3_600_000,
      updatedAt: now - 12 * 3_600_000,
    });
    // Newer cancelled campaign with residual failedCount/skippedNoEmailCount -> must NOT inflate counts or latestIssue!
    const cancelledCampaignId = await ctx.db.insert("commsCampaigns", {
      schoolId,
      audienceKind: "parents",
      triggerKind: "broadcast",
      status: "cancelled",
      scheduledFor: now - 6 * 3_600_000,
      fromDisplayName: "North Academy",
      templateKey: "broadcast",
      subject: "Cancelled broadcast",
      templateDataJson: "{}",
      totalRecipients: 5,
      sentCount: 0,
      failedCount: 3,
      pausedCount: 0,
      skippedNoEmailCount: 2,
      createdBy: ownerUserId,
      createdAt: now - 6 * 3_600_000,
      updatedAt: now - 6 * 3_600_000,
    });
    await ctx.db.insert("commsCampaigns", {
      schoolId,
      audienceKind: "parents",
      triggerKind: "broadcast",
      status: "completed_with_errors",
      scheduledFor: now - 20 * 86_400_000,
      fromDisplayName: "North Academy",
      templateKey: "broadcast",
      subject: "Old campaign outside window",
      templateDataJson: "{}",
      totalRecipients: 10,
      sentCount: 5,
      failedCount: 5,
      pausedCount: 0,
      skippedNoEmailCount: 4,
      createdBy: ownerUserId,
      createdAt: now - 20 * 86_400_000,
      updatedAt: now - 20 * 86_400_000,
    });

    return {
      schoolId,
      siblingSchoolId,
      sessionId,
      termId,
      ownerUserId,
      s1: s1.studentId,
      s2: s2.studentId,
      correctionId,
      outgoingTransferId,
      incomingTransferId,
      leadershipAlertId,
      pendingUsageExceptionId,
      failedCampaignId,
      pausedCampaignId,
      completedSkippedCampaignId,
      cancelledCampaignId,
    };
  });

  const viewer = (subject: string) => t.withIdentity(identity(subject));
  return { t, now, dateKey, ...ids, viewer };
}

describe("Slice B: First Bell Home observability pulse & school comms health", () => {
  test("keeps the result hold count available when a published roster exceeds the closeout limit", async () => {
    const f = await setupPulseFixture({ additionalReleasedStudents: 199 });
    const home = await f.viewer("owner").query(getAdminHomeSummary, { schoolId: f.schoolId });
    expect(home.finance?.resultHoldCount).toBe(1);
    expect(home.academics).toMatchObject({
      publishedReportAverage: { status: "limit_reached" },
      closeoutPulse: { status: "limit_reached", parentOpenRatePercent: null },
    });
  });

  test("keeps holds available when 21 rosters of 191 each cross the school-wide cap", async () => {
    const f = await setupPulseFixture();
    const { schoolId, sessionId, termId, ownerUserId } = f;
    for (let c = 0; c < 21; c++) {
      await f.t.run(async (ctx) => {
        const classId = await ctx.db.insert("classes", {
          ...stamp, schoolId, name: `Graded class ${c}`, level: "Junior",
        });
        const publicationId = await ctx.db.insert("classResultPublications", {
          schoolId, classId, sessionId, termId, releasedAt: 300, releasedBy: ownerUserId,
          reviewKey: `review-${c}`, eligibleCount: 191, certifiedCount: 191, excludedCount: 0,
          status: "released",
        });
        for (let i = 0; i < 191; i++) {
          const code = `ROSTER-${c}-${i}`;
          const userId = await ctx.db.insert("users", {
            ...stamp, schoolId, authId: code, name: code, email: `${code}@north.local`, role: "student",
          });
          const studentId = await ctx.db.insert("students", {
            ...stamp, schoolId, classId, userId, admissionNumber: code,
          });
          const issuedReportCardId = await ctx.db.insert("issuedReportCards", {
            schoolId, studentId, sessionId, termId, classId, issuedAt: 200, issuedBy: ownerUserId,
            report: makeReportSnapshot({ studentId, classId, averageScore: 80 }),
          });
          await ctx.db.insert("classResultPublicationStudents", {
            schoolId, publicationId, studentId, sessionId, termId, classId, releasedAt: 300, issuedReportCardId,
          });
        }
      });
    }
    const home = await f.viewer("owner").query(getAdminHomeSummary, { schoolId });
    expect(home.finance?.resultHoldCount).toBe(1);
    expect(home.academics).toMatchObject({
      publishedReportAverage: { status: "limit_reached" },
      closeoutPulse: { status: "limit_reached", parentOpenRatePercent: null },
    });
  });

  test("stops reading narrative snapshots across classes at the shared byte budget", async () => {
    const f = await setupPulseFixture();
    const { schoolId, sessionId, termId, ownerUserId } = f;
    await f.t.run(async (ctx) => {
      const subjects = [];
      for (let i = 0; i < 14; i++) {
        const name = `Subject ${i}`;
        const subjectId = await ctx.db.insert("subjects", { ...stamp, schoolId, name, code: `SUB-${i}` });
        subjects.push({ subjectId, name, order: i, comment: "é".repeat(9_000) });
      }
      for (let c = 0; c < 3; c++) {
        const className = `Narrative class ${c}`;
        const classId = await ctx.db.insert("classes", { ...stamp, schoolId, name: className, level: "Early Years" });
        await ctx.db.insert("classSessionReportModes", {
          schoolId, classId, sessionId, mode: "narrative", updatedAt: 100, updatedBy: ownerUserId,
        });
        for (let i = 0; i < 10; i++) {
          const code = `NARRATIVE-${c}-${i}`;
          const userId = await ctx.db.insert("users", {
            ...stamp, schoolId, authId: code, name: code, email: `${code}@north.local`, role: "student",
          });
          const studentId = await ctx.db.insert("students", {
            ...stamp, schoolId, classId, userId, admissionNumber: code,
          });
          await ctx.db.insert("issuedNarrativeReports", {
            schoolId, classId, studentId, sessionId, termId, issuedAt: 320, issuedBy: ownerUserId,
            snapshot: {
              schoolName: "North Academy", studentName: code, admissionNumber: code, className,
              sessionName: "2026/2027", termName: "First Term", subjects,
            },
          });
        }
      }
    });
    const home = await f.viewer("owner").query(getAdminHomeSummary, { schoolId });
    expect(home.finance?.resultHoldCount).toBe(1);
    expect(home.academics).toMatchObject({
      publishedReportAverage: { status: "limit_reached", averageScore: null },
      closeoutPulse: { status: "limit_reached", parentOpenRatePercent: null },
    });
  });

  test("keeps closeout and holds available when graded snapshots reach the byte budget", async () => {
    const f = await setupPulseFixture({
      additionalReleasedStudents: 32,
      gradedComment: "a".repeat(240 * 1024),
    });
    const home = await f.viewer("owner").query(getAdminHomeSummary, { schoolId: f.schoolId });
    expect(home.finance?.resultHoldCount).toBe(1);
    expect(home.academics).toMatchObject({
      publishedReportAverage: { status: "limit_reached", averageScore: null, gradedReportCount: 0 },
      closeoutPulse: { status: "available", totalClasses: 3, releasedClasses: 2, parentOpenRatePercent: 3 },
    });
  });

  test("populates unified decisionQueue, finance collection rate & holds, academics pulse, honest gate attendance, and commsHealth with RBAC isolation", async () => {
    const f = await setupPulseFixture();

    // Before any Gate events today -> attendance must report honest no_gate_activity (never 0%)
    const ownerBeforeGate = await f.viewer("owner").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(ownerBeforeGate.attendance).toEqual({
      status: "no_gate_activity",
      source: "gate_daily",
      dateKey: f.dateKey,
      presentCount: 0,
      expectedCount: 4,
      ratePercent: null,
    });

    // Seed Gate attendance for 2 of 4 students on 2026-10-15 -> 50%
    await f.t.run(async (ctx) => {
      await ctx.db.insert("attendanceDaily", {
        schoolId: f.schoolId,
        studentId: f.s1,
        dateKey: f.dateKey,
        firstArrivalAt: f.now - 3_600_000,
      });
      await ctx.db.insert("attendanceDaily", {
        schoolId: f.schoolId,
        studentId: f.s2,
        dateKey: f.dateKey,
        firstArrivalAt: f.now - 3_500_000,
      });
    });

    const ownerHome = await f.viewer("owner").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });

    // Finance: 25% collection rate + 1 active manual result hold (cleared exclusion + policy exclusion ignored)
    expect(ownerHome.finance).toMatchObject({
      resultHoldCount: 1,
      collections: {
        status: "available",
        totals: [
          {
            currency: "NGN",
            expectedMinor: 40000,
            collectedMinor: 10000,
            unpaidMinor: 30000,
            collectionRatePercent: 25,
          },
        ],
      },
    });

    // Academics: publishedReportAverage (80 + 71) / 2 = 75.5 across 2 graded cards;
    // closeoutPulse: 2 of 3 classes released (graded + narrative), 1 of 3 released students parent-opened (33%)
    expect(ownerHome.academics).toMatchObject({
      publishedReportAverage: {
        status: "available",
        averageScore: 75.5,
        gradedReportCount: 2,
      },
      closeoutPulse: {
        status: "available",
        releasedClasses: 2,
        totalClasses: 3,
        parentOpenRatePercent: 33,
      },
    });

    // Gate attendance: 2 / 4 = 50%
    expect(ownerHome.attendance).toEqual({
      status: "available",
      source: "gate_daily",
      dateKey: f.dateKey,
      presentCount: 2,
      expectedCount: 4,
      ratePercent: 50,
    });

    // Comms health (14-day window excludes 20d-old campaign; cancelled campaign excluded from issue tallies;
    // urgent completed_with_errors stays latestIssue ahead of newer completed skipped-only campaign)
    expect(ownerHome.commsHealth).toEqual({
      status: "available",
      windowDays: 14,
      recentCampaignCount: 4,
      failedCampaignCount: 1,
      pausedQuotaCount: 1,
      failedDeliveryCount: 2,
      skippedRecipientCount: 4,
      latestIssue: {
        campaignId: f.failedCampaignId,
        subject: "Quick reminder: report card available",
        status: "completed_with_errors",
        updatedAt: f.now - 1 * 86_400_000,
      },
    });

    // Omitting `now` omits commsHealth (never mislabels lifetime campaigns as a 14-day window)
    const ownerNoNow = await f.viewer("owner").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
    });
    expect(ownerNoNow.commsHealth).toBeUndefined();

    // Expanded decisionQueue + queueCounts
    expect(ownerHome.queueCounts).toEqual({
      financeApprovals: 0,
      admissions: 0,
      profileCorrections: 1,
      studentTransfers: 2,
      leadershipAlerts: 1,
      usageExceptions: 1,
    });
    expect(ownerHome.decisionQueue).toEqual([
      expect.objectContaining({
        kind: "usage_exception",
        id: f.pendingUsageExceptionId,
        href: "/billing/usage",
      }),
      expect.objectContaining({
        kind: "leadership_alert",
        id: f.leadershipAlertId,
        href: "/admin/audit",
      }),
      expect.objectContaining({
        kind: "student_transfer",
        id: f.incomingTransferId,
        href: "/academic/students/transfers",
      }),
      expect.objectContaining({
        kind: "student_transfer",
        id: f.outgoingTransferId,
        href: "/academic/students/transfers",
      }),
      expect.objectContaining({
        kind: "profile_correction",
        id: f.correctionId,
        href: "/academic/students/profile-corrections",
      }),
    ]);

    // RBAC isolation checks:
    // 1. Finance-only sees finance + usage_exception only
    const financeHome = await f.viewer("finance").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(financeHome.finance?.resultHoldCount).toBe(1);
    expect(financeHome.academics).toBeUndefined();
    expect(financeHome.attendance).toBeUndefined();
    expect(financeHome.commsHealth).toBeUndefined();
    expect(financeHome.queueCounts).toEqual({
      financeApprovals: null,
      admissions: null,
      profileCorrections: null,
      studentTransfers: null,
      leadershipAlerts: null,
      usageExceptions: 1,
    });
    expect(financeHome.decisionQueue.map((item) => item.kind)).toEqual(["usage_exception"]);

    // 2. Delegated non-leadership auditor scoped to ["finance"] does NOT see untargeted academic leadership alert
    const auditorHome = await f.viewer("auditor").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(auditorHome.queueCounts?.leadershipAlerts).toBe(0);
    expect(auditorHome.decisionQueue).toEqual([]);

    // 3. Restricted viewer keeps exact minimal payload (no new fields leaked)
    expect(
      await f.viewer("restricted").query(getAdminHomeSummary, {
        schoolId: f.schoolId,
        now: f.now,
      }),
    ).toEqual({
      branchId: f.schoolId,
      decisionQueue: [],
    });

    // 4. School-scoped getSchoolCommsHealth drill-down (requires comms.outbox.view, no platform admin required)
    const commsHealth = await f.viewer("academic").query(getSchoolCommsHealth, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(commsHealth).toMatchObject({
      status: "available",
      windowDays: 14,
      recentCampaignCount: 4,
      failedCampaignCount: 1,
      pausedQuotaCount: 1,
      failedDeliveryCount: 2,
      skippedRecipientCount: 4,
      latestIssue: {
        campaignId: f.failedCampaignId,
      },
    });
    expect(commsHealth.recentCampaigns.map((c) => c.campaignId)).toEqual([
      f.cancelledCampaignId,
      f.completedSkippedCampaignId,
      f.failedCampaignId,
      f.pausedCampaignId,
    ]);

    // 5. Granular academic & teacher RBAC boundaries (S1 & S2)
    const classesOnlyHome = await f.viewer("classes-only").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(classesOnlyHome.academics?.activeClassCount).toBe(3);
    expect(classesOnlyHome.academics).not.toHaveProperty("publishedReportAverage");
    expect(classesOnlyHome.academics).not.toHaveProperty("closeoutPulse");
    expect(classesOnlyHome.commsHealth).toBeUndefined();

    const publishOnlyHome = await f.viewer("publish-only").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(publishOnlyHome.academics).toMatchObject({
      publishedReportAverage: { status: "available", averageScore: 75.5, gradedReportCount: 2 },
      closeoutPulse: { status: "available", releasedClasses: 2, totalClasses: 3, parentOpenRatePercent: 33 },
    });

    const teacherPreviewHome = await f.viewer("teacher-preview").query(getAdminHomeSummary, {
      schoolId: f.schoolId,
      now: f.now,
    });
    expect(teacherPreviewHome.academics).toBeUndefined();
    expect(teacherPreviewHome.commsHealth).toBeUndefined();

    // Unauthorized, teacher-preview, & cross-tenant callers denied on getSchoolCommsHealth
    await expect(
      f.viewer("restricted").query(getSchoolCommsHealth, { schoolId: f.schoolId, now: f.now }),
    ).rejects.toThrow();
    await expect(
      f.viewer("teacher-preview").query(getSchoolCommsHealth, { schoolId: f.schoolId, now: f.now }),
    ).rejects.toThrow();
    await expect(
      f.viewer("classes-only").query(getSchoolCommsHealth, { schoolId: f.schoolId, now: f.now }),
    ).rejects.toThrow();
    await expect(
      f.viewer("sibling-only").query(getSchoolCommsHealth, { schoolId: f.schoolId, now: f.now }),
    ).rejects.toThrow();

    // S5: Out-of-Date-range finite timestamp raises a clean ConvexError (not RangeError)
    await expect(
      f.viewer("owner").query(getAdminHomeSummary, { schoolId: f.schoolId, now: 1e20 }),
    ).rejects.toThrow("Provide a valid timestamp.");
  }, 30_000);
});
