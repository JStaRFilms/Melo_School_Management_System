declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../../../_generated/api";
import schema from "../../../schema";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

const modules = import.meta.glob("../../../**/*.ts");
const root = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const extras = api.functions.academic.reportCardExtras;

async function setup() {
  const t = convexTest(schema, mapped);
  const fixture = await t.run(async (ctx) => {
    const schools = [];
    for (const slug of ["extras-default", "extras-branch", "extras-foreign"])
      schools.push(await ctx.db.insert("schools", { name: slug, slug, status: "active", createdAt: 1, updatedAt: 1 }));
    const operator = await seedReviewedTenantOperatorWithCapabilities(ctx, schools.slice(0, 2), "extras-admin", [
      "academic.report_cards.preview", "academic.assessments.enter",
    ]);
    await ctx.db.patch(operator.memberships[0].userId, { authTokenIdentifier: "extras-admin" });
    const result = [];
    for (const schoolId of schools) {
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026", startDate: 1, endDate: 100, isActive: true, createdAt: 1, updatedAt: 1 });
      const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First", startDate: 1, endDate: 50, isActive: true, createdAt: 1, updatedAt: 1 });
      const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 1", level: "primary", createdAt: 1, updatedAt: 1 });
      const userId = await ctx.db.insert("users", { schoolId, authId: `pupil-${schoolId}`, name: "Pupil", email: `pupil-${schoolId}@test.invalid`, role: "student", createdAt: 1, updatedAt: 1 });
      const studentId = await ctx.db.insert("students", { schoolId, userId, classId, admissionNumber: "A-1", gender: "female", createdAt: 1, updatedAt: 1 });
      result.push({ schoolId, sessionId, termId, classId, studentId });
    }
    return { rows: result, adminId: operator.memberships[0].userId };
  });
  return { ...fixture, t, admin: t.withIdentity({ subject: "extras-admin", tokenIdentifier: "extras-admin" }) };
}

describe("report-card extras branch access", () => {
  it("reads and saves in an authorized non-default branch without changing legacy default callers", async () => {
    const { rows, admin } = await setup();
    const [legacy, branch] = rows;
    expect((await admin.query(extras.getStudentReportCardExtrasEntry, legacy)).studentId).toBe(legacy.studentId);
    expect((await admin.query(extras.getStudentReportCardExtrasEntry, branch)).studentId).toBe(branch.studentId);
    await expect(admin.mutation(extras.saveStudentReportCardExtrasEntry, { ...branch, bundleValues: [] })).resolves.toBeNull();
    await expect(admin.mutation(extras.saveStudentReportCardExtrasEntry, {
      studentId: legacy.studentId, classId: legacy.classId, sessionId: legacy.sessionId, termId: legacy.termId, bundleValues: [],
    })).resolves.toBeNull();
  });

  it("copies nested scale links to the target branch and lets admins and the form teacher save ratings", async () => {
    const { rows: [source, branch], t, admin, adminId } = await setup();
    const split = internal.functions.academic.branchSplitV2.duplicateBatch;
    const { stateId, sourceScaleId } = await t.run(async ctx => {
      const audit = { createdAt: 1, createdBy: adminId, updatedAt: 1, updatedBy: adminId };
      const sourceScaleId = await ctx.db.insert("reportCardExtraScaleTemplates", {
        ...audit, schoolId: source.schoolId, name: "Grade Scale",
        options: [
          { id: "excellent", label: "Excellent", shortLabel: "A", order: 0 },
          { id: "good", label: "Good", shortLabel: "B", order: 1 },
        ],
      });
      await ctx.db.insert("reportCardExtraBundles", {
        ...audit, schoolId: source.schoolId, name: "Primary Conduct",
        sections: [{ id: "conduct", label: "Conduct", order: 0, fields: [
          { id: "effort", label: "Effort", type: "scale", scaleTemplateId: sourceScaleId, printable: true, order: 0 },
          { id: "notes", label: "Notes", type: "text", printable: true, order: 1 },
        ] }],
      });
      const teacher = await seedReviewedTenantOperatorWithCapabilities(ctx, [branch.schoolId], "extras-teacher", [
        "academic.report_cards.preview", "academic.assessments.enter",
      ], { role: "teacher" });
      await ctx.db.patch(branch.classId, { formTeacherId: teacher.memberships[0].userId });
      const stateId = await ctx.db.insert("migrationState", {
        sourceSchoolId: source.schoolId, targetSchoolId: branch.schoolId, phase: "duplicating", status: "running",
        currentTable: "reportCardExtraBundles", tablesCompleted: [], idMaps: "{}", createdAt: 1, updatedAt: 1,
      });
      return { stateId, sourceScaleId };
    });

    await expect(t.mutation(split, { stateId })).rejects.toThrow(/target rating scale mapping/);
    await t.run(ctx => ctx.db.patch(stateId, { currentTable: "reportCardExtraScaleTemplates" }));
    await t.mutation(split, { stateId });
    await t.run(ctx => ctx.db.patch(stateId, { currentTable: "reportCardExtraBundles" }));
    await t.mutation(split, { stateId });

    const { bundleId, scaleId } = await t.run(async ctx => {
      const bundle = await ctx.db.query("reportCardExtraBundles").withIndex("by_school", q => q.eq("schoolId", branch.schoolId)).unique();
      const scale = await ctx.db.query("reportCardExtraScaleTemplates").withIndex("by_school", q => q.eq("schoolId", branch.schoolId)).unique();
      if (!bundle || !scale) throw new Error("Expected a copied bundle and scale");
      expect(scale._id).not.toBe(sourceScaleId);
      expect(bundle.sections[0].fields[1].scaleTemplateId).toBeUndefined();
      await ctx.db.insert("reportCardExtraClassAssignments", {
        schoolId: branch.schoolId, classId: branch.classId, bundleId: bundle._id,
        order: 0, createdAt: 1, updatedAt: 1, assignedBy: adminId, updatedBy: adminId,
      });
      return { bundleId: bundle._id, scaleId: scale._id };
    });
    const teacher = t.withIdentity({ subject: "extras-teacher", tokenIdentifier: "extras-teacher" });
    for (const [viewer, optionId, otherViewer] of [[admin, "excellent", teacher], [teacher, "good", admin]] as const) {
      const entry = await viewer.query(extras.getStudentReportCardExtrasEntry, branch);
      expect(entry.bundles[0].sections[0].fields[0]).toMatchObject({
        canEdit: true, scaleTemplateId: scaleId,
        scaleOptions: [{ id: "excellent", label: "Excellent", shortLabel: "A" }, { id: "good", label: "Good", shortLabel: "B" }],
      });
      await viewer.mutation(extras.saveStudentReportCardExtrasEntry, {
        ...branch, bundleValues: [{ bundleId, values: [{ fieldId: "effort", scaleOptionId: optionId }] }],
      });
      const saved = await otherViewer.query(extras.getStudentReportCardExtrasEntry, branch);
      expect(saved.bundles[0].sections[0].fields[0].value.scaleOptionId).toBe(optionId);
    }
  });

  it("denies foreign membership and cross-branch tuples for both read and write", async () => {
    const { rows, admin } = await setup();
    const [legacy, branch, foreign] = rows;
    await expect(admin.query(extras.getStudentReportCardExtrasEntry, foreign)).rejects.toThrow();
    await expect(admin.mutation(extras.saveStudentReportCardExtrasEntry, { ...foreign, bundleValues: [] })).rejects.toThrow();
    await expect(admin.query(extras.getStudentReportCardExtrasEntry, { ...legacy, schoolId: branch.schoolId })).rejects.toThrow();
    await expect(admin.mutation(extras.saveStudentReportCardExtrasEntry, { ...legacy, schoolId: branch.schoolId, bundleValues: [] })).rejects.toThrow();
  });
});
