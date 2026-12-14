import { WORKSPACE_ROUTE_REGISTRY, type PlatformRouteArea, type RouteWorkspace } from "./workspace-route-registry";

export type ProductModuleKey =
  | "familyPortal"
  | "billing"
  | "curriculum"
  | "knowledgeLibrary"
  | "admissions"
  | "collectionsV2"
  | "bulkCertification"
  | "admissionsCapacity"
  | "gateAttendance"
  | "opsFinance"
  | "mondayOps"
  | "payroll";

export type ModuleWorkspace = "Admin" | "Teacher" | "Portal" | "Gate" | "Ops" | "Public";

export interface SchoolModuleFeatures {
  familyPortal?: boolean;
  billing?: boolean;
  curriculum?: boolean;
  knowledgeLibrary?: boolean;
  admissions?: boolean;
  collectionsV2?: boolean;
  bulkCertification?: boolean;
  admissionsCapacity?: boolean;
  gateAttendance?: boolean;
  opsFinance?: boolean;
  mondayOps?: boolean;
  payroll?: boolean;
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

export type ModuleIconName =
  | "Landmark"
  | "BookOpenText"
  | "Sparkles"
  | "UserPlus"
  | "UsersRound"
  | "Coins"
  | "FileCheck2"
  | "ClipboardCheck"
  | "ShieldCheck"
  | "Receipt"
  | "CalendarClock"
  | "Wallet";

export interface PlatformModuleDefinition {
  key: ProductModuleKey;
  title: string;
  shortTitle: string;
  description: string;
  badge: string;
  availability: "available" | "preview";
  iconName: ModuleIconName;
  workspaceWide?: "portal" | "gate" | "ops";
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
  collectionsV2: false,
  bulkCertification: false,
  admissionsCapacity: false,
  gateAttendance: false,
  opsFinance: false,
  mondayOps: false,
  payroll: false,
};

export const ALL_SCHOOL_MODULE_FEATURES: ResolvedSchoolModuleFeatures = {
  familyPortal: true,
  billing: true,
  curriculum: true,
  knowledgeLibrary: true,
  admissions: true,
  collectionsV2: true,
  bulkCertification: true,
  admissionsCapacity: true,
  gateAttendance: true,
  opsFinance: true,
  mondayOps: true,
  payroll: true,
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
    collectionsV2: features?.collectionsV2 ?? false,
    bulkCertification: features?.bulkCertification ?? false,
    admissionsCapacity: features?.admissionsCapacity ?? false,
    gateAttendance: features?.gateAttendance ?? false,
    opsFinance: features?.opsFinance ?? false,
    mondayOps: features?.mondayOps ?? false,
    payroll: features?.payroll ?? false,
  };
}

export function isSchoolModuleEnabled(
  features: SchoolModuleFeatures | null | undefined,
  module: ProductModuleKey,
): boolean {
  return resolveSchoolModuleFeatures(features)[module];
}

const WORKSPACE_LABELS: Record<RouteWorkspace, Exclude<ModuleWorkspace, "Portal" | "Public">> = {
  admin: "Admin",
  teacher: "Teacher",
  gate: "Gate",
  ops: "Ops",
};

function platformRoutes(area: PlatformRouteArea): ControlledRoute[] {
  return WORKSPACE_ROUTE_REGISTRY.flatMap(({ path, workspace, platform }) => {
    if (platform?.area !== area) return [];
    const route: ControlledRoute = {
      path,
      workspace: WORKSPACE_LABELS[workspace],
      label: platform.label,
      group: platform.group,
      ...(platform.match && { match: platform.match }),
      ...(platform.requires && { requires: platform.requires }),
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
  {
    key: "collectionsV2",
    title: "Collections and ledger",
    shortTitle: "Collections",
    description: "Term collections overview, sponsor credits, waiver approvals, ad-hoc class bills, and transfer reconciliation.",
    badge: "Finance",
    availability: "preview",
    iconName: "Coins",
    controlledRoutes: platformRoutes("collectionsV2"),
  },
  {
    key: "bulkCertification",
    title: "Bulk report certification",
    shortTitle: "Bulk Certification",
    description: "Class-level preflight review and batch certification inside the report-card workspace.",
    badge: "Reporting",
    availability: "preview",
    iconName: "FileCheck2",
    controlledRoutes: platformRoutes("bulkCertification"),
  },
  {
    key: "admissionsCapacity",
    title: "Seat capacity and waitlists",
    shortTitle: "Seat Capacity",
    description: "Class seat limits, waitlist offers, capacity overrides, and term tuition forecasts.",
    badge: "Admissions",
    availability: "preview",
    iconName: "ClipboardCheck",
    controlledRoutes: platformRoutes("admissionsCapacity"),
  },
  {
    key: "gateAttendance",
    title: "Gate attendance",
    shortTitle: "Gate",
    description: "Standalone security desk check-in, arrival and departure logs, and audited guardian contact lookup.",
    badge: "Operations",
    availability: "preview",
    iconName: "ShieldCheck",
    workspaceWide: "gate",
    controlledRoutes: [],
  },
  {
    key: "opsFinance",
    title: "Operating costs and inventory",
    shortTitle: "Ops & Costs",
    description: "Monthly school operating expenses, cost-per-student tracking, and procurement logging.",
    badge: "Operations",
    availability: "preview",
    iconName: "Receipt",
    workspaceWide: "ops",
    controlledRoutes: platformRoutes("opsFinance"),
  },
  {
    key: "mondayOps",
    title: "Timetables, cover and maintenance",
    shortTitle: "Daily Ops",
    description: "Class timetables, teacher absence cover, vendor directory, and maintenance work orders.",
    badge: "Operations",
    availability: "preview",
    iconName: "CalendarClock",
    controlledRoutes: platformRoutes("mondayOps"),
  },
  {
    key: "payroll",
    title: "Staff payroll",
    shortTitle: "Payroll",
    description: "Staff and driver pay obligations, approval trails, and payroll expense posting.",
    badge: "Finance",
    availability: "preview",
    iconName: "Wallet",
    controlledRoutes: platformRoutes("payroll"),
  },
];

function pathMatches(path: string, route: ControlledRoute) {
  if (route.match === "exact") return path === route.path;
  return path === route.path || path.startsWith(`${route.path}/`);
}

export function getDisabledProductModule(
  workspace: "admin" | "teacher" | "portal" | "gate" | "ops",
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
