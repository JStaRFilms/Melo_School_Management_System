import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { canonicalPermissionKeys } from "@school/shared";

export const rbac = api.functions.academic.rbac;
export type Workspace = FunctionReturnType<typeof rbac.getPermissionWorkspace>;
export type Member = Workspace["members"][number];
export type Configuration = FunctionReturnType<typeof rbac.getMemberPermissionConfiguration>;
export type PermissionDraft = Configuration & { factoryRoleCodes?: string[] };

export function startingRoleOptions(workspace: Workspace) {
  const persisted = workspace.templates.filter(role => role.code !== "proprietor");
  const factoryCodes = new Set(persisted.filter(role => role.scope === "global" && role.isSystem !== false).map(role => role.code));
  return [
    ...persisted.map(role => ({ ...role, factoryCode: role.scope === "global" && role.isSystem !== false ? role.code : undefined })),
    ...workspace.factoryTemplates.filter(role => role.code !== "proprietor" && !factoryCodes.has(role.code))
      .map(role => ({ ...role, _id: undefined, scope: "global" as const, factoryCode: role.code })),
  ];
}

export type StartingRole = ReturnType<typeof startingRoleOptions>[number];

export function isStartingRoleSelected(role: StartingRole, draft: PermissionDraft) {
  return (role._id !== undefined && draft.roleTemplateIds.includes(role._id)) ||
    (role.factoryCode !== undefined && draft.factoryRoleCodes?.includes(role.factoryCode) === true);
}

export function staffTitle(member: Member) {
  const title = member.displayTitle?.trim();
  if (member.isProprietor) return title && title !== "Proprietor" ? `${title} · Proprietor` : "Proprietor";
  return title || member.roleNames?.join(", ") || "Staff member";
}

const roleDescriptions: Record<string, string> = {
  proprietor: "Owns the school and controls who can manage staff access.",
  principal: "Oversees daily school operations, teaching and admissions.",
  academic_director: "Manages curriculum, subjects, timetables and grading.",
  exam_officer: "Manages assessment marks and final report cards.",
  bursar: "Manages fee plans, invoices, payments and finance reports.",
  registrar: "Manages intakes and reviews admissions applications.",
  staff_administrator: "Manages staff records, onboarding and teaching assignments.",
  classroom_teacher: "Enters marks, previews report cards, plans lessons and uses teaching resources for assigned classes.",
  gate_security: "Scans passes and checks clearance without seeing fee amounts or parent contact details.",
};

export function roleDescription(code: string) {
  return roleDescriptions[code];
}

export function permissionDiff(before: readonly string[], after: readonly string[]) {
  const previous = canonicalPermissionKeys(before);
  const next = canonicalPermissionKeys(after);
  return { added: next.filter(key => !previous.includes(key)), removed: previous.filter(key => !next.includes(key)), total: next.length };
}
