import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { canonicalPermissionKeys } from "@school/shared";

export const rbac = api.functions.academic.rbac;
export type Workspace = FunctionReturnType<typeof rbac.getPermissionWorkspace>;
export type Member = Workspace["members"][number];
export type Configuration = FunctionReturnType<typeof rbac.getMemberPermissionConfiguration>;
export type Template = Workspace["templates"][number];

export function staffTitle(member: Member) {
  return member.isProprietor ? "Proprietor" : member.displayTitle || member.roleNames?.join(", ") || "Staff member";
}

const roleDescriptions: Record<string, string> = {
  proprietor: "Owns the school and controls who can manage staff access.",
  principal: "Oversees daily school operations, teaching and admissions.",
  academic_director: "Manages curriculum, subjects, timetables and grading.",
  exam_officer: "Manages assessment marks and final report cards.",
  bursar: "Manages fee plans, invoices, payments and finance reports.",
  registrar: "Manages intakes and reviews admissions applications.",
  staff_administrator: "Manages staff records, onboarding and teaching assignments.",
};

export function roleDescription(code: string) {
  return roleDescriptions[code];
}

export function permissionDiff(before: readonly string[], after: readonly string[]) {
  const previous = canonicalPermissionKeys(before);
  const next = canonicalPermissionKeys(after);
  return { added: next.filter(key => !previous.includes(key)), removed: previous.filter(key => !next.includes(key)), total: next.length };
}
