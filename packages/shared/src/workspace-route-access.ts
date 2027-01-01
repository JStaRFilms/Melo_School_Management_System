import type { WorkspaceAccessSummary } from "./workspace-access";
import type { WorkspaceKey } from "./workspace-navigation";
import { normalizeCapability } from "./capability-contract";
import {
  WORKSPACE_ROUTE_REGISTRY, findAdminWorkspacePage, isWithinRoute, type RouteWorkspace,
} from "./workspace-route-registry";
import {
  getDisabledProductModule,
  type SchoolModuleFeatures,
} from "./product-modules";

export type WorkspaceFeatures = SchoolModuleFeatures;

export type WorkspaceRouteDecision =
  | { state: "allowed" }
  | { state: "loading" | "unauthenticated" | "forbidden" | "suspended" | "reconciliation_required" | "module_disabled"; message: string };

/** These shells still call legacy default-school APIs. Capabilities are not parity proof. */
export function getLegacyWorkspaceAccess(
  workspace: "admin" | "teacher",
  access: WorkspaceAccessSummary | undefined,
): WorkspaceRouteDecision {
  if (!access) return { state: "loading", message: "Checking workspace access…" };
  if (access.state === "unauthenticated") return { state: access.state, message: "Sign in to open this workspace." };
  if (access.state !== "ready") return access;
  if (access.branch.status !== "active") return { state: "suspended", message: "This school workspace is suspended." };
  const compatibility = access.compatibility;
  if (compatibility.mode === "platform") return { state: "forbidden", message: "Platform governance does not authorize school operations." };
  if (!compatibility.legacyUserId || compatibility.legacyDefaultSchoolId !== access.branch.schoolId) {
    return { state: "reconciliation_required", message: "We could not verify your access to this page for the selected branch. Contact your school administrator." };
  }
  // Preserve existing shell admission; individual admin-flag actions remain domain checks.
  const isAdmin = compatibility.legacyRole === "admin";
  if (!isAdmin && !(workspace === "teacher" && compatibility.legacyRole === "teacher")) {
    return { state: "forbidden", message: `Your account does not have access to the ${workspace} workspace. Contact your school administrator.` };
  }
  return { state: "allowed" };
}

/** Capability-reviewed exceptions to the legacy role gate for default-school routes. */
export function getDefaultSchoolWorkspaceAccess(
  workspace: "admin" | "teacher",
  path: string,
  access: WorkspaceAccessSummary | undefined,
): WorkspaceRouteDecision {
  if (standaloneRoute(normalizePath(path))) return forbiddenCapability;
  const legacyDecision = getLegacyWorkspaceAccess(workspace, access);
  if (
    legacyDecision.state !== "forbidden" ||
    !access ||
    access.state !== "ready" ||
    access.compatibility.mode === "platform" ||
    access.compatibility.permissionManaged !== true ||
    !WORKSPACE_ROUTE_REGISTRY.some(route =>
      route.workspace === workspace && route.defaultSchoolDelegation && isWithinRoute(path, route.path))
  ) {
    return legacyDecision;
  }

  return getWorkspaceCapabilityDenial(workspace, path, access) ?? { state: "allowed" };
}

type AccessWorkspace = WorkspaceKey | RouteWorkspace;
type ReadyAccess = Extract<WorkspaceAccessSummary, { state: "ready" }>;

export function isTeacherAssignmentRequiredRoute(path: string) {
  return WORKSPACE_ROUTE_REGISTRY.some(route =>
    route.workspace === "teacher" && route.requiresTeacherAssignment && isWithinRoute(path, route.path));
}

/** Routes in this allowlist pass the selected school to every mounted data operation. */
export function isWorkspaceBranchScopedRoute(workspace: AccessWorkspace, path: string) {
  const normalized = normalizePath(path);
  // A registered parent's capability can be inherited, but its data-scope
  // audit cannot. Resolve dynamic application IDs to their registered page.
  if (workspace === "admin") {
    const page = findAdminWorkspacePage(normalized);
    return page?.workspace === workspace && page.branchScoped === true;
  }
  return WORKSPACE_ROUTE_REGISTRY.some(route =>
    route.workspace === workspace && route.branchScoped &&
    (workspace === "teacher" || route.branchScopedExact ? normalized === route.path : isWithinRoute(normalized, route.path)));
}

function getCapabilityRule(workspace: RouteWorkspace, path: string) {
  const match = WORKSPACE_ROUTE_REGISTRY
    .filter(route => route.workspace === workspace && route.access !== undefined &&
      (typeof route.access === "object" && !route.access.exact
        ? isWithinRoute(path, route.path)
        : path === route.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const rule = match?.access;
  if (!match || typeof rule !== "object") return undefined;
  return rule.subpathCapabilities && path !== match.path
    ? { requiredCapabilities: rule.subpathCapabilities }
    : rule;
}

function hasRuleCapability(rule: ReturnType<typeof getCapabilityRule>, access: ReadyAccess) {
  if (!rule) return false;
  if ("requiresManagedMembership" in rule && rule.requiresManagedMembership &&
      (!access.membership || access.compatibility.mode !== "canonical" || access.compatibility.permissionManaged !== true)) return false;
  const caps = new Set(access.effectiveCapabilities.map(normalizeCapability));
  return (!rule.requiredCapabilities || rule.requiredCapabilities.every(cap => caps.has(normalizeCapability(cap)))) &&
    (!rule.requiredAny || rule.requiredAny.some(cap => caps.has(normalizeCapability(cap))));
}

const forbiddenCapability = {
  state: "forbidden",
  message: "Your current permissions do not allow this operation. Contact your school administrator.",
} as const;

/** Selected-school routes require canonical membership and exact capability evidence. */
export function getBranchScopedWorkspaceAccess(
  workspace: AccessWorkspace,
  path: string,
  access: WorkspaceAccessSummary | undefined,
): WorkspaceRouteDecision {
  path = normalizePath(path);
  const standalone = standaloneRoute(path);
  if (standalone || workspace === "gate" || workspace === "ops") {
    return getStandaloneDecision(workspace, path, access);
  }
  if (!access) return { state: "loading", message: "Checking workspace access…" };
  if (access.state === "unauthenticated") return { state: access.state, message: "Sign in to open this workspace." };
  if (access.state !== "ready") return access;
  if (access.branch.status !== "active") return { state: "suspended", message: "This school workspace is suspended." };
  if (workspace === "portal" || access.compatibility.mode === "platform" || !access.membership) {
    return { state: "forbidden", message: "Explicit active branch membership is required for this scoped route." };
  }
  if (!isWorkspaceBranchScopedRoute(workspace, path)) {
    return { state: "reconciliation_required", message: LEGACY_BRANCH_SWITCH_REASON };
  }
  if (workspace === "teacher" && WORKSPACE_ROUTE_REGISTRY.some(route =>
    route.workspace === workspace && route.path === path && route.requiresTeacherWorkspaceRole)) {
    const { legacyUserId, legacyRole } = access.compatibility;
    if (!legacyUserId || (legacyRole !== "teacher" && legacyRole !== "admin")) return forbiddenCapability;
  }
  const page = workspace === "admin" ? findAdminWorkspacePage(path) : undefined;
  if (page?.requiresSelectedAdmin) {
    const { legacyUserId, legacyRole, legacyIsSchoolAdmin } = access.compatibility;
    if (!legacyUserId || (legacyRole !== "admin" && !legacyIsSchoolAdmin)) return forbiddenCapability;
  }
  if (page?.selectedCapability) {
    if (!hasRuleCapability({ requiredCapabilities: [page.selectedCapability] }, access)) return forbiddenCapability;
    if (page.access === "legacy-only") return { state: "allowed" };
  }
  if (
    workspace === "teacher" &&
    access.compatibility.permissionManaged === false &&
    (access.compatibility.legacyRole === "teacher" ||
      access.compatibility.legacyRole === "admin")
  ) {
    return { state: "allowed" };
  }
  return hasRuleCapability(getCapabilityRule(workspace, path), access)
    ? { state: "allowed" }
    : forbiddenCapability;
}

function standaloneRoute(path: string) {
  return WORKSPACE_ROUTE_REGISTRY.find(route =>
    (route.workspace === "gate" || route.workspace === "ops") && isWithinRoute(path, route.path));
}

function getStandaloneDecision(
  workspace: AccessWorkspace,
  path: string,
  access?: WorkspaceAccessSummary,
): WorkspaceRouteDecision {
  if ((workspace !== "gate" && workspace !== "ops") || standaloneRoute(path)?.workspace !== workspace) {
    return forbiddenCapability;
  }
  if (!access) return { state: "loading", message: "Checking workspace access…" };
  if (access.state === "unauthenticated") return { state: access.state, message: "Sign in to open this workspace." };
  if (access.state !== "ready") return access;
  if (access.branch.status !== "active") return { state: "suspended", message: "This school workspace is suspended." };
  // Unmanaged legacy admins may get synthetic catalog-wide capabilities from the server.
  if (!access.membership || access.compatibility.mode !== "canonical" ||
      access.compatibility.permissionManaged !== true) return forbiddenCapability;
  return hasRuleCapability(getCapabilityRule(workspace, path), access)
    ? { state: "allowed" }
    : forbiddenCapability;
}

/** The same closed contract gates both sidebar entries and direct URLs before child mount. */
export function getWorkspaceCapabilityDenial(workspace: AccessWorkspace, path: string, access?: WorkspaceAccessSummary): WorkspaceRouteDecision | null {
  path = normalizePath(path);
  if (standaloneRoute(path) || workspace === "gate" || workspace === "ops") {
    const decision = getStandaloneDecision(workspace, path, access);
    return decision.state === "allowed" ? null : decision;
  }
  if (workspace === "portal") return null;
  if (!access || access.state !== "ready") return getLegacyWorkspaceAccess(workspace, access);
  if (access.branch.status !== "active") return { state: "suspended", message: "This school workspace is suspended." };
  if (access.compatibility.mode === "platform") return { state: "forbidden", message: "Platform governance does not authorize school operations." };
  // The dashboard and standalone routes never use historical role-only compatibility.
  if (access.compatibility.permissionManaged === false &&
      !WORKSPACE_ROUTE_REGISTRY.some(route =>
        route.workspace === workspace && route.requiresExplicitCapability && isWithinRoute(path, route.path))) return null;
  const rule = getCapabilityRule(workspace, path);
  if (!rule) return { state: "forbidden", message: "This page is not available for your account type. Contact your school administrator for access." };
  return hasRuleCapability(rule, access) ? null : forbiddenCapability;
}

/** Related links require the route's actual capability, even in a legacy workspace. */
export function hasAdminRouteCapability(path: string, access: WorkspaceAccessSummary | undefined) {
  return access?.state === "ready" && hasRuleCapability(getCapabilityRule("admin", normalizePath(path)), access);
}

export function getAdminWorkspaceAccess(
  path: string,
  access?: WorkspaceAccessSummary,
  branchScopedOnly = false,
): WorkspaceRouteDecision {
  const rule = getCapabilityRule("admin", normalizePath(path));
  if (branchScopedOnly || (rule && "requiresManagedMembership" in rule && rule.requiresManagedMembership)) {
    return getBranchScopedWorkspaceAccess("admin", path, access);
  }
  const decision = getDefaultSchoolWorkspaceAccess("admin", path, access);
  return decision.state === "allowed"
    ? getWorkspaceCapabilityDenial("admin", path, access) ?? decision
    : decision;
}

function normalizePath(path: string) {
  try {
    return decodeURI(path).replace(/\/$/, "") || "/";
  } catch {
    return path;
  }
}

function parseCallback(value: string) {
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\s\p{Cc}]/u.test(value)) return null;
  const url = new URL(value, "https://admin.invalid");
  if (url.origin !== "https://admin.invalid" || url.pathname.startsWith("//")) return null;
  return url;
}

/** Using server-derived access, prefer Admin Home, then another Admin route, Gate, and Ops. */
export function resolvePostSignInRoute(
  access: WorkspaceAccessSummary | undefined,
  { callbackUrl, branchScopedOnly = false, features }: {
    callbackUrl?: string | null;
    branchScopedOnly?: boolean;
    features?: WorkspaceFeatures | null;
  } = {},
): string | null {
  if (access?.state !== "ready" || access.branch.status !== "active") return null;
  const canOpen = (workspace: RouteWorkspace, path: string) =>
    (workspace === "admin"
      ? getAdminWorkspaceAccess(path, access, branchScopedOnly).state === "allowed"
      : getWorkspaceCapabilityDenial(workspace, path, access) === null) &&
    (features === undefined || !getWorkspaceModuleDenial(workspace, path, features));

  if (callbackUrl) {
    const url = parseCallback(callbackUrl);
    const path = url && normalizePath(url.pathname);
    const route = path && findAdminWorkspacePage(path);
    if (url && path && route && route.access !== "entry" && route.access !== "public" && canOpen(route.workspace, url.pathname)) {
      return `${url.pathname}${url.search}${url.hash}`;
    }
  }

  const destinations = WORKSPACE_ROUTE_REGISTRY.filter(route =>
    route.workspace !== "teacher" && route.page !== false &&
    route.access !== "entry" && route.access !== "public" && !route.path.includes("["));
  return destinations.find(route => canOpen(route.workspace, route.path))?.path ?? null;
}

/** The same module contract hides navigation and blocks direct routes before child content mounts. */
export function getWorkspaceModuleDenial(
  workspace: AccessWorkspace,
  path: string,
  features?: WorkspaceFeatures | null,
): WorkspaceRouteDecision | null {
  const disabledModule = getDisabledProductModule(workspace, normalizePath(path), features);
  return disabledModule
    ? {
        state: "module_disabled",
        message: `${disabledModule.title} is not enabled for this school. Contact your platform manager to request access.`,
      }
    : null;
}

export const LEGACY_BRANCH_SWITCH_REASON = "Branch switching is unavailable on this page. Return to your default branch to open it.";

/** U3a supplies the awaited save/discard/stay implementation. Router/account callers use the same seam. */
export type WorkspaceDeparture =
  | { kind: "link" | "router" | "workspace"; href: string }
  | { kind: "branch"; schoolId: string }
  | { kind: "account" | "sign_out" };
export type RequestWorkspaceDeparture = (departure: WorkspaceDeparture) => Promise<boolean>;
