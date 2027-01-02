import { describe, expect, it } from "vitest";
import { getPerSourceExcerptCharacterLimit } from "../instructionGenerationRules";
import { instructionTemplateResolutionKeys, normalizeInstructionTemplateSections, selectInstructionTemplateBucket } from "../lessonKnowledgeTemplatesHelpers";
import type { Id } from "../../../_generated/dataModel";

const sections = [
  { id: "objectives", label: "Learning Objectives", required: true },
  { id: "optional", label: "Instructional Materials", required: false },
];

describe("instruction generation minimums", () => {
  it("reserves prompt budget across every selected source", () => {
    expect(getPerSourceExcerptCharacterLimit(12, 12_000, 1_800)).toBe(1_000);
    expect(getPerSourceExcerptCharacterLimit(4, 12_000, 1_800)).toBe(1_800);
    expect(getPerSourceExcerptCharacterLimit(0, 12_000, 1_800)).toBe(1_800);
  });

});

describe("template section normalization", () => {
  it("preserves guidance and format without adding them to generated content", () => {
    const normalized = normalizeInstructionTemplateSections({ outputType: "lesson_plan", sections: [
      { label: "Learning Objectives", required: true, minimumWordCount: 30, guidance: "  Make objectives observable.  ", formatHint: "bullets" },
      { label: "Optional", required: false, minimumWordCount: null, guidance: null, formatHint: null },
    ] });
    expect(normalized.sectionDefinitions[0]).toMatchObject({ guidance: "Make objectives observable.", formatHint: "bullets" });
    expect(normalized.sectionDefinitions[1]).not.toHaveProperty("guidance");
  });
});

describe("template fallback keys", () => {
  it("orders exact scopes and never uses another level's subject-and-level key as fallback", () => {
    const keys = instructionTemplateResolutionKeys({ outputType: "lesson_plan", subjectId: "math" as Id<"subjects">, level: " JSS  1 " });
    expect(keys.map((bucket) => bucket.scope)).toEqual(["subject_and_level", "subject_only", "level_only", "school_default"]);
    expect(keys.map((bucket) => bucket.key)).toEqual(["lesson_plan:subject_and_level:math:jss 1", "lesson_plan:subject_only:math", "lesson_plan:level_only:jss 1", "lesson_plan:school_default"]);
    const records = [
      { templateKey: "lesson_plan:subject_and_level:math:jss 2", templateScope: "subject_and_level", outputType: "lesson_plan", isActive: true, updatedAt: 2, title: "Wrong level" },
      { templateKey: "lesson_plan:subject_and_level:english:jss 1", templateScope: "subject_and_level", outputType: "lesson_plan", isActive: true, updatedAt: 3, title: "Wrong subject" },
      { templateKey: "lesson_plan:subject_only:math", templateScope: "subject_only", outputType: "lesson_plan", isActive: true, updatedAt: 1, title: "Correct subject fallback" },
    ];
    expect(selectInstructionTemplateBucket(records, keys[0], "lesson_plan")).toBeNull();
    expect(selectInstructionTemplateBucket(records, keys[1], "lesson_plan")?.title).toBe("Correct subject fallback");
    expect(selectInstructionTemplateBucket(records, keys[2], "lesson_plan")).toBeNull();
  });
});
