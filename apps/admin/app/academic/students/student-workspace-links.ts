import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared";

type StudentScope = Partial<Record<"schoolId" | "classId" | "sessionId" | "termId" | "studentId", string>>;

export function studentWorkspaceHref(view: "students" | "assignments" | "promotion" | "editor" | "family", scope: StudentScope & { returnTo?: string }, tab?: "family" | "new") {
  const id = view === "editor" ? "student-editor" : view === "family" ? "family-profile" : "students";
  const path = WORKSPACE_ROUTE_REGISTRY.find(route => route.id === id)?.path;
  if (!path) throw new Error(`Missing route: ${id}`);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(scope)) if (value !== undefined) query.set(key, value);
  if (tab) query.set("tab", tab);
  if (view === "assignments") query.set("view", "subjects");
  if (view === "promotion") query.set("view", "promotion");
  return query.size ? `${path}?${query}` : path;
}
