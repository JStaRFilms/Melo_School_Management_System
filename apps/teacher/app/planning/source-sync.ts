type SourceContext = {
  kind: "topic" | "exam_scope";
  classId: string;
  termId: string;
  subjectId: string;
  level: string;
  topicId?: string;
};

export function getPlanningSourceSyncKey(
  schoolId: string | undefined,
  actorId: string | undefined,
  context: SourceContext | null,
) {
  if (!schoolId || !actorId || context?.kind !== "topic" || !context.topicId) return null;
  return JSON.stringify(["teacher-planning-sources", schoolId, actorId, context.classId,
    context.termId, context.subjectId, context.level, context.topicId]);
}
