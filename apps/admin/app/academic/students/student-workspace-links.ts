import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared";

type StudentScope = Partial<Record<"schoolId" | "classId" | "sessionId" | "termId" | "studentId", string>>;

export function studentWorkspaceHref(view: "assignments" | "editor" | "family", scope: StudentScope, tab?: "family") {
  const id = view === "assignments" ? "students" : view === "editor" ? "student-editor" : "family-profile";
  const path = WORKSPACE_ROUTE_REGISTRY.find(route => route.id === id)?.path;
  if (!path) throw new Error(`Missing route: ${id}`);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(scope)) if (value !== undefined) query.set(key, value);
  if (tab) query.set("tab", tab);
  return query.size ? `${path}?${query}` : path;
}
