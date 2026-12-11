import { defineTable } from "convex/server";
import { v } from "convex/values";

export const absenceReasonCategory = v.union(
  v.literal("sick"), v.literal("official_duty"), v.literal("personal"), v.literal("training"), v.literal("other"),
);
export const confirmedAttendanceStatus = v.union(v.literal("present"), v.literal("late"), v.literal("absent"));
export const staffAttendanceStatus = v.union(confirmedAttendanceStatus, v.literal("no_clock_in"));

export const v2StaffAttendance = {
  staffArrivalRules: defineTable({
    schoolId: v.id("schools"),
    expectedArrivalMinute: v.number(),
    lateGraceMinutes: v.number(),
    absentCutoffMinute: v.optional(v.number()),
    updatedByPersonId: v.id("persons"),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_school", ["schoolId"]),

  staffAttendanceDaily: defineTable({
    schoolId: v.id("schools"),
    staffUserId: v.optional(v.id("users")),
    staffMembershipId: v.optional(v.id("branchMemberships")),
    day: v.string(),
    status: staffAttendanceStatus,
    clockInAt: v.optional(v.number()),
    clockOutAt: v.optional(v.number()),
    reasonCategory: v.optional(absenceReasonCategory),
    reasonNote: v.optional(v.string()),
    source: v.union(v.literal("clock_in"), v.literal("absence"), v.literal("admin_override")),
    updatedByPersonId: v.id("persons"),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_day", ["schoolId", "day"])
    .index("by_school_and_day_and_staff_user_id", ["schoolId", "day", "staffUserId"]),
};
