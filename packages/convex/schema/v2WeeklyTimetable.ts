import { defineTable } from "convex/server";
import { v } from "convex/values";

export const weeklyTimetableAllocation = v.object({
  classSubjectId: v.id("classSubjects"),
  teacherId: v.optional(v.id("users")),
  weeklyMinutes: v.number(),
  slots: v.array(v.object({ weekday: v.number(), startMinute: v.number(), endMinute: v.number() })),
});

export const v2WeeklyTimetable = {
  weeklyTimetablePatterns: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    allocations: v.array(weeklyTimetableAllocation),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_class_id", ["schoolId", "classId"]),

  weeklyTimetableRuns: defineTable({
    schoolId: v.id("schools"),
    patternId: v.id("weeklyTimetablePatterns"),
    patternVersion: v.number(),
    startDay: v.string(),
    endDay: v.string(),
    slotIds: v.array(v.id("classTimetableSlots")),
  }).index("by_school", ["schoolId"]),

  weeklyTimetableOccurrences: defineTable({
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    day: v.string(),
    startMinute: v.number(),
    slotId: v.id("classTimetableSlots"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_class_id_and_day_and_start_minute", ["schoolId", "classId", "day", "startMinute"]),
};
