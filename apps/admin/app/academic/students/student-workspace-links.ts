import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared";

type StudentScope = Partial<Record<"schoolId" | "classId" | "sessionId" | "termId" | "studentId", string>>;
type StudentView = "students" | "assignments" | "promotion";

export function studentWorkspaceHref(view: StudentView | "editor" | "family" | "import", scope: StudentScope & { returnTo?: string } = {}, tab?: "family" | "new") {
  const id = view === "editor" ? "student-editor" : view === "family" ? "family-profile" : view === "import" ? "import-students" : "students";
  const path = WORKSPACE_ROUTE_REGISTRY.find(route => route.id === id)?.path;
  if (!path) throw new Error(`Missing route: ${id}`);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(scope)) if (value !== undefined) query.set(key, value);
  if (tab) query.set("tab", tab);
  if (view === "assignments") query.set("view", "subjects");
  if (view === "promotion") query.set("view", "promotion");
  return query.size ? `${path}?${query}` : path;
}

export function studentListReturn(raw: string | null, schoolId: string) {
  const [path, query] = raw?.split("?", 2) ?? [];
  if (path !== studentWorkspaceHref("students")) return;
  const params = new URLSearchParams(query);
  if (params.get("schoolId") !== schoolId) return;
  const classId = params.get("classId") || undefined;
  const view = classId && params.get("view");
  const list = view === "subjects" ? "assignments" : view === "promotion" ? "promotion" : "students";
  return {
    href: studentWorkspaceHref(list, { schoolId, classId, sessionId: params.get("sessionId") || undefined, termId: params.get("termId") || undefined }),
    label: list === "assignments" ? "Back to subject assignments" : list === "promotion" ? "Back to promotion" : classId ? "Back to class" : "Back to students",
  };
}
