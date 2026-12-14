import type { WorkspaceAccessSummary } from "./workspace-access";
import { getAdminWorkspaceAccess, getBranchScopedWorkspaceAccess, getLegacyWorkspaceAccess, getWorkspaceModuleDenial, getWorkspaceCapabilityDenial, isTeacherAssignmentRequiredRoute, isWorkspaceBranchScopedRoute, type WorkspaceFeatures } from "./workspace-route-access";
import { ADMIN_TASK_DESCRIPTIONS, WORKSPACE_ROUTE_REGISTRY, type AdminDomain, type LegacyNavGroup, type WorkspaceRoute } from "./workspace-route-registry";

export type WorkspaceKey = "admin" | "teacher" | "portal";

export interface WorkspaceSection {
  href: string;
  label: string;
  matchers: string[];
  legacyGroup?: LegacyNavGroup;
  domain?: AdminDomain;
  searchKeywords?: readonly string[];
  task?: string;
  classContext?: WorkspaceRoute["classContext"];
}

export interface WorkspaceDefinition {
  key: WorkspaceKey;
  label: string;
  audience: string;
  switchPath: string;
  appBasePath: string;
  available: boolean;
  description: string;
  sections: WorkspaceSection[];
}

const DEV_ORIGINS: Record<WorkspaceKey, string> = {
  admin: "http://localhost:3002",
  teacher: "http://localhost:3001",
  portal: "http://localhost:3003",
};

const TAILSCALE_DEV_PORTS: Record<WorkspaceKey, number> = {
  admin: 3402,
  teacher: 3401,
  portal: 3403,
};

function resolveTailscaleWorkspaceOrigin(currentOrigin: string, workspace: WorkspaceKey) {
  try {
    const origin = new URL(currentOrigin);
    if (origin.protocol !== "https:" || !origin.hostname.endsWith(".ts.net")) return null;
    return `${origin.protocol}//${origin.hostname}:${TAILSCALE_DEV_PORTS[workspace]}`;
  } catch {
    return null;
  }
}

function registeredSections(workspace: "admin" | "teacher"): WorkspaceSection[] {
  return WORKSPACE_ROUTE_REGISTRY.flatMap(({ workspace: owner, path, nav, domain, group, searchKeywords, classContext }) =>
    owner === workspace && nav
      ? [{ href: path, label: nav.label, matchers: nav.matchers ?? [path], legacyGroup: nav.legacyGroup, domain, searchKeywords, task: group, classContext }]
      : [],
  );
}

export const workspaceDefinitions: Record<WorkspaceKey, WorkspaceDefinition> = {
  admin: {
    key: "admin",
    label: "Admin",
    audience: "School operations",
    switchPath: "/admin/dashboard",
    appBasePath: "/admin",
    available: true,
    description: "Manage daily school operations first, with setup and maintenance close by.",
    sections: registeredSections("admin"),
  },
  teacher: {
    key: "teacher",
    label: "Teacher",
    audience: "Classroom tools",
    switchPath: "/",
    appBasePath: "/teacher",
    available: true,
    description: "Open teacher workflows for exam entry, planning, and enrollment edits.",
    sections: registeredSections("teacher"),
  },
  portal: {
    key: "portal",
    label: "Portal",
    audience: "Students & parents",
    switchPath: "/",
    appBasePath: "/portal",
    available: true,
    description: "Parent and student academic dashboard.",
    sections: [
      { href: "/", label: "Dashboard", matchers: ["/"] },
      {
        href: "/report-cards",
        label: "Report Cards",
        matchers: ["/report-cards"],
      },
      { href: "/results", label: "Result History", matchers: ["/results"] },
      {
        href: "/learning/topics",
        label: "Learning Topics",
        matchers: ["/learning/topics"],
      },
      {
        href: "/notifications",
        label: "Notifications",
        matchers: ["/notifications"],
      },
      {
        href: "/billing",
        label: "Billing",
        matchers: ["/billing"],
      },
    ],
  },
};

function isLocalhostOrigin(origin: string) {
  return ["localhost", "127.0.0.1", "0.0.0.0"].includes(new URL(origin).hostname);
}

export function getWorkspaceDefinition(workspace: WorkspaceKey) {
  return workspaceDefinitions[workspace];
}

export function getWorkspaceSections(workspace: WorkspaceKey) {
  return workspaceDefinitions[workspace].sections;
}

/** Navigation uses the same legacy/module decision as the owning layout, not guessed RBAC mappings. */
export function getAccessibleWorkspaceSections(
  workspace: WorkspaceKey,
  options: { access?: WorkspaceAccessSummary; features?: WorkspaceFeatures | null; userRole?: string | null; branchScopedOnly?: boolean; teacherHasAssignments?: boolean } = {},
) {
  if (workspace === "teacher" && options.access && !options.branchScopedOnly && getLegacyWorkspaceAccess(workspace, options.access).state !== "allowed") return [];
  return getWorkspaceSections(workspace).filter(section =>
    !(
      workspace === "teacher" &&
      options.teacherHasAssignments === false &&
      isTeacherAssignmentRequiredRoute(section.href)
    ) &&
    (!options.branchScopedOnly || isWorkspaceBranchScopedRoute(workspace, section.href)) &&
    !getWorkspaceModuleDenial(workspace, section.href, options.features) &&
    (!options.access || (workspace === "admin"
      ? getAdminWorkspaceAccess(section.href, options.access, options.branchScopedOnly).state === "allowed"
      : options.branchScopedOnly
        ? getBranchScopedWorkspaceAccess(workspace, section.href, options.access).state === "allowed"
        : !getWorkspaceCapabilityDenial(workspace, section.href, options.access))) &&
    !(workspace === "portal" && section.href === "/learning/topics" && options.userRole !== "student")
  );
}

export function groupAdminDirectorySections(sections: readonly WorkspaceSection[]) {
  const groups = new Map<string, WorkspaceSection[]>();
  for (const section of sections) {
    if (!section.task) continue;
    const group = groups.get(section.task);
    if (group) group.push(section);
    else groups.set(section.task, [section]);
  }
  return Object.entries(ADMIN_TASK_DESCRIPTIONS).flatMap(([title, description]) => {
    const links = groups.get(title);
    return links ? [{ title, description, links }] : [];
  });
}

export function isWorkspaceSectionActive(section: WorkspaceSection, pathname: string) {
  return section.matchers.some((matcher) => {
    if (matcher.endsWith("$")) {
      return pathname === matcher.slice(0, -1);
    }
    return matcher === "/" ? pathname === "/" : pathname === matcher || pathname.startsWith(`${matcher}/`);
  });
}

export function resolveWorkspaceSwitchHref(
  workspace: WorkspaceKey,
  currentOrigin?: string
) {
  const definition = workspaceDefinitions[workspace];

  if (!definition.available) {
    return null;
  }

  if (currentOrigin) {
    if (isLocalhostOrigin(currentOrigin)) {
      return `${DEV_ORIGINS[workspace]}${definition.switchPath}`;
    }

    const tailscaleOrigin = resolveTailscaleWorkspaceOrigin(currentOrigin, workspace);
    if (tailscaleOrigin) {
      return `${tailscaleOrigin}${definition.switchPath}`;
    }

    return `${currentOrigin}${definition.appBasePath}${definition.switchPath}`;
  }

  return `${DEV_ORIGINS[workspace]}${definition.switchPath}`;
}

export function getWorkspaceAreaLinks(
  currentWorkspace: WorkspaceKey,
  currentOrigin?: string
) {
  return (Object.keys(workspaceDefinitions) as WorkspaceKey[]).map((workspace) => {
    const definition = workspaceDefinitions[workspace];

    return {
      key: definition.key,
      label: definition.label,
      audience: definition.audience,
      description: definition.description,
      available: definition.available,
      current: workspace === currentWorkspace,
      href: resolveWorkspaceSwitchHref(workspace, currentOrigin),
    };
  });
}

export function getWorkspaceDefaultHref(workspace: WorkspaceKey) {
  const definition = workspaceDefinitions[workspace];
  return definition.sections.length > 0 ? definition.sections[0].href : "/";
}
