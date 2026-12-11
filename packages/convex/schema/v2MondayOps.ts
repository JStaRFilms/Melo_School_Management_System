import { defineTable } from "convex/server";
import { v } from "convex/values";
import { absenceReasonCategory } from "./v2StaffAttendance";

export const workOrderStatus = v.union(v.literal("open"), v.literal("completed"), v.literal("cancelled"));

export const v2MondayOps = {
  teacherAbsenceDays: defineTable({
    schoolId: v.id("schools"),
    teacherId: v.id("users"),
    day: v.string(),
    absent: v.boolean(),
    version: v.number(),
    reasonCategory: v.optional(absenceReasonCategory),
    reasonNote: v.optional(v.string()),
    startMinute: v.optional(v.number()),
    endMinute: v.optional(v.number()),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_day_and_teacher_id", ["schoolId", "day", "teacherId"]),

  classTimetableSlots: defineTable({
    schoolId: v.id("schools"),
    day: v.string(),
    classId: v.id("classes"),
    teacherId: v.id("users"),
    subjectId: v.id("subjects"),
    startMinute: v.number(),
    endMinute: v.number(),
    cancelled: v.boolean(),
    coverTeacherId: v.optional(v.id("users")),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_day_and_start_minute", ["schoolId", "day", "startMinute"])
    .index("by_school_and_day_and_class_id", ["schoolId", "day", "classId"])
    .index("by_school_and_day_and_teacher_id", ["schoolId", "day", "teacherId"])
    .index("by_school_and_day_and_cover_teacher_id", ["schoolId", "day", "coverTeacherId"]),

  maintenanceVendors: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    service: v.string(),
    contact: v.optional(v.string()),
    archived: v.boolean(),
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_archived_and_name", ["schoolId", "archived", "name"]),

  maintenanceWorkOrders: defineTable({
    schoolId: v.id("schools"),
    vendorId: v.id("maintenanceVendors"),
    description: v.string(),
    status: workOrderStatus,
    version: v.number(),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_vendor_id", ["schoolId", "vendorId"]),

  maintenanceWorkOrderEvents: defineTable({
    schoolId: v.id("schools"),
    workOrderId: v.id("maintenanceWorkOrders"),
    status: workOrderStatus,
    reason: v.optional(v.string()),
    actorPersonId: v.id("persons"),
  }).index("by_school", ["schoolId"])
    .index("by_school_and_work_order_id", ["schoolId", "workOrderId"]),
};
