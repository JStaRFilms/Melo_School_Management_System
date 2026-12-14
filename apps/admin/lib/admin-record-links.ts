import { WORKSPACE_ROUTE_REGISTRY } from "@school/shared";

export type RecordKind = "student" | "staff" | "class";

export function recordProfileHref(kind: RecordKind, params: Record<string, string>) {
  const path = WORKSPACE_ROUTE_REGISTRY.find(route => route.id === `${kind}-profile`)?.path;
  if (!path) throw new Error(`Missing ${kind} profile route`);
  return `${path}?${new URLSearchParams(params)}`;
}
