import { WORKSPACE_ROUTE_REGISTRY, type PlatformRouteArea } from "./workspace-route-registry";

export type ProductModuleKey =
  | "familyPortal"
  | "billing"
  | "curriculum"
  | "knowledgeLibrary"
  | "admissions";

export type ModuleWorkspace = "Admin" | "Teacher" | "Portal" | "Public";

export interface SchoolModuleFeatures {
  familyPortal?: boolean;
  billing?: boolean;
  curriculum?: boolean;
  knowledgeLibrary?: boolean;
  admissions?: boolean;
}

export type ResolvedSchoolModuleFeatures = Record<ProductModuleKey, boolean>;

export interface ControlledRoute {
  label: string;
  path: string;
  workspace: ModuleWorkspace;
  group: string;
  match?: "exact" | "prefix";
  requires?: ProductModuleKey;
}

export interface PlatformModuleDefinition {
  key: ProductModuleKey;
  title: string;
  shortTitle: string;
  description: string;
  badge: string;
  availability: "available" | "preview";
  iconName: "Landmark" | "BookOpenText" | "Sparkles" | "UserPlus" | "UsersRound";
  workspaceWide?: "portal";
  controlledRoutes: ControlledRoute[];
}

export interface PlatformCoreAreaDefinition {
  key: "operations" | "assessment" | "administration";
  title: string;
  description: string;
  controlledRoutes: ControlledRoute[];
}

export const NEW_SCHOOL_MODULE_DEFAULTS: ResolvedSchoolModuleFeatures = {
  familyPortal: false,
  billing: false,
  curriculum: false,
  knowledgeLibrary: false,
  admissions: false,
};

export function resolveSchoolModuleFeatures(
  features?: SchoolModuleFeatures | null,
): ResolvedSchoolModuleFeatures {
  return {
    // Preserve access for schools created before explicit module selection existed.
    familyPortal: features?.familyPortal ?? true,
    billing: features?.billing ?? true,
    curriculum: features?.curriculum ?? true,
    knowledgeLibrary: features?.knowledgeLibrary ?? true,
    admissions: features?.admissions ?? false,
  };
}

function platformRoutes(area: PlatformRouteArea): ControlledRoute[] {
  return WORKSPACE_ROUTE_REGISTRY.flatMap(({ path, workspace, platform }) => {
    if (platform?.area !== area || (workspace !== "admin" && workspace !== "teacher")) return [];
    const route: ControlledRoute = {
      path,
      workspace: workspace === "admin" ? "Admin" : "Teacher",
      label: platform.label,
      group: platform.group,
      ...(platform.match && { match: platform.match }),
    };
    return [{ route, order: platform.order }];
  }).sort((a, b) => a.order - b.order).map(({ route }) => route);
}

export const PLATFORM_CORE_AREAS: PlatformCoreAreaDefinition[] = [
  {
    key: "operations",
    title: "School operations",
    description: "Student records, staff, school structure, calendars, and day-to-day enrollment work.",
    controlledRoutes: platformRoutes("operations"),
  },
  {
    key: "assessment",
    title: "Assessments and reporting",
    description: "Exam setup, score entry, grading policy, report cards, and teacher assessment work.",
    controlledRoutes: platformRoutes("assessment"),
  },
  {
    key: "administration",
    title: "Administration and groups",
    description: "School settings, users, permissions, audit records, assets, and group membership.",
    controlledRoutes: platformRoutes("administration"),
  },
];

export const PLATFORM_MODULE_DEFINITIONS: PlatformModuleDefinition[] = [
  {
    key: "familyPortal",
    title: "Family portal",
    shortTitle: "Family Portal",
    description: "Parent and student access to results, report cards, notifications, learning resources, and billing.",
    badge: "Family access",
    availability: "available",
    iconName: "UsersRound",
    workspaceWide: "portal",
    controlledRoutes: [
      { group: "Overview", label: "Portal Dashboard", path: "/", workspace: "Portal", match: "exact" },
      { group: "Academic records", label: "Report Cards", path: "/report-cards", workspace: "Portal" },
      { group: "Academic records", label: "Result History", path: "/results", workspace: "Portal" },
      { group: "Communication", label: "Notifications", path: "/notifications", workspace: "Portal" },
      { group: "Learning", label: "Learning Topics", path: "/learning/topics", workspace: "Portal", requires: "knowledgeLibrary" },
      { group: "Finance", label: "Family Billing", path: "/billing", workspace: "Portal", requires: "billing" },
    ],
  },
  {
    key: "billing",
    title: "Finance and collections",
    shortTitle: "Finance",
    description: "Fee plans, invoices, payment instructions, usage, settlements, and the family ledger.",
    badge: "Finance",
    availability: "available",
    iconName: "Landmark",
    controlledRoutes: [
      ...platformRoutes("billing"),
      { group: "Family access", label: "Family Billing", path: "/billing", workspace: "Portal", requires: "familyPortal" },
    ],
  },
  {
    key: "curriculum",
    title: "Curriculum and teaching tools",
    shortTitle: "Teaching Tools",
    description: "Curriculum setup, lesson templates, assessment profiles, and the teacher lesson-planning workspace.",
    badge: "Teaching",
    availability: "available",
    iconName: "BookOpenText",
    controlledRoutes: platformRoutes("curriculum"),
  },
  {
    key: "knowledgeLibrary",
    title: "Knowledge and learning resources",
    shortTitle: "Knowledge",
    description: "School materials, teacher resources, assessment drafts, videos, and approved student learning topics.",
    badge: "Resources",
    availability: "available",
    iconName: "Sparkles",
    controlledRoutes: [
      ...platformRoutes("knowledgeLibrary"),
      { group: "Student resources", label: "Learning Topics", path: "/learning/topics", workspace: "Portal", requires: "familyPortal" },
    ],
  },
  {
    key: "admissions",
    title: "Online admissions",
    shortTitle: "Admissions",
    description: "Published application campaigns, applicant forms, document review, decisions, and applicant conversion.",
    badge: "Preview",
    availability: "preview",
    iconName: "UserPlus",
    controlledRoutes: [
      ...platformRoutes("admissions"),
      { group: "Applicant experience", label: "School Admissions", path: "/s/[schoolSlug]", workspace: "Public" },
      { group: "Applicant experience", label: "Application Form", path: "/s/[schoolSlug]/i/[intakeSlug]", workspace: "Public" },
      { group: "Applicant experience", label: "Applicant Account", path: "/s/[schoolSlug]/account", workspace: "Public" },
      { group: "Applicant experience", label: "Application Status", path: "/s/[schoolSlug]/applications/[publicId]", workspace: "Public" },
    ],
  },
];

function pathMatches(path: string, route: ControlledRoute) {
  if (route.match === "exact") return path === route.path;
  return path === route.path || path.startsWith(`${route.path}/`);
}

export function getDisabledProductModule(
  workspace: "admin" | "teacher" | "portal",
  path: string,
  features?: SchoolModuleFeatures | null,
): PlatformModuleDefinition | null {
  const resolved = resolveSchoolModuleFeatures(features);
  const workspaceLabel = `${workspace.charAt(0).toUpperCase()}${workspace.slice(1)}` as Exclude<ModuleWorkspace, "Public">;

  for (const module of PLATFORM_MODULE_DEFINITIONS) {
    if (resolved[module.key]) continue;
    if (module.workspaceWide === workspace) return module;
    if (
      module.controlledRoutes.some(
        (route) => route.workspace === workspaceLabel && pathMatches(path, route),
      )
    ) {
      return module;
    }
  }

  return null;
}
