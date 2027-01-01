import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import { PARTIAL_RELEASE_CONFIRMATION } from "../resultPartialRelease";

const modules = import.meta.glob("../../../**/*.ts");
const convexRoot = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module]));
const identity = (name: string) => ({ subject: name, tokenIdentifier: `https://school.test|${name}` });
const { academicLeadership: leadership, reportCards, bulkReportCertification: bulk,
  resultPartialRelease: partial, resultPublication: release } = api.functions.academic;
const page = { paginationOpts: { cursor: null, numItems: 10 } };
const certConfirmation = "S1";
const fullConfirmation = "I reviewed this roster and understand that releasing it makes these reports visible to families.";

async function fixture() {
  const t = convexTest({ schema, modules: mapped });
  const ids = await t.run(async ({ db }) => {
    const stamp = { createdAt: 1, updatedAt: 1 };
    const school = (name: string) => db.insert("schools", { name, slug: name, status: "active", features: ALL_SCHOOL_MODULE_FEATURES, ...stamp });
    const schoolId = await school("main");
    const otherSchoolId = await school("other");
    const user = (name: string, role: "admin" | "staff" | "teacher" | "student", branch = schoolId) => db.insert("users", {
      schoolId: branch, authId: name, authTokenIdentifier: identity(name).tokenIdentifier,
      name, email: `${name}@test.invalid`, role, ...stamp,
    });
    const staff = async (name: string, role: "admin" | "teacher" | "staff", grants: string[], branch = schoolId, managed = true) => {
      const userId = await user(name, role, branch);
      const personId = await db.insert("persons", { authTokenIdentifier: identity(name).tokenIdentifier, email: `${name}@test.invalid`,
        name, status: "active", primarySchoolId: branch, ...stamp });
      const membershipId = await db.insert("branchMemberships", { personId, schoolId: branch, legacyUserId: userId,
        status: "active", isDefaultBranch: true, permissionsManagedAt: managed ? 1 : undefined, joinedAt: 1, updatedAt: 1 });
      for (const capability of grants) await db.insert("membershipDirectGrants", { membershipId, capability, grantedAt: 1 });
      return { userId, membershipId };
    };
    const reportGrants = ["academic.report_cards.preview", "academic.report_cards.publish_final"];
    const adminGrants = [...reportGrants, "academic.subjects.manage", "academic.classes.manage"];
    const admin = await staff("admin", "admin", adminGrants);
    await staff("other-admin", "admin", adminGrants, otherSchoolId);
    await staff("officer", "staff", reportGrants);
    const classManager = await staff("class-manager", "staff", ["academic.classes.manage"], schoolId, false);
    const hod = await staff("hod", "teacher", [], schoolId, false);
    const head = await staff("head", "teacher", []);
    const unmanaged = await staff("legacy", "admin", [], schoolId, false);
    await db.insert("platformAdmins", { name: "Platform", authId: "platform", authTokenIdentifier: identity("platform").tokenIdentifier,
      email: "platform@test.invalid", isActive: true, ...stamp });
    const period = async (branch: Id<"schools">) => {
      const sessionId = await db.insert("academicSessions", { schoolId: branch, name: "2026/27", startDate: 0, endDate: Date.now() + 100000, isActive: true, ...stamp });
      const termId = await db.insert("academicTerms", { schoolId: branch, sessionId, name: "First", startDate: 0, endDate: Date.now() + 100000, isActive: true, ...stamp });
      return { sessionId, termId };
    };
    const { sessionId, termId } = await period(schoolId);
    const otherPeriod = await period(otherSchoolId);
    const klass = (name: string, branch = schoolId) => db.insert("classes", { schoolId: branch, name, level: "Junior", ...stamp });
    const classId = await klass("JSS 1");
    const outsideClassId = await klass("JSS 2");
    const foreignClassId = await klass("Foreign", otherSchoolId);
    const subject = (name: string, code: string, branch = schoolId) => db.insert("subjects", { schoolId: branch, name, code, ...stamp });
    const math = await subject("Math", "MAT");
    const science = await subject("Science", "SCI");
    const foreignSubject = await subject("Foreign", "FOR", otherSchoolId);
    await db.insert("classSubjects", { schoolId, classId, subjectId: math, ...stamp });
    await db.insert("classSubjects", { schoolId, classId: outsideClassId, subjectId: science, ...stamp });
    await db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, updatedBy: admin.userId, ...stamp });
    const student = async (name: string, enrollmentClass: Id<"classes">, subjectId: Id<"subjects">) => {
      const userId = await user(name, "student");
      const studentId = await db.insert("students", { schoolId, classId: enrollmentClass, userId, admissionNumber: name, ...stamp });
      await db.insert("studentSubjectSelections", { schoolId, studentId, classId: enrollmentClass, sessionId, subjectId, ...stamp });
      await db.insert("assessmentRecords", { schoolId, studentId, sessionId, termId, classId: enrollmentClass, subjectId,
        ca1: 10, ca2: 10, ca3: 10, examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "A", remark: "Pass",
        examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70, status: "draft", enteredBy: admin.userId, updatedBy: admin.userId, ...stamp });
      return studentId;
    };
    const studentId = await student(certConfirmation, classId, math);
    const secondStudentId = await student("S2", classId, math);
    const outsideStudentId = await student("S3", outsideClassId, science);
    for (const subjectId of [math, science]) {
      const topicId = await db.insert("knowledgeTopics", { schoolId, subjectId, termId, level: "Junior", title: "Week one", slug: `week-one-${subjectId}`,
        searchText: "", status: "active", createdBy: admin.userId, updatedBy: admin.userId, ...stamp });
      await db.insert("instructionArtifacts", { schoolId, subjectId, topicId, level: "Junior", ownerUserId: hod.userId, ownerRole: "teacher", outputType: "lesson_plan",
        artifactStatus: "draft", visibility: "private_owner", reviewStatus: "draft", searchStatus: "not_indexed", searchText: "Private plan body",
        createdBy: hod.userId, updatedBy: hod.userId, ...stamp });
    }
    return { schoolId, otherSchoolId, otherPeriod, foreignSubject, foreignClassId, classId, outsideClassId, sessionId, termId, math, science,
      studentId, secondStudentId, outsideStudentId, adminId: admin.membershipId, hodId: hod.membershipId, headId: head.membershipId,
      classManagerId: classManager.membershipId, unmanagedId: unmanaged.membershipId };
  });
  const as = (name: string) => t.withIdentity(identity(name));
  const admin = as("admin");
  const head = as("head");
  const school = { schoolId: ids.schoolId };
  const tuple = { ...school, classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
  const outside = { ...tuple, classId: ids.outsideClassId };
  const department = { ...school, name: "Mathematics", subjectIds: [ids.math], membershipIds: [ids.hodId] };
  const section = { ...school, name: "Junior section", classIds: [ids.classId], membershipIds: [ids.headId], canCertifyReports: true };
  const saveDepartment = async (args = department, idempotencyKey = "math") => {
    const { reviewedKey } = await admin.query(leadership.previewSaveDepartment, args);
    return admin.mutation(leadership.saveDepartment, { ...args, reviewedKey, idempotencyKey });
  };
  const saveSection = async (overrides: { scopeId?: Id<"classSections">; membershipIds?: Id<"branchMemberships">[];
    canCertifyReports?: boolean; canPublishReports?: boolean } = {}, idempotencyKey = "junior") => {
    const args = { ...section, ...overrides };
    const { reviewedKey } = await admin.query(leadership.previewSaveClassSection, args);
    return admin.mutation(leadership.saveClassSection, { ...args, reviewedKey, idempotencyKey });
  };
  return { t, ids, school, tuple, outside, department, section, as, admin, head, saveDepartment, saveSection };
}

describe("academic leadership", () => {
  it("lists only eligible branch staff and uses the matching management capability", async () => {
    const f = await fixture();
    const departments = { ...f.school, kind: "department" as const };
    const sections = { ...f.school, kind: "class_section" as const };
    const ineligible = await f.t.run(async ({ db }) => {
      const ids = [];
      for (const [name, role, archived, branch, status] of [
        ["archived", "teacher", true, f.ids.schoolId, "active"],
        ["student", "student", false, f.ids.schoolId, "active"],
        ["foreign link", "staff", false, f.ids.otherSchoolId, "active"],
        ["suspended", "staff", false, f.ids.schoolId, "suspended"],
      ] as const) {
        const stamp = { createdAt: 1, updatedAt: 1 };
        const personId = await db.insert("persons", { name, email: `${name}@test.invalid`, status: "active", primarySchoolId: branch, ...stamp });
        const legacyUserId = await db.insert("users", { schoolId: branch, authId: name, name, email: `${name}@test.invalid`, role, isArchived: archived, ...stamp });
        ids.push(await db.insert("branchMemberships", { personId, schoolId: f.ids.schoolId, legacyUserId, status,
          permissionsManagedAt: 1, isDefaultBranch: true, joinedAt: 1, updatedAt: 1 }));
      }
      return ids;
    });
    const candidates = await f.admin.query(leadership.listLeadershipCandidates, departments);
    expect(candidates).toContainEqual({ membershipId: f.ids.hodId, displayName: "Hod", roleLabel: "Teacher", permissionManaged: false });
    expect(candidates).toContainEqual({ membershipId: f.ids.headId, displayName: "Head", roleLabel: "Teacher", permissionManaged: true });
    expect(candidates.every(row => Object.keys(row).sort().join() === "displayName,membershipId,permissionManaged,roleLabel")).toBe(true);
    expect(candidates.every(row => !ineligible.includes(row.membershipId))).toBe(true);
    const eligibleHeads = await f.as("class-manager").query(leadership.listLeadershipCandidates, sections);
    expect(eligibleHeads.map(row => row.membershipId)).toEqual(expect.arrayContaining([f.ids.headId, f.ids.classManagerId]));
    expect(eligibleHeads.every(row => row.permissionManaged && !ineligible.includes(row.membershipId))).toBe(true);
    for (const caller of [f.as("class-manager"), f.as("other-admin"), f.as("legacy"), f.as("platform"), f.head]) {
      await expect(caller.query(leadership.listLeadershipCandidates, departments)).rejects.toThrow();
    }
  });

  it("reviews changes without writing, enforces explicit management, and audits each applied request once", async () => {
    const f = await fixture();
    const { admin, department, section, school } = f;
    for (const caller of [f.as("legacy"), f.as("platform"), f.head]) {
      await expect(caller.query(leadership.previewSaveDepartment, department)).rejects.toThrow();
      await expect(caller.query(leadership.listClassSections, { ...school, ...page })).rejects.toThrow();
    }
    await expect(f.as("class-manager").query(leadership.previewSaveClassSection, section)).rejects.toThrow();
    await expect(admin.query(leadership.previewSaveClassSection, { ...section, membershipIds: [f.ids.unmanagedId] })).rejects.toThrow("permissions");
    await expect(admin.query(leadership.previewSaveDepartment, { ...department, subjectIds: [f.ids.foreignSubject] })).rejects.toThrow();
    await expect(admin.query(leadership.previewSaveClassSection, { ...section, classIds: [f.ids.foreignClassId] })).rejects.toThrow();
    const { reviewedKey } = await admin.query(leadership.previewSaveDepartment, department);
    expect((await admin.query(leadership.listDepartments, { ...school, ...page })).page).toEqual([]);
    const request = { ...department, reviewedKey, idempotencyKey: "create-department" };
    const created = await admin.mutation(leadership.saveDepartment, request);
    expect(await admin.mutation(leadership.saveDepartment, request)).toEqual({ ...created, replayed: true });
    await expect(admin.mutation(leadership.saveDepartment, { ...request, name: "Another name" })).rejects.toThrow("different request");
    const edit = { ...department, scopeId: created.scopeId, name: "Mathematics and Computing", code: "  MATH  " };
    const edited = await admin.query(leadership.previewSaveDepartment, edit);
    expect(edited.currentMembershipIds).toEqual([f.ids.hodId]);
    await admin.mutation(leadership.saveDepartment, { ...edit, reviewedKey: edited.reviewedKey, idempotencyKey: "edit" });
    await expect(admin.mutation(leadership.saveDepartment, { ...edit, reviewedKey: edited.reviewedKey, idempotencyKey: "stale" })).rejects.toThrow("changed since review");
    expect((await admin.query(leadership.listDepartments, { ...school, ...page })).page).toMatchObject([{ name: edit.name, code: "MATH", hodMembershipIds: [f.ids.hodId] }]);

    const sectionPreview = await admin.query(leadership.previewSaveClassSection, section);
    const sectionRequest = { ...section, reviewedKey: sectionPreview.reviewedKey, idempotencyKey: "section" };
    const saved = await admin.mutation(leadership.saveClassSection, sectionRequest);
    expect(await admin.mutation(leadership.saveClassSection, sectionRequest)).toEqual({ ...saved, replayed: true });
    expect((await admin.query(leadership.listClassSections, { ...school, ...page })).page).toMatchObject([{ canPublishReports: false, headMembershipIds: [f.ids.headId] }]);
    const depTarget = { ...school, scopeId: created.scopeId };
    const secTarget = { ...school, scopeId: saved.scopeId };
    const depArchive = await admin.query(leadership.previewArchiveDepartment, depTarget);
    const secArchive = await admin.query(leadership.previewArchiveClassSection, secTarget);
    await admin.mutation(leadership.archiveDepartment, { ...depTarget, reviewedKey: depArchive.reviewedKey, idempotencyKey: "archive-department" });
    const archiveSection = { ...secTarget, reviewedKey: secArchive.reviewedKey, idempotencyKey: "archive-section" };
    await admin.mutation(leadership.archiveClassSection, archiveSection);
    expect((await admin.mutation(leadership.archiveClassSection, archiveSection)).replayed).toBe(true);
    expect((await admin.query(leadership.listDepartments, { ...school, ...page, archived: true })).page).toMatchObject([{ hodMembershipIds: [] }]);
    expect((await admin.query(leadership.listClassSections, { ...school, ...page, archived: true })).page).toMatchObject([{ headMembershipIds: [] }]);
    const events = await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", school.schoolId)).take(15));
    expect(events.map(event => event.action)).toEqual([
      "academic_leadership.department.save", "academic_leadership.department.save", "academic_leadership.section.save",
      "academic_leadership.department.archive", "academic_leadership.section.archive",
    ]);
    expect(events.every(event => event.actorMembershipId === f.ids.adminId && event.outcome === "success")).toBe(true);
  });

  it("lets an assigned HOD see only their own subjects, class offerings and period status", async () => {
    const f = await fixture();
    const hod = f.as("hod");
    const { scopeId: departmentId } = await f.saveDepartment();
    const { scopeId: otherDepartmentId } = await f.saveDepartment({ ...f.department, name: "Science", membershipIds: [], subjectIds: [f.ids.science] }, "science");
    const period = { ...f.school, sessionId: f.ids.sessionId, termId: f.ids.termId };
    expect(await hod.query(leadership.getMyLeadershipScopes, f.school)).toMatchObject({ departments: [{ _id: departmentId, subjectIds: [f.ids.math] }], classSections: [] });
    const overview = await hod.query(leadership.getDepartmentProgressOverview, { ...period, departmentId });
    expect(overview.scoreEntry.page).toMatchObject([{ classId: f.ids.classId, subjectId: f.ids.math, recordedScoreCount: 2, expectedStudentCount: 2, status: "complete" }]);
    expect(overview.lessonPlans).toEqual([{ subjectId: f.ids.math, subjectName: "Math", status: "available", counts: { draft: 1 } }]);
    expect(JSON.stringify(overview)).not.toContain("Private plan body");
    const subjectPage = await hod.query(leadership.getDepartmentProgressOverview, {
      ...period, departmentId, subjectId: f.ids.math, paginationOpts: { cursor: null, numItems: 2 },
    });
    expect(subjectPage.scoreEntry).toMatchObject({ page: overview.scoreEntry.page, nextCursor: null });
    const restricted = [
      { ...period, departmentId: otherDepartmentId }, { ...period, departmentId, subjectId: f.ids.science },
      { ...period, departmentId, classId: f.ids.outsideClassId }, { ...period, departmentId, classId: f.ids.foreignClassId },
      { ...period, ...f.ids.otherPeriod, departmentId }, { ...f.ids.otherPeriod, schoolId: f.ids.otherSchoolId, departmentId },
    ];
    for (const args of restricted) await expect(hod.query(leadership.getDepartmentProgressOverview, args)).rejects.toThrow();
    await expect(f.head.query(leadership.getDepartmentProgressOverview, { ...period, departmentId })).rejects.toThrow();
    await expect(hod.query(leadership.listDepartments, { ...f.school, ...page })).rejects.toThrow();
    const target = { ...f.school, scopeId: departmentId };
    const { reviewedKey } = await f.admin.query(leadership.previewArchiveDepartment, target);
    await f.admin.mutation(leadership.archiveDepartment, { ...target, reviewedKey, idempotencyKey: "archive-department" });
    await expect(hod.query(leadership.getDepartmentProgressOverview, { ...period, departmentId })).rejects.toThrow();
  });

  it("scopes single and bulk certification without granting publication or any branch-wide capability", async () => {
    const f = await fixture();
    await f.saveSection();
    const { head, tuple, outside, ids, school } = f;
    const single = { ...tuple, studentId: ids.studentId };
    const report = await head.query(reportCards.getStudentReportCard, single);
    const singleRequest = { ...single, confirmation: certConfirmation, reviewedKey: reportCardReviewKey(report) };
    const issuedAt = await head.mutation(reportCards.certifyStudentReportCard, singleRequest);
    expect(await head.mutation(reportCards.certifyStudentReportCard, singleRequest)).toBe(issuedAt);
    await expect(head.query(reportCards.getStudentReportCard, { ...outside, studentId: ids.outsideStudentId })).rejects.toThrow();
    await expect(head.query(reportCards.getStudentReportCard, { ...tuple, studentId: ids.outsideStudentId })).rejects.toThrow();
    await expect(head.mutation(reportCards.certifyStudentReportCard, { ...singleRequest, ...outside })).rejects.toThrow();
    const { rows } = await head.query(bulk.previewClassCertification, tuple);
    const selected = rows.flatMap(row => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    expect(selected.map(row => row.studentId)).toEqual([ids.secondStudentId]);
    const batch = { ...tuple, idempotencyKey: "head-batch", selected };
    const result = await head.mutation(bulk.certifyClassReports, batch);
    expect(result.outcomes).toMatchObject([{ studentId: ids.secondStudentId, status: "certified" }]);
    expect(await head.mutation(bulk.certifyClassReports, batch)).toEqual({ ...result, replayed: true });
    await expect(head.query(bulk.previewClassCertification, outside)).rejects.toThrow();
    await expect(head.mutation(bulk.certifyClassReports, { ...batch, ...outside })).rejects.toThrow();
    await expect(head.query(bulk.previewClassCertification, { ...tuple, classId: ids.foreignClassId })).rejects.toThrow();
    await expect(head.query(bulk.previewClassCertification, { ...tuple, schoolId: ids.otherSchoolId })).rejects.toThrow();
    expect((await f.as("officer").query(bulk.previewClassCertification, outside)).rows).toMatchObject([{ status: "ready", studentId: ids.outsideStudentId }]);
    await expect(head.query(partial.previewPartialClassRelease, tuple)).rejects.toThrow();
    await expect(head.mutation(partial.publishReadyClassReports, { ...tuple, studentIds: [ids.studentId], reviewedKey: "", idempotencyKey: "denied",
      confirmation: PARTIAL_RELEASE_CONFIRMATION })).rejects.toThrow();
    await expect(head.query(release.getClassReadiness, tuple)).rejects.toThrow();
    await expect(head.query(release.getReleaseContext, school)).rejects.toThrow();
    await expect(head.query(api.functions.billing.listFeePlans, {})).rejects.toThrow();
    await expect(head.query(api.functions.academic.adminSelectors.getAdminSessions, school)).rejects.toThrow();
    await expect(head.query(api.functions.academic.staffService.listStaffServiceDirectory, { ...school, ...page, status: "active" })).rejects.toThrow();
    expect(await f.t.run(ctx => ctx.db.query("classResultPublications").first())).toBeNull();
  });

  it("audits scoped publication and rechecks membership, restrictions, and assignments before replay", async () => {
    const f = await fixture();
    const { scopeId } = await f.saveSection({ canPublishReports: true });
    const { head, tuple, outside, ids, admin, school } = f;
    const selected = (await head.query(bulk.previewClassCertification, tuple)).rows
      .flatMap(row => row.status === "ready" && row.studentId === ids.studentId ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    const batch = { ...tuple, selected, idempotencyKey: "certify" };
    await head.mutation(bulk.certifyClassReports, batch);
    const studentIds = [ids.studentId];
    const review = await head.query(partial.previewPartialClassRelease, { ...tuple, studentIds });
    const publish = { ...tuple, studentIds, reviewedKey: review.reviewedKey, idempotencyKey: "publish", confirmation: PARTIAL_RELEASE_CONFIRMATION };
    const first = await head.mutation(partial.publishReadyClassReports, publish);
    expect(first).toMatchObject({ replayed: false, publishedStudentIds: studentIds, remainPendingCount: 1 });
    expect(await head.mutation(partial.publishReadyClassReports, publish)).toEqual({ ...first, replayed: true });
    await expect(head.query(partial.previewPartialClassRelease, outside)).rejects.toThrow();
    await expect(head.mutation(partial.publishReadyClassReports, { ...publish, ...outside })).rejects.toThrow();
    await expect(head.query(release.getClassReadiness, outside)).rejects.toThrow();
    await expect(head.mutation(release.releaseClassResults, { ...outside, reviewedKey: "", confirmation: fullConfirmation })).rejects.toThrow();

    const rejectReplay = async () => {
      await expect(head.mutation(bulk.certifyClassReports, batch)).rejects.toThrow();
      await expect(head.mutation(partial.publishReadyClassReports, publish)).rejects.toThrow();
    };
    const previewRestriction = await f.t.run(ctx => ctx.db.insert("membershipDirectRestrictions", { membershipId: ids.headId,
      capability: "academic.report_cards.preview", restrictedAt: 1 }));
    await expect(head.query(bulk.previewClassCertification, tuple)).rejects.toThrow();
    await expect(head.query(partial.previewPartialClassRelease, tuple)).rejects.toThrow();
    await f.t.run(ctx => ctx.db.delete(previewRestriction));
    const restriction = await f.t.run(ctx => ctx.db.insert("membershipDirectRestrictions", { membershipId: ids.headId,
      capability: "academic.report_cards.publish_final", restrictedAt: 1 }));
    await rejectReplay();
    await f.t.run(async ctx => { await ctx.db.delete(restriction); await ctx.db.patch(ids.headId, { status: "archived" }); });
    await rejectReplay();
    await f.t.run(ctx => ctx.db.patch(ids.headId, { status: "active" }));
    await f.saveSection({ scopeId, canPublishReports: true, membershipIds: [] }, "remove-head");
    await rejectReplay();
    await f.saveSection({ scopeId, canCertifyReports: false, canPublishReports: true }, "publish-only");
    await expect(head.query(bulk.previewClassCertification, tuple)).rejects.toThrow();
    expect((await head.mutation(partial.publishReadyClassReports, publish)).replayed).toBe(true);
    const target = { ...school, scopeId };
    const { reviewedKey } = await admin.query(leadership.previewArchiveClassSection, target);
    await admin.mutation(leadership.archiveClassSection, { ...target, reviewedKey, idempotencyKey: "archive" });
    await rejectReplay();
    expect((await head.query(leadership.getMyLeadershipScopes, school)).classSections).toEqual([]);
    const events = await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", school.schoolId)).take(20));
    expect(events.filter(event => event.actorMembershipId === ids.headId).map(event => [event.action, event.afterSummary])).toEqual([
      ["report_card.certify", `sectionId=${scopeId}`], ["report_card.certify_batch", `sectionId=${scopeId}`],
      ["result_release.publish_wave", expect.stringContaining(`sectionId=${scopeId}`)],
    ]);
  });

  it.each(["midterm_ca", "full_term"] as const)("releases %s immediately for the authorized class only", async releaseKind => {
    const f = await fixture();
    const { scopeId } = await f.saveSection({ canPublishReports: true });
    const tuple = { ...f.tuple, releaseKind };
    const { rows } = await f.head.query(bulk.previewClassCertification, tuple);
    const selected = rows.flatMap(row => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    expect(selected).toHaveLength(2);
    await f.head.mutation(bulk.certifyClassReports, { ...tuple, selected, idempotencyKey: "certify" });
    const { reviewKey } = await f.head.query(release.getClassReadiness, tuple);
    if (!reviewKey) throw new Error("Expected a reviewed class release");
    const request = { ...tuple, reviewedKey: reviewKey, confirmation: fullConfirmation };
    await expect(f.head.mutation(release.releaseClassResults, { ...request, mode: "cooldown" })).rejects.toThrow("schedule");
    await expect(f.head.mutation(release.releaseClassResults, { ...request, notifyParents: true })).rejects.toThrow("parent emails");
    expect(await f.head.mutation(release.releaseClassResults, request)).toMatchObject({ status: "released", classId: tuple.classId, releaseKind,
      releasedByMembershipId: f.ids.headId, notifyParentsOnRelease: false });
    const events = await f.t.run(ctx => ctx.db.query("auditEvents").withIndex("by_school", q => q.eq("schoolId", tuple.schoolId)).take(20));
    expect(events).toContainEqual(expect.objectContaining({ action: "result_release.publish", actorMembershipId: f.ids.headId,
      afterSummary: expect.stringContaining(`sectionId=${scopeId}`) }));
  });
});
