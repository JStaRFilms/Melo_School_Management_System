import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { api } from "../_generated/api";
import schema from "../schema";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../**/*.ts", "!../**/*.test.ts"]))
  .map(([path, load]) => [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const { academicSetup, adminSelectors, events, assessmentRecords, narrativeReports, narrativeEntrySheet, reportCards,
  reportCardTermSettings, reportCardExtras, adminLeadership, groups, studentEnrollment, subjectAggregations } = api.functions.academic;
const owner = { subject: "owner", issuer: "https://wave2.test", tokenIdentifier: "https://wave2.test|owner" };
const local = { subject: "local", issuer: "https://wave2.test", tokenIdentifier: "https://wave2.test|local" };
const paginationOpts = { cursor: null, numItems: 10 };

async function fixture() {
  const t = convexTest(schema, modules);
  const rows = await t.run(async ctx => {
    const dates = { createdAt: 1, updatedAt: 1 };
    const now = Date.now();
    const personId = await ctx.db.insert("persons", { name: "Owner", email: "owner@wave2.test", authTokenIdentifier: owner.tokenIdentifier, status: "active", ...dates });
    const localPersonId = await ctx.db.insert("persons", { name: "Local Admin", email: "local@wave2.test", authTokenIdentifier: local.tokenIdentifier, status: "active", ...dates });
    const roleTemplateId = await ctx.db.insert("roleTemplates", { name: "Proprietor", code: "proprietor", scope: "global", isSystem: true, capabilities: [], ...dates });
    const groupId = await ctx.db.insert("schoolGroups", { name: "Melo Group", slug: "melo-group", proprietorPersonId: personId, status: "active", settingsVersion: 1, ...dates });
    const otherGroupId = await ctx.db.insert("schoolGroups", { name: "Other Group", slug: "other-group", proprietorPersonId: personId, status: "active", settingsVersion: 1, ...dates });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other", status: "active", ...dates });
    await ctx.db.insert("schoolGroupBranches", { groupId: otherGroupId, schoolId: otherSchoolId, isHeadquarters: true, linkedAt: 1 });

    async function addBranch(name: string, isDefaultBranch: boolean) {
      const schoolId = await ctx.db.insert("schools", { name, slug: name.toLowerCase(), status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...dates });
      await ctx.db.insert("schoolGroupBranches", { schoolId, groupId, isHeadquarters: isDefaultBranch, linkedAt: 1 });
      // A canonical proprietor doesn't need the legacy admin title in the annex.
      const ownerUserId = await ctx.db.insert("users", { schoolId, personId, name: "Owner", email: "owner@wave2.test", authId: owner.subject,
        authTokenIdentifier: owner.tokenIdentifier, role: isDefaultBranch ? "admin" : "staff", ...dates });
      const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: ownerUserId, status: "active",
        isDefaultBranch, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
      await ctx.db.insert("membershipRoleAssignments", { membershipId, roleTemplateId, assignedAt: 1 });
      const adminId = await ctx.db.insert("users", { schoolId, name: `${name} Admin`, role: "admin", authId: `${name}-admin`, email: `${name}-admin@wave2.test`, ...dates });
      const classId = await ctx.db.insert("classes", { schoolId, name: `${name} Class`, level: "Primary", ...dates });
      const period = { schoolId, isActive: true, startDate: now - 86_400_000, endDate: now + 86_400_000, ...dates };
      const sessionId = await ctx.db.insert("academicSessions", { ...period, name: `${name} Session` });
      const termId = await ctx.db.insert("academicTerms", { ...period, sessionId, name: `${name} Term` });
      const subjectId = await ctx.db.insert("subjects", { schoolId, name: `${name} Maths`, code: "MATH", ...dates });
      await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, ...dates });
      const studentUserId = await ctx.db.insert("users", { schoolId, name: `${name} Student`, role: "student", authId: `${name}-student`, email: `${name}-student@wave2.test`, ...dates });
      const studentId = await ctx.db.insert("students", { schoolId, userId: studentUserId, classId, admissionNumber: `${name}-1`, ...dates });
      const eventId = await ctx.db.insert("schoolEvents", { schoolId, title: `${name} Event`, startDate: now, endDate: now, isAllDay: true, updatedBy: ownerUserId, ...dates });
      await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Good", isActive: true, updatedBy: ownerUserId, ...dates });
      return { schoolId, classId, subjectId, sessionId, termId, studentId, eventId, adminId, membershipId, ownerUserId };
    }
    const hq = await addBranch("HQ", true);
    const branch = await addBranch("Annex", false);
    const localUserId = await ctx.db.insert("users", { schoolId: hq.schoolId, personId: localPersonId, name: "Local Admin", email: "local@wave2.test",
      authId: local.subject, authTokenIdentifier: local.tokenIdentifier, role: "admin", ...dates });
    await ctx.db.insert("branchMemberships", { schoolId: hq.schoolId, personId: localPersonId, legacyUserId: localUserId,
      status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1 });
    return { hq, branch, groupId, otherGroupId, otherSchoolId, localPersonId };
  });
  return { ...rows, t, viewer: t.withIdentity(owner), singleBranch: t.withIdentity(local) };
}

test("sessions, terms, classes, subjects and events use the selected school for reads and writes", async () => {
  const { viewer, singleBranch, t, hq, branch } = await fixture();
  const { schoolId, sessionId, termId, classId, subjectId, eventId } = branch;
  const scope = { schoolId };
  expect(await viewer.query(academicSetup.listSessions, {})).toMatchObject([{ _id: hq.sessionId }]);
  expect(await viewer.query(academicSetup.listSessions, scope)).toMatchObject([{ _id: sessionId }]);
  expect(await viewer.query(academicSetup.listTermsBySession, { schoolId, sessionId })).toMatchObject([{ _id: termId }]);
  expect(await viewer.query(academicSetup.listClasses, { schoolId, sessionId })).toMatchObject([{ _id: classId }]);
  expect(await viewer.query(academicSetup.listSubjects, scope)).toMatchObject([{ _id: subjectId }]);
  expect(await viewer.query(events.listEvents, scope)).toMatchObject([{ _id: eventId }]);
  expect(await viewer.query(subjectAggregations.getClassSubjectAggregations, { schoolId, classId })).toEqual([]);

  await expect(viewer.mutation(academicSetup.updateSession, { schoolId, sessionId: hq.sessionId, name: "Wrong" })).rejects.toThrow();
  await expect(viewer.mutation(academicSetup.activateTerm, { schoolId, termId: hq.termId })).rejects.toThrow();
  await expect(viewer.query(academicSetup.listClasses, { schoolId, sessionId: hq.sessionId })).rejects.toThrow();
  await expect(viewer.mutation(academicSetup.updateClass, { schoolId, classId, sessionId: hq.sessionId, formTeacherId: null })).rejects.toThrow();
  await expect(viewer.mutation(academicSetup.setClassSubjects, { schoolId, classId, subjectIds: [hq.subjectId] })).rejects.toThrow();
  await expect(viewer.mutation(academicSetup.archiveSubject, { schoolId, subjectId: hq.subjectId })).rejects.toThrow();
  await expect(viewer.mutation(events.archiveEvent, { schoolId, eventId: hq.eventId })).rejects.toThrow();
  await expect(viewer.query(subjectAggregations.getClassSubjectAggregations, { schoolId, classId: hq.classId })).rejects.toThrow();
  await expect(singleBranch.query(academicSetup.listSessions, scope)).rejects.toThrow();
  await expect(singleBranch.mutation(academicSetup.activateTerm, { schoolId, termId })).rejects.toThrow();
  await expect(singleBranch.query(academicSetup.listClasses, scope)).rejects.toThrow();
  await expect(singleBranch.query(academicSetup.listSubjects, scope)).rejects.toThrow();
  await expect(singleBranch.query(events.listEvents, scope)).rejects.toThrow();

  await viewer.mutation(academicSetup.updateSession, { schoolId, sessionId, name: "Annex 2026" });
  await viewer.mutation(academicSetup.updateTermCalculationMode, { schoolId, termId, resultCalculationMode: "cumulative_annual" });
  const newClassId = await viewer.mutation(academicSetup.createClass, { schoolId, sessionId, name: "Primary Two", level: "Primary" });
  const newSubjectId = await viewer.mutation(academicSetup.createSubject, { schoolId, name: "History", code: "HIST" });
  await viewer.mutation(academicSetup.setClassSubjects, { schoolId, classId: newClassId, subjectIds: [newSubjectId] });
  await viewer.mutation(events.archiveEvent, { schoolId, eventId });
  await t.run(async ctx => {
    expect(await ctx.db.get("academicSessions", sessionId)).toMatchObject({ name: "Annex 2026" });
    expect(await ctx.db.get("classes", newClassId)).toMatchObject(scope);
    expect(await ctx.db.get("subjects", newSubjectId)).toMatchObject(scope);
    expect((await ctx.db.get("schoolEvents", hq.eventId))?.isArchived).not.toBe(true);
    expect(await ctx.db.get("schoolEvents", eventId)).toMatchObject({ isArchived: true });
  });
}, 15_000);

test("score entry, reports and 360 records cannot mix selected-school IDs with HQ records", async () => {
  const { viewer, singleBranch, t, hq, branch } = await fixture();
  const { schoolId, sessionId, termId, classId, subjectId, studentId } = branch;
  const period = { schoolId, sessionId, termId, classId };
  const selection = { ...period, subjectId };
  const row = { studentId, ca1: 10, ca2: 10, ca3: 10, examRawScore: 20, expectedRow: null };
  expect((await viewer.query(assessmentRecords.getExamEntrySheet, selection)).roster).toMatchObject([{ studentId }]);
  await expect(viewer.mutation(assessmentRecords.upsertAssessmentRecordsBulk, { ...selection, records: [row] })).resolves.toMatchObject({ created: 1, errors: [] });
  await expect(viewer.query(assessmentRecords.getExamEntrySheet, { ...selection, subjectId: hq.subjectId })).rejects.toThrow();
  await expect(viewer.mutation(assessmentRecords.upsertAssessmentRecordsBulk, {
    ...selection, records: [{ ...row, studentId: hq.studentId }],
  })).resolves.toMatchObject({ created: 0, updated: 0, errors: [{ studentId: hq.studentId }] });
  await expect(singleBranch.query(assessmentRecords.getExamEntrySheet, selection)).rejects.toThrow();
  await expect(singleBranch.mutation(assessmentRecords.upsertAssessmentRecordsBulk, { ...selection, records: [row] })).rejects.toThrow();

  const report = { ...period, studentId };
  expect(await viewer.query(reportCards.getStudentsForReportCardBatch, period)).toMatchObject([{ studentId }]);
  expect(await viewer.query(reportCards.getStudentReportCard, report)).toMatchObject({ student: { _id: studentId } });
  await viewer.mutation(reportCards.saveStudentReportCardComments, { schoolId, sessionId, termId, studentId, classTeacherComment: "Progress" });
  await expect(viewer.query(reportCards.getStudentReportCard, { ...report, studentId: hq.studentId })).rejects.toThrow();
  await expect(viewer.query(reportCards.getClassReportCards, { ...period, termId: hq.termId })).rejects.toThrow();
  await expect(singleBranch.query(reportCards.getStudentReportCard, report)).rejects.toThrow();
  expect(await viewer.query(reportCardTermSettings.getTermReportCardSettings, { schoolId, termId })).toMatchObject({ termId });
  await expect(viewer.query(reportCardTermSettings.getTermReportCardSettings, { schoolId, termId: hq.termId })).rejects.toThrow();
  await expect(singleBranch.query(reportCardTermSettings.getTermReportCardSettings, { schoolId, termId })).rejects.toThrow();
  expect(await viewer.query(reportCardExtras.getStudentReportCardExtrasEntry, report)).toMatchObject({ studentId, classId });

  expect(await viewer.query(adminSelectors.getAllClasses, { schoolId })).toMatchObject([{ id: classId }]);
  expect(await viewer.query(studentEnrollment.getStudentProfile, { schoolId, studentId })).toMatchObject({ classId });
  expect(await viewer.query(studentEnrollment.getClassStudentSubjectMatrix, { schoolId, classId, sessionId })).toMatchObject({ students: [{ _id: studentId }] });
  await expect(viewer.query(studentEnrollment.getStudentProfile, { schoolId, studentId: hq.studentId })).rejects.toThrow();
  await expect(viewer.query(studentEnrollment.getClassStudentSubjectMatrix, { schoolId, classId: hq.classId, sessionId })).rejects.toThrow();
  await expect(singleBranch.query(studentEnrollment.getStudentProfile, { schoolId, studentId })).rejects.toThrow();
  await expect(singleBranch.query(studentEnrollment.getClassStudentSubjectMatrix, { schoolId, classId, sessionId })).rejects.toThrow();

  await t.run(ctx => ctx.db.insert("classSessionReportModes", { schoolId, classId, sessionId, mode: "narrative", updatedBy: branch.ownerUserId, updatedAt: 1 }));
  expect(await viewer.query(narrativeReports.getEntryClassMode, { schoolId, classId, sessionId })).toMatchObject({ mode: "narrative", canEnterNarrative: true });
  await viewer.mutation(narrativeReports.saveDraft, { ...report, subjectId, comment: "Progress" });
  expect(await viewer.query(narrativeEntrySheet.getSheet, selection)).toMatchObject([{ studentId, comment: "Progress" }]);
  expect(await viewer.query(narrativeReports.getStaffPreview, report)).toMatchObject({ status: "draft", snapshot: { subjects: [{ subjectId, comment: "Progress" }] } });
  await expect(viewer.query(narrativeReports.getClassMode, { schoolId, classId: hq.classId, sessionId })).rejects.toThrow();
  await expect(viewer.mutation(narrativeReports.saveDraft, { ...report, subjectId: hq.subjectId, comment: "Wrong" })).rejects.toThrow();
  await expect(singleBranch.query(narrativeReports.getStaffPreview, report)).rejects.toThrow();
  await expect(singleBranch.mutation(narrativeReports.saveDraft, { ...report, subjectId, comment: "Wrong" })).rejects.toThrow();
  expect(await t.run(ctx => ctx.db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", hq.schoolId)).take(1))).toEqual([]);
}, 15_000);

test("Admin Users and group governance use the selected branch without default-school fallback", async () => {
  const { viewer, singleBranch, t, hq, branch, groupId, otherGroupId, otherSchoolId } = await fixture();
  const { schoolId, adminId } = branch;
  expect((await viewer.query(adminLeadership.listSchoolAdmins, { schoolId })).admins.map(row => row._id)).toEqual([adminId]);
  await expect(viewer.mutation(adminLeadership.promoteSchoolAdmin, { schoolId, adminId: hq.adminId })).rejects.toThrow("Admin not found");
  await expect(singleBranch.query(adminLeadership.listSchoolAdmins, { schoolId })).rejects.toThrow();
  await expect(singleBranch.mutation(adminLeadership.archiveSchoolAdmin, { schoolId, adminId })).rejects.toThrow();
  expect(await viewer.query(adminLeadership.getCreateSchoolAdminAuthority, { schoolId })).toMatchObject({ schoolId });
  const teacherId = await t.run(ctx => ctx.db.insert("users", { schoolId, name: "Annex Teacher", role: "teacher",
    authId: "annex-teacher", email: "annex-teacher@wave2.test", createdAt: 1, updatedAt: 1 }));
  await viewer.mutation(adminLeadership.promoteTeacherToAdmin, { schoolId, teacherId });
  expect(await t.run(ctx => ctx.db.get("users", teacherId))).toMatchObject({ schoolId, isSchoolAdmin: true, managerUserId: branch.ownerUserId });

  const scope = { schoolId, groupId };
  expect(await viewer.query(groups.listGroups, { schoolId, paginationOpts })).toMatchObject({ page: [{ _id: groupId }] });
  expect(await viewer.query(groups.getGroupOverview, scope)).toMatchObject({ branches: [{ schoolId: hq.schoolId }, { schoolId }] });
  expect(await viewer.query(groups.getGroupBranding, scope)).toMatchObject({ groupId });
  expect(await viewer.query(groups.getGroupDomainSetting, { ...scope, domain: "academic_policy" })).toMatchObject({ groupId });
  await expect(viewer.mutation(groups.updateBranchLabel, { contextSchoolId: schoolId, schoolId: otherSchoolId, groupId, branchLabel: "Wrong" })).rejects.toThrow();
  await expect(viewer.query(groups.getGroupOverview, { schoolId, groupId: otherGroupId })).rejects.toThrow();
  await expect(singleBranch.query(groups.getGroupOverview, scope)).rejects.toThrow();
  await expect(singleBranch.mutation(groups.updateBranchLabel, { contextSchoolId: schoolId, schoolId: hq.schoolId, groupId, branchLabel: "Wrong" })).rejects.toThrow();
  await viewer.mutation(groups.updateBranchLabel, { contextSchoolId: schoolId, schoolId, groupId, branchLabel: "New Annex" });
  await t.run(async ctx => {
    expect(await ctx.db.get("schools", schoolId)).toMatchObject({ branchLabel: "New Annex" });
    expect((await ctx.db.get("schools", hq.schoolId))?.branchLabel).toBeUndefined();
  });
  await t.run(ctx => ctx.db.patch("branchMemberships", branch.membershipId, { status: "suspended" }));
  await expect(viewer.query(groups.getGroupOverview, scope)).rejects.toThrow();
  await expect(viewer.query(adminLeadership.listSchoolAdmins, { schoolId })).rejects.toThrow();
}, 15_000);

test("a grant in the selected branch does not inherit the caller’s HQ admin permissions", async () => {
  const { t, singleBranch, localPersonId, hq, branch, groupId } = await fixture();
  const { schoolId, classId, sessionId, termId, studentId, subjectId } = branch;
  await t.run(async ctx => {
    const dates = { createdAt: 1, updatedAt: 1 };
    const legacyUserId = await ctx.db.insert("users", { schoolId, personId: localPersonId, name: "Local Admin", email: "local@wave2.test",
      authId: local.subject, authTokenIdentifier: local.tokenIdentifier, role: "staff", ...dates });
    const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId: localPersonId, legacyUserId, status: "active",
      isDefaultBranch: false, joinedAt: 1, updatedAt: 1, permissionsManagedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "academic.classes.manage", grantedAt: 1 });
  });
  expect(await singleBranch.query(academicSetup.listClasses, { schoolId })).toMatchObject([{ _id: classId }]);
  await expect(singleBranch.query(adminLeadership.listSchoolAdmins, { schoolId: hq.schoolId })).resolves.toHaveProperty("admins");
  await expect(singleBranch.query(adminLeadership.listSchoolAdmins, { schoolId })).rejects.toThrow();
  await expect(singleBranch.mutation(academicSetup.archiveSubject, { schoolId, subjectId })).rejects.toThrow();
  await expect(singleBranch.query(assessmentRecords.getExamEntrySheet, { schoolId, classId, sessionId, termId, subjectId })).rejects.toThrow();
  await expect(singleBranch.query(reportCards.getStudentReportCard, { schoolId, classId, sessionId, termId, studentId })).rejects.toThrow();
  await expect(singleBranch.query(groups.getGroupOverview, { schoolId, groupId })).rejects.toThrow();
}, 15_000);
