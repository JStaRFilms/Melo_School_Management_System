import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { toCurriculumGenerationFailure } from "@school/ai";
import { hasMatchingCurriculumEvidence } from "../curriculumHelpers";

describe("bounded curriculum generation evidence", () => {

  it("preserves safe provider failures through a real ConvexError boundary", () => {
    const failure = {
      errorCode: "source_context_mismatch",
      errorMessage: "The source appears to cover Second Term, but Third Term was selected.",
    };
    expect(toCurriculumGenerationFailure(new ConvexError(failure))).toEqual(failure);
  });

  it("rejects trivial excerpts even when the words occur in the source", () => {
    expect(hasMatchingCurriculumEvidence({
      title: "Fractions",
      subtopics: ["Equal parts"],
      learningObjectives: ["Compare fractions"],
      sourcePages: [3],
      sourceChunkHash: "chunk-record-id",
      supportingExcerpt: "the week topic",
      chunks: [{
        _id: "chunk-record-id",
        chunkText: "The week topic introduces fractions and equal parts.",
        pageNumbers: [3],
      }],
    })).toBe(false);
    expect(hasMatchingCurriculumEvidence({
      title: "Drug Abuse",
      subtopics: ["Harmful substances"],
      learningObjectives: ["Explain health consequences"],
      sourcePages: [3],
      sourceChunkHash: "chunk-record-id",
      supportingExcerpt: "Learning objectives include classroom discussion",
      chunks: [{
        _id: "chunk-record-id",
        chunkText: "Learning objectives include classroom discussion.",
        pageNumbers: [3],
      }],
    })).toBe(false);
  });

});
