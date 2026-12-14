import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { WORKSPACE_ROUTE_REGISTRY } from "../../shared/src/workspace-route-registry";
import { resolveActiveMembership } from "./academic/auth";
import { getContextCapabilities, normalizeCapability, type PermissionCapability } from "./academic/rbac";

export const adminScopeArgs = {
  schoolId: v.id("schools"),
  branchId: v.optional(v.id("schools")),
};

export async function resolveAdminReadScope(
  ctx: QueryCtx,
  { schoolId, branchId }: { schoolId: Id<"schools">; branchId?: Id<"schools"> },
) {
  // Branches are schools in storage. A branch context must never redirect a read
  // away from the school selected by the caller.
  if (branchId !== undefined && branchId !== schoolId) {
    throw new ConvexError({ code: "FORBIDDEN", message: "Select a branch in the current school workspace" });
  }
  const actor = await resolveActiveMembership(ctx, schoolId);
  if (actor.isPlatformAdmin) {
    throw new ConvexError({ code: "FORBIDDEN", message: "School workspace access required" });
  }
  const capabilities = new Set((await getContextCapabilities(ctx, actor)).map(normalizeCapability));
  const isSchoolAdmin = actor.role === "admin" ||
    (actor.userId !== undefined && (await ctx.db.get("users", actor.userId))?.isSchoolAdmin === true);
  return { actor, isSchoolAdmin, can: (capability: PermissionCapability) => capabilities.has(capability) };
}

export function adminPath(routeId: string) {
  const route = WORKSPACE_ROUTE_REGISTRY.find(entry => entry.workspace === "admin" && entry.id === routeId);
  if (!route) throw new Error(`Unknown Admin route: ${routeId}`);
  return route.path;
}
