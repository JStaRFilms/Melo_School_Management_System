import { defineTable } from "convex/server";
import { v } from "convex/values";

export const v2TeacherSignatures = {
  teacherSignatureAssets: defineTable({
    schoolId: v.id("schools"),
    userId: v.id("users"),
    storageId: v.id("_storage"),
    retained: v.boolean(),
  })
    .index("by_school", ["schoolId"])
    .index("by_storage", ["storageId"]),
};
