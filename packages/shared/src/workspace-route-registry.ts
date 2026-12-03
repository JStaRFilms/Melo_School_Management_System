import { TEACHER_PLANNING_CAPABILITIES, type PermissionCapability } from "./capability-contract";

export const ADMIN_DOMAINS = ["home", "finance", "academics", "people", "admissions", "operations"] as const;
export type AdminDomain = (typeof ADMIN_DOMAINS)[number];
export type RouteWorkspace = "admin" | "teacher" | "gate" | "ops";
export type LegacyNavGroup = "main" | "people" | "academics" | "finance" | "governance" | "settings"
  | "overview" | "classroom" | "enrollment" | "planning";

// Standalone capabilities are reserved here until their feature slices add server grants.
type RouteCapability = PermissionCapability | "gate.scan" | "ops.inventory.manage";

type CapabilityRule = {
  requiredCapabilities: readonly RouteCapability[];
  requiredAny?: readonly RouteCapability[];
  exact?: true;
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
  nav?: { label: string; legacyGroup: LegacyNavGroup; matchers?: string[] };
  /** A path family, not a page. */
  page?: false;
  legacyPaths?: readonly string[];
  branchScoped?: true;
  requiresTeacherAssignment?: true;
  defaultSchoolDelegation?: true;
  requiresExplicitCapability?: true;
};

export type WorkspaceRoute = WorkspaceRouteDefinition & { searchKeywords: readonly string[] };

// Keep the established navbar order until the V2 shell consumes the domain groups.
const routes: readonly WorkspaceRouteDefinition[] = [
  { id: "dashboard", workspace: "admin", path: "/admin/dashboard", domain: "home", group: "Overview", nav: { legacyGroup: "main", label: "Dashboard" }, requiresExplicitCapability: true, access: { requiredCapabilities: ["settings.general.view"] } },
  { id: "students", workspace: "admin", path: "/academic/students", domain: "people", group: "Students", nav: { legacyGroup: "people", label: "Students", matchers: ["/academic/students$"] }, access: { requiredCapabilities: ["enrollment.intakes.manage"] } },
  { id: "admissions", workspace: "admin", path: "/admin/admissions", domain: "admissions", group: "Applications", nav: { legacyGroup: "people", label: "Admissions" }, branchScoped: true, access: { requiredCapabilities: [], requiredAny: ["enrollment.intakes.manage", "enrollment.applications.list"], subpathCapabilities: ["enrollment.applications.view_basic"] } },
  { id: "teachers", workspace: "admin", path: "/academic/teachers", domain: "people", group: "Staff", nav: { legacyGroup: "people", label: "Teachers" }, access: { requiredCapabilities: ["staff.list.view"] } },
  { id: "events-calendar", workspace: "admin", path: "/academic/events", domain: "operations", group: "School calendar", nav: { legacyGroup: "people", label: "Events & Calendar" }, access: { requiredCapabilities: ["academic.classes.manage"] } },
  { id: "score-entry", workspace: "admin", path: "/assessments/results/entry", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Score Entry" }, access: { requiredCapabilities: ["academic.assessments.enter"] } },
  { id: "report-cards", workspace: "admin", path: "/assessments/report-cards", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Report Cards", matchers: ["/assessments/report-cards", "/assessments/report-card-extras"] }, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "exam-setup", workspace: "admin", path: "/assessments/setup/exam-recording", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Exam Setup" }, branchScoped: true },
  { id: "grading-bands", workspace: "admin", path: "/assessments/setup/grading-bands", domain: "academics", group: "Assessments", nav: { legacyGroup: "academics", label: "Grading Bands" }, branchScoped: true },
  { id: "report-add-ons", workspace: "admin", path: "/assessments/setup/report-card-bundles", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Report Add-ons" } },
  { id: "manual-adjustments", workspace: "admin", path: "/assessments/report-cards/manual-adjustments", domain: "academics", group: "Report cards", nav: { legacyGroup: "academics", label: "Manual Adjustments" }, access: { requiredCapabilities: ["academic.assessments.adjust"] } },
  { id: "knowledge-library", workspace: "admin", path: "/academic/knowledge/library", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Knowledge Library" } },
  { id: "curriculum-import", workspace: "admin", path: "/academic/knowledge/curriculum-import", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Curriculum Import" } },
  { id: "curriculum-readiness", workspace: "admin", path: "/academic/knowledge/curriculum-readiness", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Curriculum Readiness" } },
  { id: "lesson-templates", workspace: "admin", path: "/academic/knowledge/templates", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Lesson Templates" } },
  { id: "assessment-profiles", workspace: "admin", path: "/academic/knowledge/assessment-profiles", domain: "academics", group: "Curriculum & resources", nav: { legacyGroup: "academics", label: "Assessment Profiles" } },
  { id: "billing-invoices", workspace: "admin", path: "/billing", domain: "finance", group: "Billing", nav: { legacyGroup: "finance", label: "Billing & Invoices", matchers: ["/billing$"] }, defaultSchoolDelegation: true, access: { requiredCapabilities: ["finance.reports.view"] } },
  { id: "school-group", workspace: "admin", path: "/admin/group", domain: "operations", group: "Branches", nav: { legacyGroup: "governance", label: "School group" }, access: { requiredCapabilities: ["audit.group.view"] } },
  { id: "audit", workspace: "admin", path: "/admin/audit", domain: "operations", group: "Governance", nav: { legacyGroup: "governance", label: "Audit" }, branchScoped: true, access: { requiredCapabilities: ["audit.branch.view"] } },
  { id: "permissions", workspace: "admin", path: "/admin/permissions", domain: "operations", group: "Governance", nav: { legacyGroup: "governance", label: "Permissions" }, branchScoped: true, access: { requiredCapabilities: ["staff.permissions.manage"] } },
  { id: "sessions-terms", workspace: "admin", path: "/academic/sessions", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Sessions & Terms" }, access: { requiredCapabilities: ["academic.classes.manage"] } },
  { id: "classes", workspace: "admin", path: "/academic/classes", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Classes" }, access: { requiredCapabilities: ["academic.classes.manage"] } },
  { id: "subjects", workspace: "admin", path: "/academic/subjects", domain: "academics", group: "Academic setup", nav: { legacyGroup: "settings", label: "Subjects" }, access: { requiredCapabilities: ["academic.subjects.manage"] } },
  { id: "import-students", workspace: "admin", path: "/students/import", domain: "people", group: "Students", nav: { legacyGroup: "settings", label: "Import Students", matchers: ["/students/import", "/academic/students/import"] }, access: { requiredCapabilities: ["system.migration.execute"] } },
  { id: "institutional-email", workspace: "admin", path: "/admin/settings/email-domains", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "Institutional Email" }, branchScoped: true, access: { requiredCapabilities: [], requiredAny: ["settings.domains.manage", "staff.onboard", "staff.account.suspend", "enrollment.intakes.manage"] } },
  { id: "school-settings", workspace: "admin", path: "/admin/settings", domain: "operations", group: "School settings", nav: { legacyGroup: "settings", label: "School Settings" }, access: { requiredCapabilities: [], requiredAny: ["settings.general.edit", "settings.branding.manage"] } },
  { id: "admin-users", workspace: "admin", path: "/admin", domain: "people", group: "Staff", nav: { legacyGroup: "settings", label: "Admin Users" }, access: { exact: true, requiredCapabilities: ["staff.list.view"] } },
  { id: "archive-audit", workspace: "admin", path: "/academic/archived-records", domain: "people", group: "Archived records", nav: { legacyGroup: "settings", label: "Archive Audit" }, access: "legacy-only" },
  { id: "historical-backfill", workspace: "admin", path: "/assessments/report-cards/backfill", domain: "academics", group: "Report cards", nav: { legacyGroup: "settings", label: "Historical Backfill" }, access: { requiredCapabilities: ["academic.assessments.adjust"] } },
  { id: "admin-entry", workspace: "admin", path: "/", domain: "home", group: "Sign-in", access: "entry" },
  { id: "admin-sign-in", workspace: "admin", path: "/sign-in", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-forgot-password", workspace: "admin", path: "/forgot-password", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-reset-password", workspace: "admin", path: "/reset-password", domain: "home", group: "Sign-in", access: "public" },
  { id: "admin-switch-areas", workspace: "admin", path: "/switch-areas", domain: "home", group: "Sign-in", access: "entry" },
  { id: "paystack-return", workspace: "admin", path: "/payments/paystack/return", domain: "finance", group: "Payments", access: "public" },
  { id: "student-import-redirect", workspace: "admin", path: "/academic/students/import", domain: "people", group: "Students", access: { requiredCapabilities: ["system.migration.execute"] } },
  { id: "student-onboarding", workspace: "admin", path: "/academic/students/onboarding", domain: "people", group: "Students" },
  { id: "student-corrections", workspace: "admin", path: "/academic/students/profile-corrections", domain: "people", group: "Students" },
  { id: "student-transfers", workspace: "admin", path: "/academic/students/transfers", domain: "people", group: "Students" },
  { id: "application-review", workspace: "admin", path: "/admin/admissions/[publicId]", domain: "admissions", group: "Applications" },
  { id: "admissions-retention", workspace: "admin", path: "/admin/admissions/retention", domain: "admissions", group: "Settings", access: { requiredCapabilities: ["enrollment.intakes.manage", "enrollment.decisions.record"] } },
  { id: "assets", workspace: "admin", path: "/admin/assets", domain: "operations", group: "Assets", branchScoped: true, access: { requiredCapabilities: ["assets.library.view"] } },
  { id: "assets-archive", workspace: "admin", path: "/admin/assets/archive", domain: "operations", group: "Assets", access: { requiredCapabilities: ["assets.library.view", "assets.archive.manage"] } },
  { id: "assets-trash", workspace: "admin", path: "/admin/assets/trash", domain: "operations", group: "Assets", access: { requiredCapabilities: ["assets.library.view"], requiredAny: ["assets.trash.manage", "assets.restore", "assets.holds.apply", "assets.holds.remove", "assets.permanent_delete"] } },
  { id: "admission-numbering", workspace: "admin", path: "/admin/settings/admission-numbering", domain: "admissions", group: "Settings", branchScoped: true, access: { requiredCapabilities: ["enrollment.intakes.manage"] } },
  { id: "group-defaults", workspace: "admin", path: "/admin/settings/group-defaults", domain: "operations", group: "Branches" },
  { id: "school-site", workspace: "admin", path: "/admin/settings/site", domain: "admissions", group: "Settings" },
  { id: "report-card-extras", workspace: "admin", path: "/assessments/report-card-extras", domain: "academics", group: "Report cards", access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "report-card-release", workspace: "admin", path: "/assessments/report-cards/release", domain: "academics", group: "Report cards" },
  { id: "reporting-modes", workspace: "admin", path: "/assessments/setup/reporting-modes", domain: "academics", group: "Report cards" },
  { id: "bank-accounts", workspace: "admin", path: "/billing/bank-accounts", domain: "finance", group: "Banking & settlements", access: { requiredCapabilities: ["finance.bank_details.manage"] } },
  { id: "settlements", workspace: "admin", path: "/billing/settlements", domain: "finance", group: "Banking & settlements", access: { requiredCapabilities: ["finance.settlements.view"] } },
  { id: "subscription", workspace: "admin", path: "/billing/subscription", domain: "finance", group: "Subscription & usage" },
  { id: "usage", workspace: "admin", path: "/billing/usage", domain: "finance", group: "Subscription & usage" },
  { id: "knowledge-family", workspace: "admin", path: "/academic/knowledge", domain: "academics", group: "Curriculum & resources", page: false, access: { requiredCapabilities: ["academic.curriculum.manage"] } },
  { id: "assessment-setup-family", workspace: "admin", path: "/assessments/setup", domain: "academics", group: "Assessments", page: false, access: { requiredCapabilities: ["academic.grading_bands.manage"] } },
  { id: "teacher-dashboard", workspace: "teacher", path: "/", domain: "home", group: "Overview", nav: { legacyGroup: "overview", label: "Dashboard", matchers: ["/$"] }, branchScoped: true, access: { exact: true, requiredCapabilities: [] } },
  { id: "teacher-exam-entry", workspace: "teacher", path: "/assessments/exams/entry", domain: "academics", group: "Assessments", nav: { legacyGroup: "classroom", label: "Exam Entry", matchers: ["/assessments/exams"] }, branchScoped: true },
  { id: "teacher-report-card-workbench", workspace: "teacher", path: "/assessments/report-card-workbench", domain: "academics", group: "Report cards", nav: { legacyGroup: "classroom", label: "Report Cards", matchers: ["/assessments/report-card-workbench", "/assessments/report-card-extras", "/assessments/report-cards"] }, requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "teacher-subject-selection", workspace: "teacher", path: "/enrollment/subjects", domain: "academics", group: "Enrollment", nav: { legacyGroup: "enrollment", label: "Subject Selection" }, branchScoped: true, requiresTeacherAssignment: true, access: { requiredCapabilities: ["enrollment.intakes.manage"] } },
  { id: "teacher-planning", workspace: "teacher", path: "/planning", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Planning", matchers: ["/planning$", "/planning/lesson-plans", "/planning/question-bank"] }, access: { requiredCapabilities: [], requiredAny: TEACHER_PLANNING_CAPABILITIES } },
  { id: "teacher-library", workspace: "teacher", path: "/planning/library", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Library" }, branchScoped: true },
  { id: "teacher-videos", workspace: "teacher", path: "/planning/videos", domain: "academics", group: "Planning", nav: { legacyGroup: "planning", label: "Videos" } },
  { id: "teacher-exams", workspace: "teacher", path: "/assessments/exams", domain: "academics", group: "Assessments", requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.assessments.enter"] } },
  { id: "teacher-report-cards", workspace: "teacher", path: "/assessments/report-cards", domain: "academics", group: "Report cards", requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "teacher-report-extras", workspace: "teacher", path: "/assessments/report-card-extras", domain: "academics", group: "Report cards", requiresTeacherAssignment: true, access: { requiredCapabilities: ["academic.report_cards.preview"] } },
  { id: "teacher-lesson-plans", workspace: "teacher", path: "/planning/lesson-plans", domain: "academics", group: "Planning", branchScoped: true },
  { id: "teacher-question-bank", workspace: "teacher", path: "/planning/question-bank", domain: "academics", group: "Planning" },
  { id: "gate", workspace: "gate", path: "/gate", domain: "operations", group: "Attendance", branchScoped: true, access: { requiredCapabilities: ["gate.scan"] } },
  { id: "ops", workspace: "ops", path: "/ops", domain: "operations", group: "Inventory", branchScoped: true, access: { requiredCapabilities: ["ops.inventory.manage"] } },
];

export const WORKSPACE_ROUTE_REGISTRY: readonly WorkspaceRoute[] = routes.map(route => ({
  ...route,
  searchKeywords: route.id.split("-"),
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
