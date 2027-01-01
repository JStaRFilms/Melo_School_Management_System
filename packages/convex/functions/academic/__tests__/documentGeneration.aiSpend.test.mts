/// <reference types="vite/client" />
import { api, internal } from "../../../_generated/api";
import { NoObjectGeneratedError } from "ai";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { captureObservability } from "../../__tests__/observabilityFixtures.fixture";
import type { Id } from "../../../_generated/dataModel";

const mock = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("ai", async original => ({ ...await original<typeof import("ai")>(), generateObject: mock.generate }));
const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const model = "nvidia/nemotron-3-super-120b-a12b:free";
const result = { object: { title: "Algebra lesson", subject: "Mathematics", level: "JSS 1", topic: "Algebra", sections: [{ sectionId: "content", label: "Content", content: "Worked examples with clear explanations and practice." }], sourceNotes: ["Source used"] }, usage: { inputTokens: 20, outputTokens: 10 }, response: { id: "openrouter-response-1" } };
beforeEach(() => { mock.generate.mockReset(); mock.generate.mockResolvedValue(result); });
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
async function setup(moduleMap = modules) {
  const t = convexTest(schema, moduleMap);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "ai-school", status: "active", createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other-ai-school", status: "active", createdAt: now, updatedAt: now });
    const token = "test|ai-teacher";
    const personId = await ctx.db.insert("persons", { authTokenIdentifier: token, email: "ai@test.invalid", name: "Teacher", status: "active", createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", { schoolId, authId: "ai-teacher", authTokenIdentifier: token, personId, email: "ai@test.invalid", name: "Teacher", role: "teacher", createdAt: now, updatedAt: now });
    const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId, status: "active", isDefaultBranch: true, joinedAt: now, updatedAt: now });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "academic.planning.use", grantedAt: now });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Mathematics", code: "MTH", createdAt: now, updatedAt: now });
    const sourceId = await ctx.db.insert("knowledgeMaterials", { schoolId, ownerUserId: userId, ownerRole: "teacher", sourceType: "file_upload", visibility: "private_owner", reviewStatus: "approved", title: "Algebra source", subjectId, level: "JSS 1", topicLabel: "Algebra", searchStatus: "indexed", searchText: "algebra", processingStatus: "ready", ingestionErrorMessage: null, ingestionAttemptCount: 0, labelSuggestions: [], chunkCount: 1, indexedAt: now, createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId });
    const chunkId = await ctx.db.insert("knowledgeMaterialChunks", { schoolId, materialId: sourceId, chunkIndex: 0, chunkText: "Algebra is a branch of mathematics. Solve x + 2 = 5 with inverse operations.", searchText: "algebra solve", visibility: "private_owner", reviewStatus: "approved", searchStatus: "indexed", tokenEstimate: 30, createdAt: now, updatedAt: now });
    const assessmentProfileId = await ctx.db.insert("assessmentGenerationProfiles", { schoolId, name: "One question", questionStyle: "balanced", totalQuestions: 1, questionMix: { multiple_choice: 0, short_answer: 1, essay: 0, true_false: 0, fill_in_the_blank: 0 }, allowTeacherOverrides: true, isDefault: true, isActive: true, searchText: "one question", createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId });
    const templateId = await ctx.db.insert("instructionTemplates", { schoolId, templateKey: "lesson_default", outputType: "lesson_plan", title: "Lesson template", templateScope: "school_default", isSchoolDefault: true, requiredSectionIds: ["content"], sectionDefinitions: [{ id: "content", label: "Content", order: 0, required: true }], objectiveMinimums: { minimumObjectives: 0, minimumSourceMaterials: 1, minimumSections: 1 }, searchText: "lesson", isActive: true, createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId });
    const rate = { currency: "NGN", perStudentMinor: 100, setupMinor: 0, minimumMinor: 0, discountBps: 0, bands: [], cadence: "termly" as const, proration: "none" as const };
    const rateVersionId = await ctx.db.insert("commercialRateVersions", { code: "ai", name: "AI", version: 1, effectiveFrom: now - 1000, rate, createdAt: now });
    const contractId = await ctx.db.insert("commercialContracts", { schoolId, rateVersionId, rate, code: "ai", version: 1, effectiveFrom: now - 1000, effectiveTo: now + 3_600_000, setupHandling: "waived", setupReason: "fixture", createdAt: now });
    const entitlement = { allowances: [{ meterType: "ai_tokens" as const, baseUnits: 500_000, graceUnits: 0 }], warningPercent: 50, criticalPercent: 75, hardStopPercent: 100, maxFileSizeBytes: 100, maxPagesPerOperation: 1, profiles: [{ task: "teacher_lesson_plan" as const, meterType: "ai_tokens" as const, unitsPerItem: 100_000, maxItems: 1, modelProfile: model }, { task: "teacher_assessment" as const, meterType: "ai_tokens" as const, unitsPerItem: 100_000, maxItems: 1, modelProfile: "openai/gpt-oss-120b:free" }] };
    const versionId = await ctx.db.insert("usageEntitlementVersions", { code: "ai", name: "AI", version: 1, effectiveFrom: now - 1000, entitlement, createdAt: now });
    const cycleId = await ctx.db.insert("usageCycles", { schoolId, contractId, entitlementVersionId: versionId, code: "ai", version: 1, entitlement, startAt: now - 1000, endAt: now + 3_600_000, status: "active", createdAt: now });
    const meterId = await ctx.db.insert("usageMeterAllocations", { schoolId, cycleId, meterType: "ai_tokens", allocatedUnits: 500_000, consumedUnits: 0, reservedUnits: 0, resetCadence: "termly", lastResetAt: now, updatedAt: now });
    return { schoolId, otherSchoolId, sourceId, chunkId, templateId, meterId, membershipId, assessmentProfileId, subjectId };
  });
  const teacher = t.withIdentity({ subject: "ai-teacher", tokenIdentifier: "test|ai-teacher" });
  const other = t.withIdentity({ subject: "stranger", tokenIdentifier: "test|stranger" });
  const request = { outputType: "lesson_plan", sourceIds: [ids.sourceId], targetTopicLabel: "Algebra" };
  async function quote() { return await teacher.action(api.functions.academic.documentGeneration.quoteTeacherLessonPlanDraft, { ...request, idempotencyKey: crypto.randomUUID().replaceAll("-", "") }) as { attemptId: Id<"usageOperationAttempts">; estimate: number }; }
  async function confirm(attemptId: Id<"usageOperationAttempts">, estimate: number) { await teacher.mutation(api.functions.academic.aiSpend.confirm, { attemptId, expectedUnits: estimate, confirmation: "CONFIRM" }); }
  return { ...ids, t, teacher, other, request, quote, confirm };
}
it("keeps a claimed hold through quote expiry and stages a slow result after the dispatch watchdog", async () => {
  const f = await setup();
  const quoted = await f.quote();
  const attempt = await f.t.run(ctx => ctx.db.get(quoted.attemptId));
  if (!attempt?.expiresAt) throw new Error("missing expiry");
  const clock = Date.now;
  try {
    Date.now = () => attempt.expiresAt! - 500;
    await f.confirm(quoted.attemptId, quoted.estimate);
    mock.generate.mockImplementationOnce(async () => {
      Date.now = () => attempt.expiresAt! + 10_000;
      await f.t.mutation(internal.functions.academic.aiSpend.expire, { attemptId: quoted.attemptId });
      expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId }))
        .toMatchObject({ status: "dispatch_started" });
      expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: quoted.estimate });
      await f.t.mutation(internal.functions.academic.aiSpend.watchDispatch, { attemptId: quoted.attemptId });
      expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId }))
        .toMatchObject({ status: "needs_reconciliation" });
      return result;
    });
    const saved = await f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft,
      { attemptId: quoted.attemptId }) as { artifactId: string };
    expect(saved.artifactId).toBeTruthy();
    expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId }))
      .toMatchObject({ status: "settled", actualUnits: 30, resultId: saved.artifactId });
    expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: 0, consumedUnits: 30 });
    expect(mock.generate).toHaveBeenCalledTimes(1);
  } finally { Date.now = clock; }
});
for (const editTiming of ["during_provider", "before_recovery"] as const) {
}
for (const scenario of [
  { draftMode: "practice_quiz" as const, mix: { multiple_choice: 3, short_answer: 4, essay: 1, true_false: 1, fill_in_the_blank: 1 }, outputCap: 4256 },
  { draftMode: "exam_draft" as const, mix: { multiple_choice: 16, short_answer: 0, essay: 0, true_false: 2, fill_in_the_blank: 2 }, outputCap: 7104 },
]) {
  it(`budgets a normal ${scenario.draftMode} mix and uses its confirmed output cap`, async () => {
    const f = await setup();
    const count = Object.values(scenario.mix).reduce((sum, value) => sum + value, 0);
    const settings = { profileId: f.assessmentProfileId, questionStyle: "balanced" as const, totalQuestions: count,
      questionMix: scenario.mix, allowTeacherOverrides: true };
    const questions = Array.from({ length: count }, (_, index) => ({ number: index + 1, prompt: `Question ${index + 1}`,
      answer: "Answer", explanation: "Explanation with working", difficulty: "easy", marks: 2, tags: ["algebra"] }));
    const common = { title: "Algebra questions", subject: "Mathematics", level: "JSS 1", topic: "Algebra",
      answerKeyNotes: "Review answers", sourceNotes: ["Source"] };
    const object = scenario.draftMode === "exam_draft"
      ? { ...common, examMode: "class exam", timeLimitMinutes: 40, instructions: ["Answer all"],
        sections: [{ title: "Questions", instructions: ["Work carefully"], questions }] }
      : { ...common, blueprint: "Mixed questions", questions };
    mock.generate.mockResolvedValueOnce({ object, usage: { inputTokens: 40, outputTokens: 50 }, response: { id: "mixed-response" } });
    const quoted = await f.teacher.action(api.functions.academic.documentGeneration.quoteTeacherAssessmentDraft,
      { draftMode: scenario.draftMode, sourceIds: [f.sourceId], targetTopicLabel: "Algebra",
        effectiveGenerationSettings: settings, idempotencyKey: `mixed-${scenario.draftMode}` });
    await f.confirm(quoted.attemptId, quoted.estimate);
    const saved = await f.teacher.action(api.functions.academic.documentGeneration.generateTeacherAssessmentDraft,
      { attemptId: quoted.attemptId }) as { itemCount: number };
    expect(saved.itemCount).toBe(count);
    expect(mock.generate).toHaveBeenCalledTimes(1);
    const call = mock.generate.mock.calls[0][0];
    expect(call).toMatchObject({ maxOutputTokens: scenario.outputCap, maxRetries: 0 });
    const schema = JSON.stringify(await call.schema.jsonSchema);
    const inputBytes = new TextEncoder().encode(call.system + call.prompt + schema).length;
    expect(quoted.estimate).toBeGreaterThanOrEqual(inputBytes * 16 + scenario.outputCap + 2048);
    expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ consumedUnits: 90, reservedUnits: 0 });
  });
}
it("immediately releases a rate-denied reservation without any provider charge", async () => {
  const f = await setup();
  for (let i = 0; i < 10; i += 1) {
    const admitted = await f.teacher.mutation(api.functions.academic.lessonKnowledgeRateLimits.consumeTeacherLessonPlanGenerationLimit, {});
    expect(admitted.allowed).toBe(true);
  }
  const quoted = await f.quote(); await f.confirm(quoted.attemptId, quoted.estimate);
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft,
    { attemptId: quoted.attemptId })).rejects.toThrow("Rate limit exceeded");
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId }))
    .toMatchObject({ status: "cancelled", actualUnits: null });
  expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: 0, consumedUnits: 0 });
  expect(await f.t.run(ctx => ctx.db.query("usageEvents").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).take(5))).toHaveLength(0);
  const counters = await f.t.run(ctx => ctx.db.query("rateLimitCounters")
    .withIndex("by_school_and_action", q => q.eq("schoolId", f.schoolId).eq("action", "teacher_lesson_plan_generation")).take(5));
  expect(counters).toHaveLength(2);
  expect(counters.every(counter => counter.count === 10)).toBe(true);
  expect(mock.generate).not.toHaveBeenCalled();
});
it("does not release a reservation after it was claimed", async () => {
  const f = await setup();
  const quoted = await f.quote(); await f.confirm(quoted.attemptId, quoted.estimate);
  const attempt = await f.t.run(ctx => ctx.db.get(quoted.attemptId));
  if (!attempt?.requestDigest || !attempt.modelId) throw new Error("missing bound attempt");
  await f.teacher.mutation(internal.functions.academic.aiSpend.claim,
    { attemptId: quoted.attemptId, digest: attempt.requestDigest, modelId: attempt.modelId });
  await expect(f.teacher.mutation(api.functions.academic.aiSpend.cancel,
    { attemptId: quoted.attemptId })).rejects.toThrow("cannot be cancelled");
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId }))
    .toMatchObject({ status: "dispatch_started" });
  expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: quoted.estimate, consumedUnits: 0 });
});
it("rejects a reused quote key for changed inputs, direct generation args and revoked capability", async () => {
  const f = await setup();
  const quote = await f.teacher.action(api.functions.academic.documentGeneration.quoteTeacherLessonPlanDraft, { ...f.request, idempotencyKey: "bound-request-001" }) as { attemptId: Id<"usageOperationAttempts">; estimate: number };
  await expect(f.teacher.action(api.functions.academic.documentGeneration.quoteTeacherLessonPlanDraft, { ...f.request, targetTopicLabel: "Geometry", idempotencyKey: "bound-request-001" })).rejects.toThrow("different work");
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft, f.request as never)).rejects.toThrow();
  await f.confirm(quote.attemptId, quote.estimate);
  await f.t.run(ctx => ctx.db.patch(f.membershipId, { status: "suspended" }));
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft, { attemptId: quote.attemptId })).rejects.toThrow();
  expect(mock.generate).not.toHaveBeenCalled();
});
it("settles measured usage even when draft save fails, then recovers without dispatch", async () => {
  const f = await setup();
  const quoted = await f.quote(); await f.confirm(quoted.attemptId, quoted.estimate);
  mock.generate.mockImplementationOnce(async () => {
    await f.t.run(ctx => ctx.db.patch(f.subjectId, { isArchived: true }));
    return result;
  });
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft, { attemptId: quoted.attemptId })).rejects.toThrow();
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId })).toMatchObject({ status: "settled", actualUnits: 30, resultId: null });
  expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: 0, consumedUnits: 30 });
  await f.t.run(ctx => ctx.db.patch(f.subjectId, { isArchived: false }));
  const fakeSave = { artifactId: null, expectedRevisionNumber: 0, outputType: "lesson_plan" as const, title: "Forged output", documentState: "# Not from provider", plainText: "Not from provider", sourceIds: [f.sourceId], subjectId: f.subjectId, level: "JSS 1", topicLabel: "Algebra", revisionKind: "generated" as const };
  await expect(f.teacher.mutation(api.functions.academic.lessonKnowledgeLessonPlans.saveTeacherInstructionArtifactDraft, { ...fakeSave, attemptId: quoted.attemptId } as never)).rejects.toThrow();
  expect(await f.t.run(ctx => ctx.db.query("aiGenerationResults").withIndex("by_attempt", q => q.eq("attemptId", quoted.attemptId)).unique())).not.toBeNull();
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId })).toMatchObject({ resultId: null });
  const saved = await f.teacher.action(api.functions.academic.documentGeneration.recoverTeacherGenerationDraft, { attemptId: quoted.attemptId }) as { artifactId: Id<"instructionArtifacts">; revisionNumber: number };
  expect(saved.artifactId).toBeTruthy();
  expect(await f.t.run(ctx => ctx.db.query("aiGenerationResults").withIndex("by_attempt", q => q.eq("attemptId", quoted.attemptId)).unique())).toBeNull();
  expect(mock.generate).toHaveBeenCalledTimes(1);
  expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: 0, consumedUnits: 30 });
  const events = await f.t.run(ctx => ctx.db.query("usageEvents").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).take(5));
  expect(events).toHaveLength(1);
  expect(await f.teacher.action(api.functions.academic.documentGeneration.recoverTeacherGenerationDraft, { attemptId: quoted.attemptId })).toMatchObject({ resultId: saved.artifactId });
  const manual = await f.teacher.mutation(api.functions.academic.lessonKnowledgeLessonPlans.saveTeacherInstructionArtifactDraft,
    { ...fakeSave, artifactId: saved.artifactId, expectedRevisionNumber: saved.revisionNumber, revisionKind: "manual_save" });
  expect(manual.revisionNumber).toBe(saved.revisionNumber + 1);
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId })).toMatchObject({ resultId: saved.artifactId });
});
it("settles failed SDK NoObject usage, reports the failure and never replays it", async () => {
  const f = await setup();
  const quoted = await f.quote(); await f.confirm(quoted.attemptId, quoted.estimate);
  const captures = captureObservability();
  const privateResponse = "Private draft for Algebra lesson";
  mock.generate.mockRejectedValueOnce(new NoObjectGeneratedError({ message: privateResponse, text: privateResponse,
    response: { id: "sdk-failed-1", timestamp: new Date(), modelId: model },
    usage: { inputTokens: 12, outputTokens: 7 } as never, finishReason: "error" }));
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft, { attemptId: quoted.attemptId })).rejects.toThrow();
  expect(await f.teacher.query(api.functions.academic.aiSpend.status, { attemptId: quoted.attemptId })).toMatchObject({ status: "settled", actualUnits: 19, outcome: "failed" });
  expect(await f.t.run(ctx => ctx.db.get(f.meterId))).toMatchObject({ reservedUnits: 0, consumedUnits: 19 });
  const attempt = await f.t.run(ctx => ctx.db.get(quoted.attemptId));
  expect(attempt?.evidence).toContain("sdk:no-object:provider:sdk-failed-1");
  await expect(f.teacher.action(api.functions.academic.documentGeneration.generateTeacherLessonPlanDraft, { attemptId: quoted.attemptId })).rejects.toThrow("never replay");
  expect(mock.generate).toHaveBeenCalledTimes(1);
  expect(captures).toHaveLength(1);
  expect(JSON.parse(captures[0])).toMatchObject({ event: "$exception", properties: {
    surface: "document_generation", function_name: "generateTeacherLessonPlanDraft", provider: "openrouter",
    operation: "teacher_lesson_plan", error_code: "generation_failed", handled: true, school_id_hash: expect.any(String),
  } });
  for (const value of [privateResponse, "Solve x + 2 = 5", "sdk-failed-1", f.schoolId, quoted.attemptId]) {
    expect(captures[0]).not.toContain(value);
  }
});
