/// <reference types="vite/client" />
// @vitest-environment node
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { internal } from "../../../_generated/api";
import schema from "../../../schema";
import { captureObservability } from "../../__tests__/observabilityFixtures.fixture";
import { assertPaidUsageAvailable } from "../../foundation/paidUsageGate";

vi.mock("../../foundation/paidUsageGate", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../foundation/paidUsageGate")>();
  return { ...original, assertPaidUsageAvailable: vi.fn(original.assertPaidUsageAvailable) };
});

vi.mock("../lessonKnowledgeIngestionHelpers", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lessonKnowledgeIngestionHelpers")>();
  return {
    ...original,
    // convex-test omits contentType when it stores a blob.
    normalizeKnowledgeMaterialContentType: (value: string | null | undefined) =>
      original.normalizeKnowledgeMaterialContentType(value ?? "application/pdf"),
  };
});

const modules = import.meta.glob([
  "/_generated/server.js",
  "/functions/academic/lessonKnowledge{Ingestion,OcrActions}.ts",
]);
const privateTitle = "Private lesson title from stored file";
const providerText = "Text extracted from a student's worksheet";
const providerKey = "private-test-provider-key";

async function queuedJob() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "ocr-test", createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", {
      schoolId, authId: "teacher", name: "Teacher", email: "teacher@school.test", role: "teacher", createdAt: now, updatedAt: now,
    });
    const storageId = await ctx.storage.store(new Blob(["private file bytes"], { type: "application/pdf" }));
    const materialId = await ctx.db.insert("knowledgeMaterials", {
      schoolId, ownerUserId: userId, ownerRole: "teacher", sourceType: "file_upload", storageId,
      visibility: "private_owner", reviewStatus: "approved", title: privateTitle, level: "JSS 1", topicLabel: "Fractions",
      searchStatus: "not_indexed", searchText: "", processingStatus: "queued", ingestionErrorMessage: null,
      ingestionAttemptCount: 1, labelSuggestions: [], chunkCount: 0, indexedAt: null,
      createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId,
    });
    const jobId = await ctx.db.insert("knowledgeOcrJobs", {
      schoolId, materialId, storageId, requestedByUserId: userId, provider: "openrouter_mistral_ocr",
      status: "queued", attempt: 1, maxAttempts: 3, createdAt: now, updatedAt: now,
    });
    return { schoolId, materialId, jobId, storageUrl: await ctx.storage.getUrl(storageId) };
  });
  return { t, ...ids };
}

const processJob = internal.functions.academic.lessonKnowledgeOcrActions.processKnowledgeMaterialOcrJobInternal;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reports a terminal OCR provider error without sending OCR text, bytes or requester data", async () => {
  const { t, schoolId, jobId, materialId, storageUrl } = await queuedJob();
  const captures = captureObservability(async (url) => {
    if (url === storageUrl) return new Response("private file bytes", { headers: { "content-type": "application/pdf" } });
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    return Response.json({ error: { message: providerText } }, { status: 403 });
  });
  vi.stubEnv("OPENROUTER_API_KEY", providerKey);
  vi.mocked(assertPaidUsageAvailable).mockImplementationOnce(() => undefined);

  await expect(t.action(processJob, { jobId })).resolves.toBeNull();
  expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({
    status: "failed", errorCode: "provider_auth", errorMessage: expect.stringContaining(providerText),
  });
  expect(await t.run((ctx) => ctx.db.get(materialId))).toMatchObject({ processingStatus: "ocr_needed", chunkCount: 0 });
  expect(captures).toHaveLength(1);
  expect(JSON.parse(captures[0])).toMatchObject({ event: "$exception", properties: {
    app: "convex", surface: "lesson_knowledge_ocr", function_name: "processKnowledgeMaterialOcrJobInternal",
    provider: "openrouter_mistral_ocr", operation: "ocr", error_code: "provider_auth", handled: true,
    school_id_hash: expect.any(String),
  } });
  for (const value of [privateTitle, providerText, providerKey, schoolId, "private file bytes", "teacher@school.test"]) {
    expect(captures[0]).not.toContain(value);
  }
});

it("does not report the intentional paid OCR gate", async () => {
  const { t, jobId } = await queuedJob();
  const captures = captureObservability();

  await expect(t.action(processJob, { jobId })).resolves.toBeNull();
  expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({ status: "failed" });
  expect(captures).toHaveLength(0);
});

it("still reports a terminal OCR failure when marking the job failed throws", async () => {
  const { t, jobId, storageUrl } = await queuedJob();
  const captures = captureObservability(async (url) => {
    if (url === storageUrl) return new Response("private file bytes", { headers: { "content-type": "application/pdf" } });
    // Delete the job row mid-flight so completeKnowledgeMaterialOcrJobInternal fails on patch.
    await t.run((ctx) => ctx.db.delete(jobId));
    return Response.json({ error: { message: providerText } }, { status: 502 });
  });
  vi.stubEnv("OPENROUTER_API_KEY", providerKey);
  vi.mocked(assertPaidUsageAvailable).mockImplementationOnce(() => undefined);

  await expect(t.action(processJob, { jobId })).rejects.toThrow();
  expect(captures).toHaveLength(1);
  expect(JSON.parse(captures[0])).toMatchObject({ event: "$exception", properties: {
    app: "convex", surface: "lesson_knowledge_ocr", function_name: "processKnowledgeMaterialOcrJobInternal",
    error_code: "provider_failed", $exception_message: "Knowledge material OCR failed",
  } });
  expect(captures[0]).not.toContain(providerText);
});
