/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const { academicSetup, archiveRecords, migrationWorkspace, migrationIngest, studentEnrollment } = api.functions.academic;
const owner = { subject: "owner", tokenIdentifier: "https://people.test|owner" };
const auditor = { subject: "auditor", tokenIdentifier: "https://people.test|auditor" };
const teacher = { subject: "teacher", tokenIdentifier: "https://people.test|teacher" };
const registrar = { subject: "registrar", tokenIdentifier: "https://people.test|registrar" };
const dates = { createdAt: 1, updatedAt: 1 };

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    async function addBranch(name: string) {
      const schoolId = await ctx.db.insert("schools", { name, slug: name.toLowerCase(), status: "active", ...dates });
      const classId = await ctx.db.insert("classes", { schoolId, name: `${name} Class`, level: "Primary", ...dates });
      const archivedClassId = await ctx.db.insert("classes", { schoolId, name: `${name} Archive`, level: "Primary", isArchived: true, ...dates });
      return { schoolId, classId, archivedClassId };
    }
    const hq = await addBranch("HQ");
    const annex = await addBranch("Annex");
    const { memberships } = await seedReviewedTenantOperatorWithCapabilities(ctx, [hq.schoolId, annex.schoolId], owner.tokenIdentifier,
      ["enrollment.intakes.manage", "audit.branch.view", "academic.classes.manage", "system.migration.execute"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [annex.schoolId], auditor.tokenIdentifier, ["audit.branch.view"]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [annex.schoolId], teacher.tokenIdentifier, ["audit.branch.view"], { role: "teacher" });
    await seedReviewedTenantOperatorWithCapabilities(ctx, [annex.schoolId], registrar.tokenIdentifier, ["enrollment.intakes.manage"]);
    const annexAdminId = memberships.find(member => member.schoolId === annex.schoolId)?.userId;
    if (!annexAdminId) throw new Error("Missing test branch administrator");
    return { hq, annex, annexAdminId };
  });
  return { t, ...ids, admin: t.withIdentity(owner) };
}

test("onboarding uses only the selected branch class and completed record", async () => {
  const { t, admin, hq, annex, annexAdminId } = await fixture();
  const { schoolId, classId } = annex;
  expect((await admin.query(academicSetup.listClassOptions, { schoolId })).map(row => row._id)).toEqual([classId]);
  const details = { name: "Synthetic Learner", gender: "female", admissionNumber: "NEW-001" };
  const hqStudent = await admin.mutation(studentEnrollment.createStudent, { ...details, classId: hq.classId });
  await expect(admin.mutation(studentEnrollment.createStudent, { ...details, schoolId, classId: hq.classId })).rejects.toThrow();
  await expect(t.withIdentity(auditor).mutation(studentEnrollment.createStudent, { ...details, schoolId, classId })).rejects.toThrow(/Forbidden/);
  const studentId = await admin.mutation(studentEnrollment.createStudent, { ...details, schoolId, classId });
  await expect(admin.query(studentEnrollment.getStudentProfile, { schoolId, studentId })).resolves.toMatchObject({ classId });
  await expect(admin.query(studentEnrollment.getStudentFamilyProfile, { schoolId, studentId })).resolves.toMatchObject({ family: null });
  await expect(admin.query(studentEnrollment.getFamilyRecordProfile, { schoolId, studentId: hqStudent })).rejects.toThrow("Student not found");
  await expect(t.withIdentity(auditor).query(studentEnrollment.getFamilyRecordProfile, { schoolId, studentId })).rejects.toThrow(/Forbidden/);
  await t.run(async ctx => {
    const hqRecord = await ctx.db.get(hqStudent);
    if (!hqRecord) throw new Error("Missing test student");
    const familyId = await ctx.db.insert("families", { schoolId, name: "Annex household", createdBy: annexAdminId, updatedBy: annexAdminId, ...dates });
    await ctx.db.patch(studentId, { familyId });
    await ctx.db.insert("students", { schoolId, classId, familyId, userId: hqRecord.userId, admissionNumber: "MISMAPPED", ...dates });
  });
  const family = await admin.query(studentEnrollment.getFamilyRecordProfile, { schoolId, studentId });
  expect(family.students.map(row => row._id)).toEqual([studentId]);
  await expect(admin.action(studentEnrollment.saveStudentPhoto, {
    schoolId, studentId: hqStudent, bytes: new ArrayBuffer(1), photoContentType: "image/png", photoFileName: "photo.png",
  })).rejects.toThrow("Student not found");
});

test("archive reads and restores use the target branch with independent permissions", async () => {
  const { t, admin, hq, annex } = await fixture();
  const { schoolId } = annex;
  const selected = await admin.query(archiveRecords.listArchivedRecords, { schoolId });
  expect(selected.records.map(row => row.recordId)).toEqual([annex.archivedClassId]);
  const legacy = await admin.query(archiveRecords.listArchivedRecords, {});
  expect(legacy.records.map(row => row.recordId)).toEqual([hq.archivedClassId]);
  await expect(t.withIdentity(teacher).query(archiveRecords.listArchivedRecords, { schoolId })).rejects.toThrow("Admin access required");
  await expect(t.withIdentity(registrar).query(archiveRecords.listArchivedRecords, { schoolId })).rejects.toThrow("audit.branch.view");
  await expect(t.withIdentity(auditor).mutation(academicSetup.restoreClass, { schoolId, classId: annex.archivedClassId })).rejects.toThrow(/Forbidden/);
  await expect(admin.mutation(academicSetup.restoreClass, { schoolId, classId: hq.archivedClassId })).rejects.toThrow();
  await expect(admin.mutation(academicSetup.restoreClass, { schoolId, classId: annex.archivedClassId })).resolves.toBeNull();
  expect((await admin.query(archiveRecords.listArchivedRecords, { schoolId })).records).toEqual([]);
  expect((await admin.query(archiveRecords.listArchivedRecords, {})).records.map(row => row.recordId)).toEqual([hq.archivedClassId]);
});

test("private import workspaces and staging never cross the selected branch", async () => {
  const { t, admin, hq, annex } = await fixture();
  const mode = "school_admin";
  const { schoolId } = annex;
  const hqImport = await admin.mutation(migrationWorkspace.createWorkspace, { schoolId: hq.schoolId, name: "HQ rows", mode });
  const workspaceId = await admin.mutation(migrationWorkspace.createWorkspace, { schoolId, name: "Annex rows", mode });
  expect((await admin.query(migrationWorkspace.listWorkspaces, { schoolId })).map(row => row._id)).toEqual([workspaceId]);
  await expect(admin.query(migrationWorkspace.getWorkspaceSummary, { schoolId, workspaceId: hqImport })).rejects.toThrow("Workspace not found");
  await expect(admin.mutation(migrationIngest.stageRecordsBatch, { schoolId, workspaceId: hqImport, records: [] })).rejects.toThrow("Workspace not found");
  await expect(t.withIdentity(auditor).mutation(migrationWorkspace.createWorkspace, { schoolId, name: "Denied", mode })).rejects.toThrow(/Forbidden/);
});
