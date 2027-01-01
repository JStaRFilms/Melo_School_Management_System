import { redirect } from "next/navigation";
import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared/workspace-route-registry";

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const scope = new URLSearchParams();
  for (const key of ["schoolId", "classId", "sessionId", "termId"]) {
    const value = params[key];
    if (typeof value === "string" && /^[a-z0-9]{32}$/.test(value)) scope.set(key, value);
  }
  const routeId = !scope.has("classId") ? "classes" : params.tab === "fees" ? "billing-collections"
    : params.tab === "results" ? "report-cards" : "students";
  const path = WORKSPACE_ROUTE_REGISTRY.find(route => route.id === routeId)?.path;
  if (!path) throw new Error(`Missing route: ${routeId}`);
  redirect(scope.size ? `${path}?${scope}` : path);
}
