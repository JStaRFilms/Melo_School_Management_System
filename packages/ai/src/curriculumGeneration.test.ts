import assert from "node:assert/strict";
import test from "node:test";
import { APICallError, RetryError } from "ai";

import { createMockCurriculumExtraction } from "./curriculum.ts";
import { reconcileCurriculumExtractionEvidence, reconcileCurriculumUnitEvidence } from "./curriculumEvidence.ts";
import { toCurriculumGenerationFailure } from "./curriculumErrors.ts";

const input = {
  subject: "Mathematics",
  level: "JSS 1",
  term: "First Term",
  pages: [{ pageNumbers: [4, 5], text: "Fractions are parts of a whole.", chunkHash: "chunk-4" }],
};

test("preserves an actionable source-evidence failure", () => {
  assert.deepEqual(
    toCurriculumGenerationFailure(new Error("No page-aware extracted source text is available")),
    {
      errorCode: "source_evidence_unavailable",
      errorMessage: "No curriculum-ready source text was found. Reprocess the material or choose another indexed source.",
    }
  );
});

test("unwraps retry errors to preserve provider rate-limit guidance", () => {
  const rateLimit = new APICallError({
    message: "rate limited",
    url: "https://openrouter.ai/api/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 429,
    isRetryable: true,
  });
  const retryError = new RetryError({
    message: "retries exhausted",
    reason: "maxRetriesExceeded",
    errors: [rateLimit],
  });
  assert.equal(toCurriculumGenerationFailure(retryError).errorCode, "provider_rate_limited");
});

test("rejects fabricated or ambiguous curriculum evidence", () => {
  const unit = createMockCurriculumExtraction(input).units[0];
  assert.equal(reconcileCurriculumUnitEvidence({ ...unit, supportingExcerpt: "Invented evidence" }, input.pages), null);
  assert.throws(() => reconcileCurriculumExtractionEvidence([
    { ...unit, sourceChunkHash: "unknown", supportingExcerpt: "Fractions" },
  ], [
    ...input.pages,
    { ...input.pages[0], chunkHash: "chunk-duplicate" },
  ]), /could not be matched/);
});

test("rejects generic evidence unrelated to the proposed unit", () => {
  const unit = createMockCurriculumExtraction(input).units[0];
  assert.equal(reconcileCurriculumUnitEvidence({
    ...unit,
    title: "Drug Abuse",
    subtopics: ["Harmful substances"],
    learningObjectives: ["Explain health consequences"],
    supportingExcerpt: "Learning objectives include classroom discussion",
  }, [{
    ...input.pages[0],
    text: "Learning objectives include classroom discussion. Fractions are parts of a whole.",
  }]), null);
  assert.equal(reconcileCurriculumUnitEvidence({
    ...unit,
    title: "Drug Abuse",
    subtopics: ["Harmful substances"],
    learningObjectives: ["Explain health consequences"],
    supportingExcerpt: "Students explain fractions using equal parts",
  }, [{
    ...input.pages[0],
    text: "Students explain fractions using equal parts.",
  }]), null);
});
