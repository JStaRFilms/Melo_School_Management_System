// @vitest-environment node
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { expect, it } from "vitest";
import { CAPABILITY_CATALOG } from "../../../packages/shared/src/capability-contract";
import { getBranchScopedWorkspaceAccess, ADMIN_AGENT_CONTROL_PATH, WORKSPACE_ROUTE_REGISTRY, getAccessibleWorkspaceSections, getAdminWorkspaceAccess, type WorkspaceAccessSummary } from "@school/shared";

function pagePaths(directory: string, segments: string[] = []): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) {
      const hidden = entry.name.startsWith("@") || /^\(.+\)$/.test(entry.name);
      return pagePaths(join(directory, entry.name), hidden ? segments : [...segments, entry.name]);
    }
    return entry.name === "page.tsx" ? [`/${segments.join("/")}`] : [];
  });
}

const selected: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", branch: { schoolId: "second", name: "Annex", slug: "annex", status: "active" },
  membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false },
  displayTitle: null, effectiveCapabilities: [...CAPABILITY_CATALOG],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "target-user", legacyRole: "admin",
    legacyIsSchoolAdmin: true, adminParity: "not_applicable", legacyDefaultSchoolId: "first" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

it.each(["admin", "teacher"] as const)("checks every %s workspace page against selected-branch access", workspace => {
  const directory = fileURLToPath(new URL(`../../${workspace}/app/`, import.meta.url));
  for (const path of pagePaths(directory)) {
    if (workspace === "teacher" && ["/invite/[token]", "/sign-in", "/forgot-password", "/reset-password", "/switch-areas"].includes(path)) continue;
    const route = WORKSPACE_ROUTE_REGISTRY.find(item => item.page !== false && item.path === path &&
      (workspace === "teacher" ? item.workspace === "teacher" : item.workspace !== "teacher"));
    expect(route, `Unregistered ${workspace} page: ${path}`).toBeDefined();
    if (route?.workspace !== workspace || route.access === "entry" || route.access === "public") continue;
    expect(route.branchScoped, `Audit and scope ${path} before exposing it on a second branch`).toBe(true);
    const url = path.replace("[publicId]", "application-example");
    expect(getBranchScopedWorkspaceAccess(workspace, url, selected).state, path).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess(workspace, url, { ...selected, membership: null }).state, path).toBe("forbidden");
  }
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
