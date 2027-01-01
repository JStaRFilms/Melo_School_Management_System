import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Id, TableNames } from "../../../_generated/dataModel";

import { assertKnowledgeMaterialUploadIsSupported, assertYouTubeUrl, chunkKnowledgeMaterialText, parsePdfPageRanges, MAX_KNOWLEDGE_MATERIAL_UPLOAD_BYTES, resolveKnowledgeMaterialDefaults, suggestKnowledgeMaterialLabels } from "../lessonKnowledgeIngestionHelpers";
import { extractReadableTextFromBuffer } from "../lessonKnowledgePdfExtraction";

function asId<TableName extends TableNames>(value: string): Id<TableName> {
  return value as Id<TableName>;
}

describe("lessonKnowledgeIngestionHelpers", () => {

  it("lets staff request a private review queue without auto-publishing", () => {
    expect(
      resolveKnowledgeMaterialDefaults({
        actor: {
          userId: asId<"users">("teacher-1"),
          schoolId: asId<"schools">("school-1"),
          role: "teacher",
          isSchoolAdmin: false,
        },
        sourceType: "file_upload",
        uploadIntent: "request_review",
      })
    ).toEqual({
      visibility: "private_owner",
      reviewStatus: "pending_review",
      processingStatus: "awaiting_upload",
    });
  });

  it("accepts supported upload content types and rejects unsupported sizes/types", () => {
    for (const contentType of [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/plain",
      "text/markdown",
      "image/png",
      "image/jpeg",
      "image/webp",
    ]) {
      expect(() =>
        assertKnowledgeMaterialUploadIsSupported({
          contentType,
          size: 1024,
        })
      ).not.toThrow();
    }

    expect(() =>
      assertKnowledgeMaterialUploadIsSupported({
        contentType: "application/vnd.microsoft.portable-executable",
        size: 1024,
      })
    ).toThrowError("Only PDF, DOCX, PPTX, TXT, MD, PNG, JPG/JPEG, and WEBP uploads are supported in the planning library right now.");

    expect(() =>
      assertKnowledgeMaterialUploadIsSupported({
        contentType: "application/pdf",
        size: MAX_KNOWLEDGE_MATERIAL_UPLOAD_BYTES + 1,
      })
    ).toThrowError("Uploaded file is too large for the planning library. Keep uploads at or below 12 MB.");
  });

  it("builds bounded chunks and label suggestions from source text", () => {
    const chunks = chunkKnowledgeMaterialText(
      "Safety in the community requires careful planning and consistent practice by teachers and students during every lesson period.",
      { chunkSize: 40, maxChunks: 3 }
    );

    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.length).toBeLessThanOrEqual(3);

    const labels = suggestKnowledgeMaterialLabels({
      title: "Community Safety Lesson Notes",
      topicLabel: "Community Safety",
      description: "Road safety, home safety, and school safety measures.",
    });

    expect(labels[0]).toBe("Community Safety");
    expect(labels).toContain("Road");
  });

  it("parses advanced PDF page range selections", () => {
    expect(parsePdfPageRanges("1")).toEqual([1]);
    expect(parsePdfPageRanges("1-5")).toEqual([1, 2, 3, 4, 5]);
    expect(parsePdfPageRanges("1-5,7-8,70-72")).toEqual([1, 2, 3, 4, 5, 7, 8, 70, 71, 72]);
    expect(parsePdfPageRanges(" 1 - 3 , 5, 3 ")).toEqual([1, 2, 3, 5]);

    expect(() => parsePdfPageRanges("0")).toThrowError();
    expect(() => parsePdfPageRanges("8-7")).toThrowError();
    expect(() => parsePdfPageRanges("1,,3")).toThrowError();
    expect(() => parsePdfPageRanges("abc")).toThrowError();
    expect(() => parsePdfPageRanges("1.5")).toThrowError();
  });

  it("accepts only YouTube urls for link registration", () => {
    expect(assertYouTubeUrl("https://www.youtube.com/watch?v=abc123")).toContain("youtube.com");
    expect(() => assertYouTubeUrl("https://example.com/video")).toThrowError(
      "Only YouTube links can be registered here"
    );
  });

  it("routes to OCR instead of indexing partial PDF text when the global parse budget expires", async () => {
    const samplePdf = readFileSync(
      new URL(
        "../../../../../docs/School curriculum example/JSS1 SOCIAL STUDIES SECOND TERM LESSON NOTES.pdf",
        import.meta.url
      )
    );

    const result = await extractReadableTextFromBuffer(samplePdf, {
      contentType: "application/pdf",
      pdfParseTimeoutMs: 1,
    });

    expect(result.status).toBe("ocr_needed");
    expect(result.text).toBe("");
    expect(result.fallbackReason).toBe("parser_error");
    expect(result.errorMessage).toContain("timed out");
  });

});
