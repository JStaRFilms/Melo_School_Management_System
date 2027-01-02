import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api } from "../../../_generated/api";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const { lessonKnowledgeTeacher: knowledge, lessonKnowledgeIngestion: ingestion, lessonKnowledgeAssessmentDrafts: assessment } = api.functions.academic;
const mix = { multiple_choice: 0, short_answer: 1, essay: 0, true_false: 0, fill_in_the_blank: 0 };
const level = "JSS 1";

async function setup() {
  const t = convexTest(schema, modules);
  const { rows, deniedSchoolId, foreignSchoolId } = await t.run(async ctx => {
    const [main, branch, deniedSchoolId, foreignSchoolId] = await Promise.all(["Main", "Branch", "Denied", "Foreign"].map(name =>
      ctx.db.insert("schools", { name, slug: name.toLowerCase(), status: "active", createdAt: 1, updatedAt: 1 })));
    const identity = "test|branch-planner";
    const allowed = await seedReviewedTenantOperatorWithCapabilities(ctx, [main, branch], identity, ["academic.planning.use"], { role: "teacher" });
    await seedReviewedTenantOperatorWithCapabilities(ctx, [deniedSchoolId], identity, [], { role: "teacher" });
    const rows = [];
    for (const { schoolId, userId } of allowed.memberships) {
      const name = schoolId === main ? "Main" : "Branch";
      const classId = await ctx.db.insert("classes", { schoolId, level: "secondary", name: level, gradeName: level, formTeacherId: userId, createdAt: 1, updatedAt: 1 });
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Session", startDate: 1, endDate: 100, isActive: true, createdAt: 1, updatedAt: 1 });
      const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "Term", startDate: 1, endDate: 50, isActive: true, createdAt: 1, updatedAt: 1 });
      const subjectId = await ctx.db.insert("subjects", { schoolId, name: `${name} Maths`, code: "MTH", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: 1, updatedAt: 1 });
      const audit = { createdAt: 1, updatedAt: 1, createdBy: userId, updatedBy: userId };
      const topicId = await ctx.db.insert("knowledgeTopics", { schoolId, subjectId, termId, level, title: `${name} topic`, slug: "topic", searchText: "topic", status: "active", ...audit });
      const sourceId = await ctx.db.insert("knowledgeMaterials", { schoolId, subjectId, topicId, ownerUserId: userId, ownerRole: "teacher", sourceType: "youtube_link", visibility: "private_owner", reviewStatus: "approved", title: `${name} video`, level, topicLabel: `${name} topic`, searchStatus: "indexed", searchText: "video", processingStatus: "ready", ingestionErrorMessage: null, ingestionAttemptCount: 0, labelSuggestions: [], chunkCount: 1, indexedAt: 1, ...audit });
      const profileId = await ctx.db.insert("assessmentGenerationProfiles", { schoolId, name: `${name} profile`, questionStyle: "balanced", totalQuestions: 1, questionMix: mix, allowTeacherOverrides: true, isDefault: true, isActive: true, searchText: "profile", ...audit });
      rows.push({ name, schoolId, classId, termId, subjectId, topicId, sourceId, profileId, userId });
    }
    return { rows, deniedSchoolId, foreignSchoolId };
  });
  return { t, teacher: t.withIdentity({ subject: "branch-planner", tokenIdentifier: "test|branch-planner" }), main: rows[0], branch: rows[1], deniedSchoolId, foreignSchoolId };
}

it("checks the selected school's disabled modules before returning planning or library data", async () => {
  const { t, teacher, branch } = await setup();
  const { schoolId } = branch;
  await t.run(ctx => ctx.db.patch(schoolId, {
    features: { billing: false, admissions: false, curriculum: false, knowledgeLibrary: false },
  }));
  await expect(teacher.query(knowledge.listTeacherPlanningTopicWork, { schoolId })).rejects.toThrow(/not enabled/);
  await expect(teacher.query(knowledge.listTeacherYoutubeSubmissions, { schoolId })).rejects.toThrow(/not enabled/);
  await expect(teacher.query(assessment.getTeacherAssessmentBankWorkspace, {
    schoolId, draftMode: "practice_quiz", sourceIds: [],
  })).rejects.toThrow(/not enabled/);
});

it("reads selected planning, video and assessment data, with no default-school fallback", async () => {
  const { teacher, main, branch, deniedSchoolId, foreignSchoolId } = await setup();
  const { schoolId } = branch;
  expect((await teacher.query(knowledge.listTeacherPlanningTopicWork, {})).items.map(item => item.topicId)).toEqual([main.topicId]);
  expect((await teacher.query(knowledge.listTeacherPlanningTopicWork, { schoolId })).items.map(item => item.topicId)).toEqual([branch.topicId]);
  expect((await teacher.query(knowledge.listTeacherYoutubeSubmissions, { schoolId })).materials.map(row => row._id)).toEqual([branch.sourceId]);
  await expect(teacher.query(knowledge.listTeacherPlanningTopicWork, { schoolId, subjectId: main.subjectId })).rejects.toThrow("Subject not found");
  const workspaceRequest = { schoolId, draftMode: "practice_quiz" as const, sourceIds: [branch.sourceId, main.sourceId] };
  const workspace = await teacher.query(assessment.getTeacherAssessmentBankWorkspace, workspaceRequest);
  expect(workspace.selectedSources.map(row => row._id)).toEqual([branch.sourceId]);
  expect(workspace.profiles.map(row => row._id)).toEqual([branch.profileId]);
  expect(workspace.canGenerate).toBe(false);
  await expect(teacher.query(assessment.getTeacherAssessmentBankWorkspace, {
    ...workspaceRequest, planningContext: { kind: "topic", classId: main.classId, subjectId: main.subjectId, termId: main.termId, topicId: main.topicId, level },
  })).rejects.toThrow("Topic not found");
  for (const rejectedSchoolId of [deniedSchoolId, foreignSchoolId]) {
    await expect(teacher.query(knowledge.listTeacherPlanningTopicWork, { schoolId: rejectedSchoolId })).rejects.toThrow();
    await expect(teacher.query(knowledge.listTeacherYoutubeSubmissions, { schoolId: rejectedSchoolId })).rejects.toThrow();
    await expect(teacher.query(assessment.getTeacherAssessmentBankWorkspace, { ...workspaceRequest, schoolId: rejectedSchoolId })).rejects.toThrow();
  }
});

it("writes and audits branch drafts without allowing another branch's IDs", async () => {
  vi.useFakeTimers(); // Do not dispatch queued video processing in this test.
  try {
    const { teacher, main, branch, t, deniedSchoolId } = await setup();
    const { schoolId, subjectId, termId } = branch;
    const topic = { schoolId, subjectId, termId, level, title: "A new branch topic" };
    const created = await teacher.mutation(knowledge.createTeacherKnowledgeTopic, topic);
    await expect(teacher.mutation(knowledge.createTeacherKnowledgeTopic, { ...topic, termId: main.termId })).rejects.toThrow("Academic term not found");
    await expect(teacher.mutation(knowledge.createTeacherKnowledgeTopic, { ...topic, schoolId: deniedSchoolId })).rejects.toThrow("capability");
    const link = { schoolId, subjectId, level, title: "Branch submission", topicLabel: "Maths", externalUrl: "https://www.youtube.com/watch?v=fixture1234", uploadIntent: "request_review" as const };
    const registered = await teacher.mutation(ingestion.registerKnowledgeMaterialLink, link);
    await expect(teacher.mutation(ingestion.registerKnowledgeMaterialLink, { ...link, subjectId: main.subjectId })).rejects.toThrow();
    const draft = { schoolId, subjectId, level, draftMode: "practice_quiz" as const, title: "Branch draft", sourceIds: [branch.sourceId], sourceSelectionSnapshot: "fixture", items: [], effectiveGenerationSettings: { profileId: branch.profileId, questionStyle: "balanced" as const, totalQuestions: 1, questionMix: mix, allowTeacherOverrides: true } };
    const saved = await teacher.mutation(assessment.saveTeacherAssessmentBankDraft, draft);
    const defaultBank = await teacher.mutation(assessment.saveTeacherAssessmentBankDraft, { ...draft, schoolId: undefined, subjectId: main.subjectId, sourceIds: [main.sourceId], effectiveGenerationSettings: { ...draft.effectiveGenerationSettings, profileId: main.profileId }, title: "Main draft" });
    await expect(teacher.mutation(assessment.saveTeacherAssessmentBankDraft, { ...draft, bankId: defaultBank.bankId })).rejects.toThrow();
    await expect(teacher.mutation(assessment.saveTeacherAssessmentBankDraft, { ...draft, sourceIds: [main.sourceId] })).rejects.toThrow("Cross-school");
    await expect(teacher.mutation(assessment.saveTeacherAssessmentBankDraft, { ...draft, effectiveGenerationSettings: { ...draft.effectiveGenerationSettings, profileId: main.profileId } })).rejects.toThrow();
    await t.run(async ctx => {
      expect(await ctx.db.get(created._id)).toMatchObject({ schoolId, createdBy: branch.userId });
      expect(await ctx.db.get(registered.materialId)).toMatchObject({ schoolId, ownerUserId: branch.userId });
      expect(await ctx.db.get(saved.bankId)).toMatchObject({ schoolId, ownerUserId: branch.userId });
      expect(await ctx.db.get(defaultBank.bankId)).toMatchObject({ schoolId: main.schoolId, title: "Main draft" });
    });
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
