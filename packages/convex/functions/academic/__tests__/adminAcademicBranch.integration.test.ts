/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const dates = { createdAt: 1, updatedAt: 1 };
const academic = api.functions.academic;

async function fixture() {
  const t = convexTest(schema, modules);
  const source = await t.run(async ctx => {
    const schools = await Promise.all(["default", "branch", "foreign"].map(name =>
      ctx.db.insert("schools", { name, slug: name, status: "active", ...dates })));
    const [aSchool, bSchool, foreignSchool] = schools;
    const actor = await seedReviewedTenantOperatorWithCapabilities(ctx, [aSchool, bSchool], "operator", [
      "academic.assessments.adjust", "academic.grading_bands.manage", "academic.classes.manage", "academic.curriculum.manage", "assets.upload",
    ]);
    await ctx.db.patch(actor.memberships[0].userId, { authTokenIdentifier: "operator" });
    const denied = await seedReviewedTenantOperatorWithCapabilities(ctx, [aSchool], "denied", [
      "academic.assessments.adjust", "academic.grading_bands.manage", "academic.classes.manage", "academic.curriculum.manage", "assets.upload",
    ]);
    await seedReviewedTenantOperatorWithCapabilities(ctx, [bSchool], "denied", ["finance.reports.view"]);
    await ctx.db.patch(denied.memberships[0].userId, { authTokenIdentifier: "denied" });

    const seed = async (schoolId: (typeof schools)[number], name: string) => {
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name, startDate: 1, endDate: 100, isActive: true, ...dates });
      const terms = [];
      for (let i = 0; i < 3; i++) terms.push(await ctx.db.insert("academicTerms", {
        schoolId, sessionId, name: `Term ${i + 1}`, startDate: i * 10 + 1, endDate: i * 10 + 10,
        isActive: i === 2, reportCardCalculationMode: i === 2 ? "cumulative_annual" : "standalone", ...dates,
      }));
      const classId = await ctx.db.insert("classes", { schoolId, name, level: "Primary", ...dates });
      const userId = await ctx.db.insert("users", { schoolId, authId: `student-${name}`, name, email: `${name}@test.invalid`, role: "student", ...dates });
      const studentId = await ctx.db.insert("students", { schoolId, userId, classId, admissionNumber: name, ...dates });
      const subjectId = await ctx.db.insert("subjects", { schoolId, name, code: name, ...dates });
      await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, ...dates });
      return { tuple: { schoolId, sessionId, termId: terms[2], classId }, studentId, subjectId };
    };
    const a = await seed(aSchool, "first");
    const b = await seed(bSchool, "second");
    const uploadIntentId = await ctx.db.insert("knowledgeMaterialUploadIntents", {
      schoolId: aSchool, ownerUserId: actor.memberships[0].userId, uploadToken: "fixture-token",
      quotaReservationKey: "fixture-reservation", fileName: "material.pdf", contentType: "application/pdf", expectedSize: 10,
      title: "First school file", level: "Primary", topicLabel: "Class", sourceType: "file_upload", status: "pending",
      expiresAt: 1, ...dates,
    });
    return { a, b, foreignSchool, aAdmin: actor.memberships[0].userId, bAdmin: actor.memberships[1].userId, uploadIntentId };
  });
  return { ...source, t, admin: t.withIdentity({ subject: "operator", tokenIdentifier: "operator" }),
    denied: t.withIdentity({ subject: "denied", tokenIdentifier: "denied" }) };
}

it("scopes historical totals and manual adjustments and does not fall back for a denied selected branch", async () => {
  const { t, admin, denied, a, b, aAdmin, bAdmin } = await fixture();
  const totals = academic.historicalTermTotals;
  const adjustments = academic.reportCardManualAdjustments;
  const { schoolId: aSchool, ...aTuple } = a.tuple;
  const aStudent = { ...aTuple, studentId: a.studentId };
  const bStudent = { ...b.tuple, studentId: b.studentId };
  await t.run(async ctx => {
    for (const [tuple, subjectId, userId] of [[{ ...aStudent, schoolId: aSchool }, a.subjectId, aAdmin], [bStudent, b.subjectId, bAdmin]] as const) {
      await ctx.db.insert("reportCardManualAdjustments", { ...tuple, subjectId, includedTerms: ["current"],
        finalTotalOverride: 80, reason: "Existing override", createdBy: userId, updatedBy: userId, ...dates });
    }
  });
  expect(await admin.mutation(totals.saveHistoricalTermTotalsBulk, { ...aTuple, entries: [{ studentId: a.studentId, subjectId: a.subjectId, total: 45 }] }))
    .toEqual({ created: 1, updated: 0 });
  const entry = { studentId: b.studentId, subjectId: b.subjectId, total: 72 };
  await expect(denied.mutation(totals.saveHistoricalTermTotalsBulk, { ...b.tuple, entries: [entry] })).rejects.toThrow(/capability/i);
  expect(await admin.mutation(totals.saveHistoricalTermTotalsBulk, { ...b.tuple, entries: [entry] })).toEqual({ created: 1, updated: 0 });
  await expect(admin.mutation(totals.saveHistoricalTermTotalsBulk, { ...b.tuple, entries: [{ ...entry, studentId: a.studentId }] })).rejects.toThrow("students was not found");
  await expect(admin.query(totals.listHistoricalTermTotalsForClassTerm, { ...aTuple, schoolId: b.tuple.schoolId })).rejects.toThrow("Session not found");
  expect(await admin.query(totals.listHistoricalTermTotalsForClassTerm, aTuple)).toMatchObject([{ schoolId: aSchool, total: 45 }]);
  expect(await admin.query(totals.listHistoricalTermTotalsForClassTerm, b.tuple)).toMatchObject([{ schoolId: b.tuple.schoolId, total: 72, updatedBy: bAdmin }]);
  expect(await admin.query(adjustments.listManualAdjustmentsForStudent, bStudent)).toMatchObject([{ subjectId: b.subjectId, createdBy: bAdmin }]);
  await expect(admin.query(adjustments.listManualAdjustmentsForStudent, { ...aStudent, schoolId: b.tuple.schoolId })).rejects.toThrow("Session not found");
  const reset = { ...bStudent, entries: [{ subjectId: b.subjectId, reset: true, includedTerms: ["current" as const], reason: "Reviewed" }] };
  await expect(denied.mutation(adjustments.saveManualAdjustmentsBulk, reset)).rejects.toThrow(/capability/i);
  await expect(admin.mutation(adjustments.saveManualAdjustmentsBulk, reset)).resolves.toMatchObject({ reset: 1 });
  expect(await admin.query(adjustments.listManualAdjustmentsForStudent, bStudent)).toEqual([]);
  expect(await admin.query(adjustments.listManualAdjustmentsForStudent, aStudent)).toMatchObject([{ subjectId: a.subjectId }]);
});

it("scopes add-on configuration and reporting modes to the selected branch", async () => {
  const { admin, denied, a, b, foreignSchool } = await fixture();
  const { schoolId, classId, sessionId } = b.tuple;
  const extras = academic.reportCardExtras;
  const scale = { name: "Ratings", options: [{ label: "Meets expectations" }, { label: "Needs support" }] };
  const sourceId = await admin.mutation(extras.saveReportCardExtraScaleTemplate, scale);
  const branchId = await admin.mutation(extras.saveReportCardExtraScaleTemplate, { ...scale, schoolId });
  expect(await admin.query(extras.listReportCardExtraScaleTemplates, {})).toMatchObject([{ _id: sourceId }]);
  expect(await admin.query(extras.listReportCardExtraScaleTemplates, { schoolId })).toMatchObject([{ _id: branchId }]);
  await expect(admin.query(extras.listReportCardExtraScaleTemplates, { schoolId: foreignSchool })).rejects.toThrow();
  await expect(denied.query(extras.listReportCardExtraScaleTemplates, { schoolId })).rejects.toThrow(/capability/i);
  await expect(admin.mutation(extras.saveReportCardExtraScaleTemplate, { ...scale, templateId: sourceId, schoolId })).rejects.toThrow("Scale template not found");
  await expect(admin.mutation(extras.setClassReportCardExtraBundles, { schoolId, classId: a.tuple.classId, bundleIds: [] })).rejects.toThrow("Class not found");
  const modes = academic.narrativeReports;
  await expect(denied.mutation(modes.setClassModes, { schoolId, sessionId, classIds: [classId], mode: "narrative" })).rejects.toThrow(/capability/i);
  await expect(admin.mutation(modes.setClassModes, { schoolId, sessionId, classIds: [a.tuple.classId], mode: "narrative" })).rejects.toThrow("Invalid class selection");
  await admin.mutation(modes.setClassModes, { schoolId, sessionId, classIds: [classId], mode: "narrative" });
  expect(await admin.query(modes.listClassModes, { schoolId, sessionId })).toMatchObject([{ classId, mode: "narrative" }]);
  expect(await admin.query(modes.listClassModes, { sessionId: a.tuple.sessionId })).toMatchObject([{ classId: a.tuple.classId, mode: "graded" }]);
  await expect(admin.query(modes.listClassModes, { schoolId, sessionId: a.tuple.sessionId })).rejects.toThrow("Session not found");
});

it("scopes knowledge data, original upload intents and module restrictions", async () => {
  const { admin, denied, t, a, b, uploadIntentId } = await fixture();
  const { schoolId } = b.tuple;
  const topics = academic.lessonKnowledgeAdmin;
  const input = { title: "New topic", level: "Primary", subjectId: b.subjectId };
  await expect(denied.mutation(topics.createAdminKnowledgeTopic, { ...input, schoolId })).rejects.toThrow(/capability/i);
  await expect(admin.mutation(topics.createAdminKnowledgeTopic, { ...input, schoolId, subjectId: a.subjectId })).rejects.toThrow("Subject");
  const topic = await admin.mutation(topics.createAdminKnowledgeTopic, { ...input, schoolId });
  expect(await admin.query(topics.listAdminKnowledgeTopics, { schoolId })).toMatchObject([{ _id: topic._id }]);
  expect(await admin.query(topics.listAdminKnowledgeTopics, {})).toEqual([]);
  await expect(admin.mutation(academic.lessonKnowledgeIngestion.finalizeSecureKnowledgeMaterialUpload, { schoolId, uploadIntentId })).rejects.toThrow("upload was not found");
  expect((await t.run(ctx => ctx.db.get(uploadIntentId)))?.status).toBe("pending");
  await t.run(ctx => ctx.db.patch(schoolId, { features: { billing: false, admissions: false, curriculum: false, knowledgeLibrary: false } }));
  await expect(admin.query(topics.listAdminKnowledgeTopics, { schoolId })).rejects.toThrow(/not enabled/);
  await expect(admin.query(academic.curriculumAdminRead.listCurriculumImportContext, { schoolId })).rejects.toThrow(/not enabled/);
});
