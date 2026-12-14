import { defineTable } from "convex/server";
import { v } from "convex/values";

export const releaseKindValidator = v.union(v.literal("midterm_ca"), v.literal("full_term"));
const caSlot = v.union(v.literal("ca1"), v.literal("ca2"), v.literal("ca3"));
export const midtermSettingsValidator = v.object({
  includedCaSlots: v.array(caSlot),
  midtermGradingMode: v.union(v.literal("scaled_100"), v.literal("raw_ca_only")),
  reportTitle: v.string(),
  reportSubtitle: v.optional(v.string()),
});

const coverageCounts = {
  examsEnteredCount: v.number(),
  examsBlankCount: v.number(),
  status: v.union(v.literal("none_entered"), v.literal("partial"), v.literal("complete")),
};

export const examCoverageSummaryValidator = v.object({
  ...coverageCounts,
  totalStudents: v.number(),
  totalExams: v.number(),
  subjects: v.array(v.object({ ...coverageCounts, subjectId: v.id("subjects"), subjectName: v.string(), totalStudents: v.number() })),
});

export const v2MidtermReports = {
  midtermReportSettingRequests: defineTable({
    schoolId: v.id("schools"),
    termId: v.id("academicTerms"),
    actorUserId: v.id("users"),
    idempotencyKey: v.string(),
    intentKey: v.string(),
    settings: v.union(midtermSettingsValidator, v.null()),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_idempotency_key", ["schoolId", "idempotencyKey"]),
};
