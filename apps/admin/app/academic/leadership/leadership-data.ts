import { ConvexError } from "convex/values";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";

export const leadership = api.functions.academic.academicLeadership;
export const setup = api.functions.academic.academicSetup;

export type Department = FunctionReturnType<typeof leadership.listDepartments>["page"][number];
export type ClassSection = FunctionReturnType<typeof leadership.listClassSections>["page"][number];
export type Scope = Department | ClassSection;
export type Kind = "department" | "class_section";
export type Option<I extends string> = { _id: I; name: string; detail?: string };
export type Intent =
  | { kind: "department"; operation: "save"; args: FunctionArgs<typeof leadership.previewSaveDepartment> }
  | { kind: "class_section"; operation: "save"; args: FunctionArgs<typeof leadership.previewSaveClassSection> }
  | { kind: "department"; operation: "archive"; args: FunctionArgs<typeof leadership.previewArchiveDepartment> }
  | { kind: "class_section"; operation: "archive"; args: FunctionArgs<typeof leadership.previewArchiveClassSection> };

export type Preview = FunctionReturnType<typeof leadership.previewSaveDepartment>;

const staleMessage = "This scope changed since review. Review it again before saving.";
const safeMessages = new Set([
  "Choose active subjects or classes in this school.",
  "Choose active staff members in this school.",
  "Set up permissions for each Section Head before assigning them.",
  "A staff member can have at most 24 assignments of each type.",
  "This staff list is too large to open here.",
]);

export function isStaleReview(error: unknown) {
  return error instanceof ConvexError && error.data === staleMessage;
}

export function isDenied(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "object" && error.data !== null &&
    "code" in error.data && error.data.code === "FORBIDDEN";
}

export function leadershipError(error: unknown, fallback: string) {
  if (isDenied(error)) return "You don't have access to this academic leadership record.";
  if (isStaleReview(error)) return "This record changed. Review it again before you confirm.";
  return error instanceof ConvexError && typeof error.data === "string" && safeMessages.has(error.data) ? error.data : fallback;
}

export const reportFlags = [
  ["canCertifyReports", "Can certify reports"],
  ["canPublishReports", "Can publish reports"],
] as const;
