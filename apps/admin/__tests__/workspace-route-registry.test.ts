// @vitest-environment node
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { expect, it } from "vitest";
import { ADMIN_AGENT_CONTROL_PATH, WORKSPACE_ROUTE_REGISTRY, getAccessibleWorkspaceSections, getAdminWorkspaceAccess, type WorkspaceAccessSummary } from "@school/shared";

function adminPagePaths(directory: string, segments: string[] = []): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) {
      const hidden = entry.name.startsWith("@") || /^\(.+\)$/.test(entry.name);
      return adminPagePaths(join(directory, entry.name), hidden ? segments : [...segments, entry.name]);
    }
    return entry.name === "page.tsx" ? [`/${segments.join("/")}`] : [];
  });
}

it("has an explicit registry entry for every Admin App Router page", () => {
  const directory = fileURLToPath(new URL("../app/", import.meta.url));
  const registered = new Set(WORKSPACE_ROUTE_REGISTRY
    .filter(route => route.workspace !== "teacher" && route.page !== false)
    .map(route => route.path));
  const missing = adminPagePaths(directory).filter(path => !registered.has(path));
  expect(missing.sort(), "Unregistered Admin pages").toEqual([]);
});

it("exposes Agent Control in Operations only with managed membership and an explicit Agent Control capability", () => {
  const access: WorkspaceAccessSummary = {
    state: "ready", branch: { schoolId: "school", name: "School", slug: "school", status: "active" },
    membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false }, displayTitle: null,
    effectiveCapabilities: ["staff.assignments.manage"],
    compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: null, legacyRole: null, legacyIsSchoolAdmin: false,
      adminParity: "not_applicable", legacyDefaultSchoolId: null }, teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
  };
  const route = WORKSPACE_ROUTE_REGISTRY.find(item => item.path === ADMIN_AGENT_CONTROL_PATH);
  expect(route).toMatchObject({ workspace: "admin", domain: "operations", branchScoped: true, requiresExplicitCapability: true,
    access: { requiredAny: expect.arrayContaining(["staff.assignments.manage"]), requiresManagedMembership: true } });
  expect(getAdminWorkspaceAccess(ADMIN_AGENT_CONTROL_PATH, access).state).toBe("allowed");
  expect(getAccessibleWorkspaceSections("admin", { access, branchScopedOnly: true })).toContainEqual(expect.objectContaining({
    href: ADMIN_AGENT_CONTROL_PATH, label: "Agent Control", domain: "operations", searchKeywords: expect.arrayContaining(["MCP"]),
  }));
  for (const denied of [
    { ...access, effectiveCapabilities: ["gate.scan", "ops.inventory.manage"] },
    { ...access, compatibility: { ...access.compatibility, permissionManaged: false, legacyIsSchoolAdmin: true } },
    { ...access, membership: null },
  ]) {
    expect(getAdminWorkspaceAccess(ADMIN_AGENT_CONTROL_PATH, denied).state).toBe("forbidden");
    expect(getAccessibleWorkspaceSections("admin", { access: denied })).not.toContainEqual(expect.objectContaining({ href: ADMIN_AGENT_CONTROL_PATH }));
  }
});
