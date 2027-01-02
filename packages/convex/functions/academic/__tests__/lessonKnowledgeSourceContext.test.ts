import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../../../_generated/dataModel";
import { getLessonSourceContextIssue } from "../lessonKnowledgeSourceContext";

const ids = {
  subject: "subject-a" as Id<"subjects">,
  otherSubject: "subject-b" as Id<"subjects">,
  topic: "topic-a" as Id<"knowledgeTopics">,
  otherTopic: "topic-b" as Id<"knowledgeTopics">,
  class: "class-a" as Id<"classes">,
  otherClass: "class-b" as Id<"classes">,
};

const planningContext = {
  subjectId: ids.subject,
  level: "JSS 1",
  topicId: ids.topic,
  classId: ids.class,
};

function source(
  overrides: Partial<
    Pick<
      Doc<"knowledgeMaterials">,
      "subjectId" | "level" | "topicId" | "sourceType" | "visibility"
    >
  > = {}
) {
  return {
    subjectId: ids.subject,
    level: "jss 1",
    topicId: ids.topic,
    sourceType: "file_upload" as const,
    visibility: "private_owner" as const,
    ...overrides,
  };
}

describe("lesson source planning-context compatibility", () => {

  it("rejects a class-scoped source that does not include the planning class", () => {
    expect(
      getLessonSourceContextIssue({
        source: source({ subjectId: undefined, sourceType: "imported_curriculum", visibility: "class_scoped" }),
        planningContext,
        classAccess: { matchedClassIds: [ids.otherClass] },
      })
    ).toBe("The selected source is not available for the current class.");
  });

});
