import { TEACHER_PLANNING_CAPABILITIES, type PermissionCapability } from "./capability-contract";
import type { PlatformCoreAreaDefinition, ProductModuleKey } from "./product-modules";

export type PlatformRouteArea = PlatformCoreAreaDefinition["key"] | ProductModuleKey;
export const ADMIN_PERMISSIONS_PATH = "/admin/permissions";
export const ADMIN_TIMETABLE_PATH = "/academic/timetable";
export const ADMIN_COVER_DESK_PATH = `${ADMIN_TIMETABLE_PATH}/cover`;
export const ADMIN_AGENT_COVER_PATH = "/academic/agent-cover";
export const ADMIN_AGENT_CONTROL_PATH = "/operations/agent-control";

export const ADMIN_DOMAINS = ["home", "finance", "academics", "people", "admissions", "operations"] as const;
export type AdminDomain = (typeof ADMIN_DOMAINS)[number];
export const ADMIN_DOMAIN_LABELS = {
  home: "Home", finance: "Finance", academics: "Academics", people: "People", admissions: "Admissions", operations: "Operations",
} satisfies Record<AdminDomain, string>;

// Descriptions and display order for the task groups already assigned to routes below.
export const ADMIN_TASK_DESCRIPTIONS: Readonly<Record<string, string>> = {
  Overview: "Start your day",
  Billing: "Invoices, balances and clearance",
  "Banking & settlements": "Bank details and payouts",
  "Subscription & usage": "Your Melo plan and usage",
  "Report cards": "Review results and prepare reports",
  Assessments: "Enter scores and set up grading",
  "Academic setup": "Manage sessions, classes and subjects",
  "Curriculum & resources": "Plan lessons and manage teaching materials",
  Timetable: "Schedule lessons and arrange cover",
  Leadership: "Manage departments and class sections",
  Students: "Find, enroll and move students",
  Staff: "Manage teachers and staff accounts",
  "Family Portal": "Invite guardians to the Family Portal",
  "Archived records": "Find archived school records",
  Applications: "Review applications and campaigns",
  "Capacity & waitlists": "Manage places and waitlists",
  Settings: "Set admissions rules",
  "Costs & purchases": "Track operating costs and review purchases",
  Maintenance: "Manage repairs and vendors",
  Payroll: "Track payroll obligations",
  "School calendar": "Plan school events",
  Branches: "Manage the school group",
  Governance: "Review access and activity",
  Communications: "Review outgoing messages",
  Assets: "Manage school files",
  "School settings": "Manage the school profile, website, email, defaults, and numbering",
};

export type RouteWorkspace = "admin" | "teacher" | "gate" | "ops";
export type LegacyNavGroup = "main" | "people" | "academics" | "finance" | "governance" | "settings"
  | "overview" | "classroom" | "enrollment" | "planning";

// Standalone capabilities are reserved here until their feature slices add server grants.
type RouteCapability = PermissionCapability | "gate.scan" | "ops.inventory.manage";

type CapabilityRule = (
  | { requiredCapabilities: readonly RouteCapability[]; requiredAny?: readonly RouteCapability[] }
  | { requiredCapabilities?: never; requiredAny: readonly [RouteCapability, ...RouteCapability[]] }
) & {
  exact?: true;
  requiresManagedMembership?: true;
  subpathCapabilities?: readonly RouteCapability[];
};

type WorkspaceRouteDefinition = {
  id: string;
  path: string;
  workspace: RouteWorkspace;
  domain: AdminDomain;
  group: string;
  /** No rule means inherit the nearest matching path family's rule. */
  access?: CapabilityRule | "legacy-only" | "public" | "entry";
  requiresSelectedAdmin?: true;
  selectedCapability?: RouteCapability;
  nav?: { label: string; legacyGroup: LegacyNavGroup; matchers?: string[] };
  searchKeywords?: readonly string[];
  /** A path family, not a page. */
  page?: false;
  legacyPaths?: readonly string[];
  branchScoped?: true;
  /** Only this page was audited; do not extend branch access to its descendants. */
  branchScopedExact?: true;
  requiresTeacherWorkspaceRole?: true;
  /** Order in the related class views. Each page validates the shared selection in its URL. */
  classContext?: number;
  requiresTeacherAssignment?: true;
  defaultSchoolDelegation?: true;
  requiresExplicitCapability?: true;
  platform?: { area: PlatformRouteArea; group: string; label: string; order: number; match?: "exact"; requires?: ProductModuleKey };
};

export type WorkspaceRoute = WorkspaceRouteDefinition & { searchKeywords: readonly string[] };

// Keep the established navbar order for legacy consumers.
const routes: readonly WorkspaceRouteDefinition[] = [
  { id: "dashboard", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/dashboard", domain: "home", group: "Overview", nav: { legacyGroup: "main", label: "Home" }, requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredAny: ["settings.general.view", "finance.reports.view"] }, platform: { area: "operations", order: 1, group: "Overview", label: "Admin Dashboard" } },
  { id: "students", branchScoped: true, branchScopedExact: true, workspace: "admin", classContext: 1, path: "/academic/students", domain: "people", group: "Students", nav: { legacyGroup: "people", label: "Students", matchers: ["/academic/students$"] }, access: { requiredCapabilities: ["enrollment.intakes.manage"] }, platform: { area: "operations", order: 2, group: "People", label: "Students" } },
  { id: "admissions", workspace: "admin", path: "/admin/admissions", domain: "admissions", group: "Applications", nav: { legacyGroup: "people", label: "Admissions" }, branchScoped: true, access: { requiredCapabilities: [], requiredAny: ["enrollment.intakes.manage", "enrollment.applications.list"], subpathCapabilities: ["enrollment.applications.view_basic"] }, platform: { area: "admissions", order: 1, group: "Admissions office", label: "Campaigns & Applications" } },
  { id: "admissions-capacity", workspace: "admin", classContext: 8, path: "/admin/admissions/capacity", domain: "admissions", group: "Capacity & waitlists", nav: { legacyGroup: "people", label: "Seat Capacity & Waitlists" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredAny: ["enrollment.applications.list", "enrollment.intakes.manage"] }, platform: { area: "admissionsCapacity", order: 1, group: "Admissions office", label: "Seat Capacity & Waitlists", requires: "admissions" } },
  { id: "teachers", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/teachers", domain: "people", group: "Staff", nav: { legacyGroup: "people", label: "Teachers" }, access: { requiredCapabilities: ["staff.list.view"] }, platform: { area: "operations", order: 6, group: "People", label: "Teachers" } },
  { id: "events-calendar", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/events", domain: "operations", group: "School calendar", nav: { legacyGroup: "people", label: "Events & Calendar" }, access: { requiredCapabilities: ["academic.classes.manage"] }, platform: { area: "operations", order: 10, group: "School setup", label: "Events & Calendar" } },
  { id: "timetable", workspace: "admin", classContext: 6, path: ADMIN_TIMETABLE_PATH, domain: "academics", group: "Timetable", nav: { legacyGroup: "academics", label: "Timetable & Cover" }, branchScoped: true, requiresExplicitCapability: true, access: { requiredCapabilities: ["academic.timetables.manage"], requiresManagedMembership: true }, platform: { area: "mondayOps", order: 1, group: "Schedule", label: "Timetable & Cover" } },
  { id: "cover-desk", workspace: "admin", path: ADMIN_COVER_DESK_PATH, domain: "academics", group: "Timetable", branchScoped: true, requiresExplicitCapability: true },
  { id: "agent-cover", workspace: "admin", path: ADMIN_AGENT_COVER_PATH, domain: "academics", group: "Timetable", nav: { legacyGroup: "academics", label: "Cover Assistant" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiredCapabilities: ["academic.timetables.manage"], requiresManagedMembership: true }, platform: { area: "mondayOps", order: 3, group: "Schedule", label: "Cover Assistant", match: "exact" } },
  { id: "score-entry", branchScoped: true, branchScopedExact: true, workspace: "admin", classContext: 2, path: "/assessments/results/entry", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Score Entry" }, access: { requiredCapabilities: ["academic.assessments.enter"] }, platform: { area: "assessment", order: 1, group: "Assessment", label: "Score Entry" } },
  { id: "report-cards", branchScoped: true, branchScopedExact: true, workspace: "admin", classContext: 3, path: "/assessments/report-cards", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Report Cards", matchers: ["/assessments/report-cards", "/assessments/report-card-extras"] }, access: { requiredCapabilities: ["academic.report_cards.preview"] }, platform: { area: "assessment", order: 4, group: "Reporting", label: "Report Cards" } },
  { id: "academic-leadership", workspace: "admin", path: "/academic/leadership", domain: "academics", group: "Leadership", nav: { legacyGroup: "academics", label: "Academic leadership" }, branchScoped: true, branchScopedExact: true, requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredAny: ["academic.subjects.manage", "academic.classes.manage", "academic.report_cards.publish_final", "academic.assessments.enter", "academic.report_cards.preview"] } },
  { id: "exam-setup", workspace: "admin", path: "/assessments/setup/exam-recording", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Exam Setup" }, branchScoped: true, platform: { area: "assessment", order: 2, group: "Assessment", label: "Exam Setup" } },
  { id: "grading-bands", workspace: "admin", path: "/assessments/setup/grading-bands", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Grading Bands" }, branchScoped: true, platform: { area: "assessment", order: 3, group: "Assessment", label: "Grading Bands" } },
  { id: "report-add-ons", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/setup/report-card-bundles", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Report Add-ons" }, platform: { area: "assessment", order: 5, group: "Reporting", label: "Report Add-ons" } },
  { id: "manual-adjustments", requiresSelectedAdmin: true, selectedCapability: "academic.report_cards.preview", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/report-cards/manual-adjustments", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Manual Adjustments" }, access: { requiredCapabilities: ["academic.assessments.adjust"] }, platform: { area: "assessment", order: 6, group: "Reporting", label: "Manual Adjustments" } },
  { id: "knowledge-library", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/knowledge/library", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Knowledge Library" }, platform: { area: "knowledgeLibrary", order: 1, group: "School library", label: "Knowledge Library" } },
  { id: "curriculum-import", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/knowledge/curriculum-import", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Curriculum Import" }, platform: { area: "curriculum", order: 1, group: "Curriculum setup", label: "Curriculum Import" } },
  { id: "curriculum-readiness", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/knowledge/curriculum-readiness", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Curriculum Readiness" }, platform: { area: "curriculum", order: 2, group: "Curriculum setup", label: "Curriculum Readiness" } },
  { id: "lesson-templates", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/knowledge/templates", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Lesson Templates" }, platform: { area: "curriculum", order: 3, group: "Planning setup", label: "Lesson Templates" } },
  { id: "assessment-profiles", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/knowledge/assessment-profiles", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Assessment Profiles" }, platform: { area: "curriculum", order: 4, group: "Planning setup", label: "Assessment Profiles" } },
  { id: "billing-collections", branchScoped: true, branchScopedExact: true, workspace: "admin", classContext: 4, path: "/billing/collections", domain: "finance", group: "Billing", nav: { legacyGroup: "finance", label: "Collections" }, requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { requiredCapabilities: ["finance.reports.view"] }, platform: { area: "collectionsV2", order: 1, group: "Billing", label: "Collections", requires: "billing" } },
  { id: "billing-invoices", branchScoped: true, branchScopedExact: true, workspace: "admin", classContext: 5, path: "/billing", domain: "finance", group: "Billing", nav: { legacyGroup: "finance", label: "Billing & Invoices", matchers: ["/billing$"] }, defaultSchoolDelegation: true, access: { requiredCapabilities: ["finance.reports.view"] }, platform: { area: "billing", order: 1, group: "Billing", label: "Billing & Invoices" } },
  { id: "billing-clearance", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/billing/clearance", domain: "finance", group: "Billing", nav: { legacyGroup: "finance", label: "Fee clearance policy" }, requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { requiredCapabilities: ["finance.reports.view"] }, platform: { area: "collectionsV2", order: 2, group: "Billing", label: "Fee clearance", requires: "billing" } },
  { id: "monthly-operating-costs", workspace: "admin", path: "/admin/operations/monthly-costs", domain: "operations", group: "Costs & purchases", nav: { legacyGroup: "governance", label: "Monthly Operating Costs" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredCapabilities: ["finance.reports.view"] }, platform: { area: "opsFinance", order: 1, group: "Costs & purchases", label: "Monthly Operating Costs", match: "exact" } },
  { id: "procurement-review", workspace: "admin", path: "/admin/operations/procurement-review", domain: "operations", group: "Costs & purchases", nav: { legacyGroup: "governance", label: "Purchase Review" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredCapabilities: ["finance.procurement.review"] }, platform: { area: "opsFinance", order: 2, group: "Costs & purchases", label: "Purchase Review", match: "exact" } },
  { id: "maintenance", workspace: "admin", path: "/admin/operations/maintenance", domain: "operations", group: "Maintenance", nav: { legacyGroup: "governance", label: "Maintenance & Vendors" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredCapabilities: ["ops.maintenance.manage"] }, platform: { area: "mondayOps", order: 2, group: "Maintenance", label: "Maintenance & Vendors", match: "exact" } },
  { id: "payroll", workspace: "admin", path: "/admin/operations/payroll", domain: "operations", group: "Payroll", nav: { legacyGroup: "governance", label: "Payroll Obligations" }, branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredCapabilities: [], requiredAny: ["finance.payroll.manage", "finance.payroll.approve"] }, platform: { area: "payroll", order: 1, group: "Payroll", label: "Payroll Obligations", match: "exact" } },
  { id: "school-group", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/group", domain: "operations", group: "Branches", nav: { legacyGroup: "governance", label: "School group" }, access: { requiredCapabilities: ["audit.group.view"] }, platform: { area: "administration", order: 1, group: "Governance", label: "School Group" } },
  { id: "audit", workspace: "admin", path: "/admin/audit", domain: "operations", group: "Governance", nav: { legacyGroup: "governance", label: "Audit" }, branchScoped: true, access: { requiredCapabilities: ["audit.branch.view"] }, platform: { area: "administration", order: 2, group: "Governance", label: "Audit" } },
  // One route for MCP tool operators, change-set reviewers, and branch auditors. Each action checks its own permissions.
  { id: "agent-control", workspace: "admin", path: ADMIN_AGENT_CONTROL_PATH, domain: "operations", group: "Governance", nav: { legacyGroup: "governance", label: "Agent Control" }, searchKeywords: ["MCP", "agent tokens", "change sets"], branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiresManagedMembership: true, requiredAny: ["settings.general.view", "academic.classes.manage", "academic.subjects.manage", "staff.list.view", "staff.assignments.manage", "enrollment.intakes.manage", "finance.fee_plans.manage", "finance.reports.view", "finance.waivers.request", "finance.waivers.approve", "audit.branch.view"] } },
  { id: "permissions", workspace: "admin", path: ADMIN_PERMISSIONS_PATH, domain: "operations", group: "Governance", nav: { legacyGroup: "governance", label: "Permissions" }, branchScoped: true, access: { requiredCapabilities: ["staff.permissions.manage"] }, platform: { area: "administration", order: 3, group: "Governance", label: "Permissions" } },
  { id: "sessions-terms", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/sessions", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Sessions & Terms" }, access: { requiredCapabilities: ["academic.classes.manage"] }, platform: { area: "operations", order: 7, group: "School setup", label: "Sessions & Terms" } },
  { id: "classes", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/classes", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Classes" }, access: { requiredCapabilities: ["academic.classes.manage"] }, platform: { area: "operations", order: 8, group: "School setup", label: "Classes" } },
  { id: "subjects", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/subjects", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Subjects" }, access: { requiredCapabilities: ["academic.subjects.manage"] }, platform: { area: "operations", order: 9, group: "School setup", label: "Subjects" } },
  { id: "import-students", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/students/import", domain: "people", group: "Students", nav: { legacyGroup: "settings", label: "Import Students", matchers: ["/students/import", "/academic/students/import"] }, access: { requiredCapabilities: ["system.migration.execute"] }, platform: { area: "operations", order: 4, group: "People", label: "Student Import" } },
  { id: "communications", workspace: "admin", path: "/admin/communications", domain: "operations", group: "Communications", nav: { legacyGroup: "settings", label: "Communications" }, branchScoped: true, access: { requiredCapabilities: ["comms.outbox.view"] }, platform: { area: "administration", order: 6, group: "Administration", label: "Communications Outbox" } },
  { id: "school-settings", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/settings", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "School Settings", matchers: ["/admin/settings$"] }, access: { requiredCapabilities: [], requiredAny: ["settings.general.edit", "settings.branding.manage"] }, platform: { area: "administration", order: 5, group: "Administration", label: "School Settings" } },
  { id: "school-site", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/settings/site", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "School Website" } },
  { id: "institutional-email", workspace: "admin", path: "/admin/settings/email-domains", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "Institutional Email" }, branchScoped: true, access: { requiredCapabilities: [], requiredAny: ["settings.domains.manage", "staff.onboard", "staff.account.suspend", "enrollment.intakes.manage"] }, platform: { area: "administration", order: 7, group: "Administration", label: "Institutional Email" } },
  { id: "group-defaults", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/settings/group-defaults", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "Group Defaults" } },
  { id: "admission-numbering", workspace: "admin", path: "/admin/settings/admission-numbering", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "Admission Numbering" }, branchScoped: true, access: { requiredCapabilities: ["enrollment.intakes.manage"] }, platform: { area: "administration", order: 8, group: "Administration", label: "Admission Numbering" } },
  { id: "admin-users", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin", domain: "people", group: "Staff", nav: { legacyGroup: "settings", label: "Admin Users", matchers: ["/admin$"] }, access: { exact: true, requiredCapabilities: ["staff.list.view"] }, platform: { area: "administration", order: 4, group: "Administration", label: "Admin Users", match: "exact" } },
  { id: "archive-audit", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/archived-records", domain: "people", group: "Archived records", nav: { legacyGroup: "settings", label: "Archive Audit" }, access: "legacy-only", requiresSelectedAdmin: true, selectedCapability: "audit.branch.view", platform: { area: "administration", order: 10, group: "Records", label: "Archive Audit" } },
  { id: "historical-backfill", requiresSelectedAdmin: true, selectedCapability: "academic.report_cards.preview", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/report-cards/backfill", domain: "academics", group: "Report cards", nav: { legacyGroup: "settings", label: "Historical Backfill" }, access: { requiredCapabilities: ["academic.assessments.adjust"] }, platform: { area: "assessment", order: 7, group: "Reporting", label: "Historical Backfill" } },
  { id: "admin-entry", workspace: "admin", path: "/", domain: "home", group: "Sign-in", access: "entry" },
  { id: "admin-sign-in", workspace: "admin", path: "/sign-in", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-forgot-password", workspace: "admin", path: "/forgot-password", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-reset-password", workspace: "admin", path: "/reset-password", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-switch-areas", workspace: "admin", path: "/switch-areas", domain: "home", group: "Sign-in", access: "entry" },
  { id: "paystack-return", workspace: "admin", path: "/payments/paystack/return", domain: "finance", group: "Payments", access: "public" },
  { id: "student-profile", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/records/student", domain: "people", group: "Students", requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredAny: ["enrollment.intakes.manage", "academic.report_cards.preview"] } },
  { id: "staff-profile", workspace: "admin", path: "/admin/records/staff", domain: "people", group: "Staff", requiresExplicitCapability: true, defaultSchoolDelegation: true, branchScoped: true, access: { exact: true, requiredCapabilities: ["staff.list.view"] } },
  { id: "class-profile", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/records/class", domain: "academics", group: "Academic setup", requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredCapabilities: ["academic.classes.manage"] } },
  { id: "student-editor", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/students/edit", domain: "people", group: "Students", requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredCapabilities: ["enrollment.intakes.manage"] } },
  { id: "family-profile", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/records/family", domain: "people", group: "Students", requiresExplicitCapability: true, defaultSchoolDelegation: true, access: { exact: true, requiredCapabilities: ["enrollment.intakes.manage"] } },
  { id: "student-import-redirect", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/students/import", domain: "people", group: "Students", access: { requiredCapabilities: ["system.migration.execute"] } },
  { id: "student-onboarding", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/students/onboarding", domain: "people", group: "Students", platform: { area: "operations", order: 3, group: "People", label: "Student Onboarding" } },
  { id: "student-corrections", requiresSelectedAdmin: true, branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/students/profile-corrections", domain: "people", group: "Students" },
  { id: "student-transfers", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/academic/students/transfers", domain: "people", group: "Students", platform: { area: "operations", order: 5, group: "People", label: "Student Transfers" } },
  { id: "parent-setup-emails", workspace: "admin", path: "/admin/people/parent-setup-emails", domain: "people", group: "Family Portal", nav: { legacyGroup: "people", label: "Parent setup emails" }, searchKeywords: ["guardian", "invite", "onboarding"], branchScoped: true, requiresExplicitCapability: true, access: { exact: true, requiredCapabilities: ["enrollment.intakes.manage", "comms.parents.send"] } },
  { id: "application-review", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/admissions/[publicId]", domain: "admissions", group: "Applications", platform: { area: "admissions", order: 2, group: "Admissions office", label: "Application Review" } },
  { id: "admissions-retention", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/admissions/retention", domain: "admissions", group: "Settings", access: { requiredCapabilities: ["enrollment.intakes.manage", "enrollment.decisions.record"] }, platform: { area: "admissions", order: 3, group: "Admissions office", label: "Retention Settings" } },
  { id: "assets", workspace: "admin", path: "/admin/assets", domain: "operations", group: "Assets", branchScoped: true, access: { requiredCapabilities: ["assets.library.view"] }, platform: { area: "administration", order: 9, group: "Records", label: "Assets" } },
  { id: "assets-archive", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/assets/archive", domain: "operations", group: "Assets", access: { requiredCapabilities: ["assets.library.view", "assets.archive.manage"] } },
  { id: "assets-trash", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/admin/assets/trash", domain: "operations", group: "Assets", access: { requiredCapabilities: ["assets.library.view"], requiredAny: ["assets.trash.manage", "assets.restore", "assets.holds.apply", "assets.holds.remove", "assets.permanent_delete"] } },
  { id: "report-card-extras", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/report-card-extras", domain: "academics", group: "Report cards", access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "report-card-release", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/report-cards/release", domain: "academics", group: "Report cards" },
  { id: "reporting-modes", requiresSelectedAdmin: true, selectedCapability: "academic.classes.manage", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/assessments/setup/reporting-modes", domain: "academics", group: "Report cards" },
  { id: "bank-accounts", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/billing/bank-accounts", domain: "finance", group: "Banking & settlements", nav: { legacyGroup: "finance", label: "Bank accounts" }, searchKeywords: ["bank details", "transfer", "payout"], requiresExplicitCapability: true, access: { requiredCapabilities: ["finance.bank_details.manage"] }, platform: { area: "billing", order: 2, group: "Banking", label: "Bank Accounts" } },
  { id: "settlements", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/billing/settlements", domain: "finance", group: "Banking & settlements", nav: { legacyGroup: "finance", label: "Settlements" }, searchKeywords: ["payment", "Paystack", "payout"], requiresExplicitCapability: true, access: { requiredCapabilities: ["finance.settlements.view"] }, platform: { area: "billing", order: 5, group: "Payments", label: "Settlements" } },
  { id: "subscription", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/billing/subscription", domain: "finance", group: "Subscription & usage", nav: { legacyGroup: "finance", label: "Melo subscription" }, searchKeywords: ["Melo balance", "plan", "payment"], requiresExplicitCapability: true, access: { requiredCapabilities: ["finance.reports.view"] }, platform: { area: "billing", order: 3, group: "Platform account", label: "Subscription" } },
  { id: "usage", branchScoped: true, branchScopedExact: true, workspace: "admin", path: "/billing/usage", domain: "finance", group: "Subscription & usage", nav: { legacyGroup: "finance", label: "Usage" }, searchKeywords: ["allowance", "limits", "storage"], requiresExplicitCapability: true, access: { requiredCapabilities: ["finance.reports.view"] }, platform: { area: "billing", order: 4, group: "Platform account", label: "Usage" } },
  { id: "knowledge-family", workspace: "admin", path: "/academic/knowledge", domain: "academics", group: "Curriculum & resources", page: false, access: { requiredCapabilities: ["academic.curriculum.manage"] } },
  { id: "assessment-setup-family", workspace: "admin", path: "/assessments/setup", domain: "academics", group: "Assessments", page: false, access: { requiredCapabilities: ["academic.grading_bands.manage"] } },
  { id: "teacher-dashboard", workspace: "teacher", path: "/", domain: "home", group: "Overview", nav: { legacyGroup: "overview", label: "Dashboard", matchers: ["/$"] }, branchScoped: true, access: { exact: true, requiredCapabilities: [] }, platform: { area: "operations", order: 11, group: "Classroom", label: "Teacher Dashboard", match: "exact" } },
  { id: "teacher-exam-entry", workspace: "teacher", path: "/assessments/exams/entry", domain: "academics", group: "Assessments", nav: { legacyGroup: "classroom", label: "Exam Entry", matchers: ["/assessments/exams"] }, branchScoped: true, platform: { area: "assessment", order: 8, group: "Teacher assessment", label: "Exam Entry" } },
  { id: "teacher-report-card-workbench", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/assessments/report-card-workbench", domain: "academics", group: "Report cards", nav: { legacyGroup: "classroom", label: "Report Cards", matchers: ["/assessments/report-card-workbench", "/assessments/report-card-extras", "/assessments/report-cards"] }, requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] }, platform: { area: "assessment", order: 9, group: "Teacher assessment", label: "Report Cards" } },
  { id: "teacher-subject-selection", workspace: "teacher", path: "/enrollment/subjects", domain: "academics", group: "Enrollment", nav: { legacyGroup: "enrollment", label: "Subject Selection" }, branchScoped: true, requiresTeacherAssignment: true, access: { requiredCapabilities: ["enrollment.intakes.manage"] }, platform: { area: "operations", order: 12, group: "Classroom", label: "Subject Selection" } },
  { id: "teacher-planning", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/planning", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Planning", matchers: ["/planning$", "/planning/lesson-plans", "/planning/question-bank"] }, access: { requiredCapabilities: [], requiredAny: TEACHER_PLANNING_CAPABILITIES }, platform: { area: "curriculum", order: 5, group: "Teacher planning", label: "Planning Home", match: "exact" } },
  { id: "teacher-library", workspace: "teacher", path: "/planning/library", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Library" }, branchScoped: true, platform: { area: "knowledgeLibrary", order: 2, group: "Teacher resources", label: "Planning Library" } },
  { id: "teacher-videos", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/planning/videos", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Videos" }, platform: { area: "knowledgeLibrary", order: 4, group: "Teacher resources", label: "Video Library" } },
  { id: "teacher-exams", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/assessments/exams", domain: "academics", group: "Assessments", requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.assessments.enter"] } },
  { id: "teacher-report-cards", workspace: "teacher", path: "/assessments/report-cards", domain: "academics", group: "Report cards", branchScoped: true, requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "teacher-report-extras", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/assessments/report-card-extras", domain: "academics", group: "Report cards", requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "teacher-lesson-plans", workspace: "teacher", path: "/planning/lesson-plans", domain: "academics", group: "Planning", branchScoped: true, platform: { area: "curriculum", order: 6, group: "Teacher planning", label: "Lesson Plans" } },
  { id: "teacher-question-bank", branchScoped: true, branchScopedExact: true, workspace: "teacher", requiresTeacherWorkspaceRole: true, path: "/planning/question-bank", domain: "academics", group: "Planning", platform: { area: "knowledgeLibrary", order: 3, group: "Teacher resources", label: "Question Bank" } },
  { id: "gate", workspace: "gate", path: "/gate", domain: "operations", group: "Attendance", branchScoped: true, access: { requiredCapabilities: ["gate.scan"] } },
  { id: "ops", workspace: "ops", path: "/ops", domain: "operations", group: "Inventory", branchScoped: true, access: { requiredCapabilities: ["ops.inventory.manage"] } },
];

export const WORKSPACE_ROUTE_REGISTRY: readonly WorkspaceRoute[] = routes.map(route => ({
  ...route,
  searchKeywords: [...route.id.split("-"), ...(route.searchKeywords ?? [])],
}));

export function isWithinRoute(path: string, prefix: string) {
  return path === prefix || (prefix !== "/" && path.startsWith(`${prefix}/`));
}

/** Callback destinations must match an actual route, not merely a capability prefix. */
export function findAdminWorkspacePage(path: string) {
  const pages = WORKSPACE_ROUTE_REGISTRY.filter(route => route.workspace !== "teacher" && route.page !== false);
  return pages.find(route => route.path === path) ?? pages.find(route => {
    const segments = route.path.split("/");
    const actual = path.split("/");
    return segments.length === actual.length && segments.every((segment, i) =>
      segment === actual[i] || (segment.startsWith("[") && segment.endsWith("]") && Boolean(actual[i])),
    );
  });
}
