import { describe, expect, it } from "vitest";
import type { WorkspaceAccessSummary } from "../workspace-access";
import {
  getAdminWorkspaceAccess,
  hasAdminRouteCapability,
  getBranchScopedWorkspaceAccess,
  getDefaultSchoolWorkspaceAccess,
  getLegacyWorkspaceAccess,
  getWorkspaceModuleDenial,
  getWorkspaceCapabilityDenial,
  isTeacherAssignmentRequiredRoute,
  isWorkspaceBranchScopedRoute,
  resolvePostSignInRoute,
} from "../workspace-route-access";
import { ADMIN_DOMAINS, findAdminWorkspacePage, WORKSPACE_ROUTE_REGISTRY } from "../workspace-route-registry";
import { getAccessibleWorkspaceSections, getWorkspaceSections, groupAdminDirectorySections, isWorkspaceSectionActive } from "../workspace-navigation";
import {
  NEW_SCHOOL_MODULE_DEFAULTS,
  resolveSchoolModuleFeatures,
} from "../product-modules";

const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", branch: { schoolId: "default", name: "School", slug: "school", status: "active" },
  membership: null, displayTitle: "Principal", effectiveCapabilities: [],
  compatibility: { mode: "legacy_default", permissionManaged: false, legacyUserId: "user", legacyRole: "admin", legacyIsSchoolAdmin: false, adminParity: "review_required", legacyDefaultSchoolId: "default" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

describe("Admin task directory", () => {
  it("assigns every registered Admin navigation page to a described task in its canonical domain", () => {
    const sections = getWorkspaceSections("admin");
    const directory = ADMIN_DOMAINS.flatMap(domain => groupAdminDirectorySections(sections.filter(item => item.domain === domain)));
    expect(directory.flatMap(group => group.links.map(item => item.href)).sort()).toEqual(sections.map(item => item.href).sort());
    expect(directory.every(group => group.description.length > 0)).toBe(true);
    expect(sections.some(item => item.href === "/gate" || item.href === "/ops")).toBe(false);
  });

  it.each([
    ["finance", "finance.reports.view", "/billing/clearance", "Billing"],
    ["finance", "finance.bank_details.manage", "/billing/bank-accounts", "Banking & settlements"],
    ["finance", "finance.settlements.view", "/billing/settlements", "Banking & settlements"],
    ["finance", "finance.reports.view", "/billing/subscription", "Subscription & usage"],
    ["finance", "finance.reports.view", "/billing/usage", "Subscription & usage"],
    ["academics", "academic.timetables.manage", "/academic/agent-cover", "Timetable"],
    ["people", "enrollment.intakes.manage", "/academic/students", "Students"],
    ["admissions", "enrollment.applications.list", "/admin/admissions/capacity", "Capacity & waitlists"],
    ["operations", "finance.reports.view", "/admin/operations/monthly-costs", "Costs & purchases"],
    ["operations", "finance.procurement.review", "/admin/operations/procurement-review", "Costs & purchases"],
    ["operations", "ops.maintenance.manage", "/admin/operations/maintenance", "Maintenance"],
    ["operations", "finance.payroll.approve", "/admin/operations/payroll", "Payroll"],
  ] as const)("shows %s tasks only with access to %s", (domain, capability, href, task) => {
    const access: typeof ready = { ...ready,
      membership: { personId: "person", membershipId: "membership", displayTitle: null, isProprietor: false },
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true },
      effectiveCapabilities: [capability],
    };
    const features = { billing: true, collectionsV2: true, admissions: true, admissionsCapacity: true, opsFinance: true, mondayOps: true, payroll: true };
    const sections = getAccessibleWorkspaceSections("admin", { access, features });
    expect(groupAdminDirectorySections(sections.filter(page => page.domain === domain)).find(group => group.title === task)?.links.map(page => page.href)).toContain(href);
    expect(getAccessibleWorkspaceSections("admin", { access: { ...access, effectiveCapabilities: [] }, features }).map(page => page.href)).not.toContain(href);
    expect(WORKSPACE_ROUTE_REGISTRY.find(page => page.path === href)?.group).toBe(task);
  });

  it("shows Parent setup emails only with both enrollment and parent messaging access", () => {
    const href = "/admin/people/parent-setup-emails";
    const managed: typeof ready = { ...ready, compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    const withCapabilities = (...effectiveCapabilities: typeof ready.effectiveCapabilities) => ({ ...managed, effectiveCapabilities });
    const people = groupAdminDirectorySections(getAccessibleWorkspaceSections("admin", { access: withCapabilities("enrollment.intakes.manage", "comms.parents.send") })
      .filter(page => page.domain === "people"));
    expect(people.find(group => group.title === "Family Portal")?.links.map(page => [page.href, page.label])).toEqual([[href, "Parent setup emails"]]);
    expect(getAdminWorkspaceAccess(href, withCapabilities("enrollment.intakes.manage")).state).toBe("forbidden");
    expect(getAdminWorkspaceAccess(href, withCapabilities("comms.parents.send")).state).toBe("forbidden");
    expect(getAdminWorkspaceAccess(`${href}/other`, withCapabilities("enrollment.intakes.manage", "comms.parents.send")).state).toBe("forbidden");
    // Role-only legacy admins do not inherit this page.
    expect(getAdminWorkspaceAccess(href, ready).state).toBe("forbidden");
  });
});

describe("class workspace routes", () => {
  const paths = ["/academic/students", "/assessments/results/entry", "/assessments/report-cards",
    "/billing/collections", "/billing", "/academic/timetable", "/admin/admissions/capacity"];
  const allCapabilities = ["academic.assessments.enter", "academic.report_cards.preview", "academic.timetables.manage",
    "academic.classes.manage", "enrollment.intakes.manage", "finance.reports.view"] as const;

  it("orders class views from the Admin registry without adding them to Teacher", () => {
    expect(getWorkspaceSections("admin").filter(item => item.classContext)
      .sort((a, b) => (a.classContext ?? 0) - (b.classContext ?? 0)).map(item => item.href)).toEqual(paths);
    expect(getWorkspaceSections("teacher").some(item => item.classContext)).toBe(false);
    expect(getWorkspaceSections("admin").find(item => item.href === "/academic/classes")).toMatchObject({ domain: "academics", task: "Academic setup" });
  });

  it.each([
    ["Bursar", ["finance.reports.view"], paths.slice(3, 5)],
    ["Exam officer", ["academic.assessments.enter", "academic.report_cards.preview"], paths.slice(1, 3)],
    ["Proprietor", allCapabilities, paths],
  ] as const)("shows only the %s's authorized class views", (displayTitle, effectiveCapabilities, expected) => {
    const access: typeof ready = { ...ready, displayTitle, effectiveCapabilities: [...effectiveCapabilities],
      membership: { personId: "person", membershipId: "member", displayTitle, isProprietor: displayTitle === "Proprietor" },
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true },
    };
    const sections = getAccessibleWorkspaceSections("admin", { access, features: {
      billing: true, collectionsV2: true, admissions: true, admissionsCapacity: true, mondayOps: true,
    } });
    expect(sections.filter(item => item.classContext && hasAdminRouteCapability(item.href, access))
      .sort((a, b) => (a.classContext ?? 0) - (b.classContext ?? 0)).map(item => item.href)).toEqual(expected);
  });
});

describe("record profile routes", () => {
  it.each([
    ["student", "academic.report_cards.preview"],
    ["staff", "staff.list.view"],
    ["class", "academic.classes.manage"],
  ] as const)("registers the %s profile with explicit access, including for legacy accounts", (kind, capability) => {
    const path = `/admin/records/${kind}`;
    expect(findAdminWorkspacePage(path)?.id).toBe(`${kind}-profile`);
    expect(getAdminWorkspaceAccess(path, ready).state).toBe("forbidden");
    expect(getAdminWorkspaceAccess(path, { ...ready, effectiveCapabilities: [capability] }).state).toBe("allowed");
  });
});

describe("timetable, cover desk and Cover Assistant access", () => {
  it("uses managed branch authority even for a scheduler without a legacy admin row", () => {
    const scheduler: typeof ready = { ...ready,
      membership: { personId: "scheduler", membershipId: "schedule-membership", displayTitle: null, isProprietor: false },
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true, legacyUserId: null, legacyRole: null },
      effectiveCapabilities: ["academic.timetables.manage"],
    };
    for (const path of ["/academic/timetable", "/academic/timetable/cover", "/academic/agent-cover"]) {
      expect(findAdminWorkspacePage(path)?.domain).toBe("academics");
      expect(getAdminWorkspaceAccess(path, scheduler).state).toBe("allowed");
      expect(getAdminWorkspaceAccess(path, scheduler, true).state).toBe("allowed");
      expect(getAdminWorkspaceAccess(path, { ...ready, effectiveCapabilities: scheduler.effectiveCapabilities }).state).toBe("forbidden");
      expect(getAdminWorkspaceAccess(path, { ...scheduler, effectiveCapabilities: ["staff.list.view", "academic.classes.manage"] }).state).toBe("forbidden");
      expect(getWorkspaceModuleDenial("admin", path, { mondayOps: false })?.state).toBe("module_disabled");
      expect(getWorkspaceModuleDenial("admin", path, { mondayOps: true })).toBeNull();
    }
  });
});

it("registers fee clearance under Finance and requires reporting access", () => {
  const path = "/billing/clearance";
  expect(findAdminWorkspacePage(path)).toMatchObject({ id: "billing-clearance", domain: "finance" });
  expect(getAdminWorkspaceAccess(path, { ...ready, effectiveCapabilities: ["gate.scan"] }).state).toBe("forbidden");
  expect(getAdminWorkspaceAccess(path, { ...ready, effectiveCapabilities: ["finance.reports.view"] }).state).toBe("allowed");
  expect(getWorkspaceModuleDenial("admin", path, { billing: true })?.state).toBe("module_disabled");
  expect(getWorkspaceModuleDenial("admin", path, { billing: true, collectionsV2: true })).toBeNull();
});

describe("maintenance and payroll routes", () => {
  it.each([
    ["maintenance", "mondayOps", "ops.maintenance.manage"],
    ["payroll", "payroll", "finance.payroll.manage"],
    ["payroll", "payroll", "finance.payroll.approve"],
  ] as const)("gates %s by its module and %s access", (route, feature, capability) => {
    const path = `/admin/operations/${route}`;
    const access: typeof ready = { ...ready,
      membership: { personId: "staff", membershipId: "branch-member", displayTitle: null, isProprietor: false },
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true, legacyUserId: null, legacyRole: null },
      effectiveCapabilities: [capability],
    };
    expect(findAdminWorkspacePage(path)?.domain).toBe("operations");
    expect(isWorkspaceBranchScopedRoute("admin", path)).toBe(true);
    expect(getAdminWorkspaceAccess(path, access).state).toBe("allowed");
    expect(getAdminWorkspaceAccess(path, { ...ready, effectiveCapabilities: [capability] }).state).toBe("forbidden");
    expect(getAdminWorkspaceAccess(path, { ...access, effectiveCapabilities: ["ops.inventory.manage", "finance.reports.view"] }).state).toBe("forbidden");
    expect(getWorkspaceModuleDenial("admin", path, { [feature]: false })?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("admin", path, { [feature]: true })).toBeNull();
  });
});

describe("selected branch session scoring route", () => {
  it("admits only a member with grading policy capability", () => {
    const access = { ...ready, branch: { ...ready.branch, schoolId: "branch" },
      membership: { personId: "person", membershipId: "membership", displayTitle: null, isProprietor: false },
      effectiveCapabilities: ["academic.grading_bands.manage"] } as Extract<WorkspaceAccessSummary, { state: "ready" }>;
    expect(isWorkspaceBranchScopedRoute("admin", "/assessments/setup/exam-recording")).toBe(true);
    expect(getBranchScopedWorkspaceAccess("admin", "/assessments/setup/exam-recording", access).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("admin", "/assessments/setup/exam-recording",
      { ...access, effectiveCapabilities: [] }).state).toBe("forbidden");
  });
});

describe("legacy workspace authority", () => {
  it("keeps legacy admin access without requiring principal baseline parity", () => {
    expect(getLegacyWorkspaceAccess("admin", ready).state).toBe("allowed");
    expect(getAccessibleWorkspaceSections("admin", { access: ready })).not.toHaveLength(0);
  });
  it("preserves teacher admission without treating an admin flag as full shell parity", () => {
    const teacher = { ...ready, compatibility: { ...ready.compatibility, legacyRole: "teacher" } };
    expect(getLegacyWorkspaceAccess("admin", teacher).state).toBe("forbidden");
    expect(getLegacyWorkspaceAccess("teacher", teacher).state).toBe("allowed");
    expect(getLegacyWorkspaceAccess("admin", { ...teacher, compatibility: { ...teacher.compatibility, legacyIsSchoolAdmin: true } }).state).toBe("forbidden");
    expect(getLegacyWorkspaceAccess("teacher", { ...teacher, compatibility: { ...teacher.compatibility, legacyRole: "student" } }).state).toBe("forbidden");
  });
  it("does not use capability or title as a legacy projection or switched-route adapter", () => {
    for (const access of [
      { ...ready, compatibility: { ...ready.compatibility, legacyUserId: null } },
      { ...ready, branch: { ...ready.branch, schoolId: "other" } },
      { ...ready, compatibility: { ...ready.compatibility, legacyDefaultSchoolId: null } },
    ]) {
      expect(getLegacyWorkspaceAccess("admin", access).state).toBe("reconciliation_required");
      expect(getAccessibleWorkspaceSections("admin", { access })).toEqual([]);
    }
  });
  it("distinguishes loading, signed out, suspended, revoked and reconciliation states", () => {
    expect(getLegacyWorkspaceAccess("admin", undefined).state).toBe("loading");
    expect(getLegacyWorkspaceAccess("admin", { state: "unauthenticated" }).state).toBe("unauthenticated");
    for (const state of ["suspended", "forbidden", "reconciliation_required"] as const) {
      const access = { state, message: "Contact administrator" };
      expect(getLegacyWorkspaceAccess("admin", access)).toEqual(access);
      expect(getAccessibleWorkspaceSections("admin", { access })).toEqual([]);
    }
  });
});

describe("managed capability navigation and deep links", () => {
  it("admits delegated finance users to the reviewed default-school billing route", () => {
    const delegatedBillingManager = {
      ...ready,
      compatibility: {
        ...ready.compatibility,
        permissionManaged: true,
        legacyRole: "teacher",
      },
      effectiveCapabilities: ["finance.reports.view", "finance.fee_plans.manage"],
    };

    expect(getLegacyWorkspaceAccess("admin", delegatedBillingManager).state).toBe("forbidden");
    expect(getDefaultSchoolWorkspaceAccess("admin", "/billing", delegatedBillingManager).state).toBe("allowed");
    expect(getDefaultSchoolWorkspaceAccess("admin", "/billing/plans", delegatedBillingManager).state).toBe("allowed");
    expect(getDefaultSchoolWorkspaceAccess("admin", "/admin", delegatedBillingManager).state).toBe("forbidden");
    expect(getDefaultSchoolWorkspaceAccess("admin", "/billing", {
      ...delegatedBillingManager,
      effectiveCapabilities: ["finance.fee_plans.manage"],
    }).state).toBe("forbidden");
  });

  it("allows class capacity without granting application review", () => {
    const path = "/admin/admissions/capacity";
    const access: typeof ready = { ...ready,
      membership: { personId: "person", membershipId: "member", displayTitle: null, isProprietor: false },
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true },
      effectiveCapabilities: ["enrollment.applications.list"] };
    expect(getWorkspaceCapabilityDenial("admin", path, ready)?.state).toBe("forbidden");
    expect(getWorkspaceCapabilityDenial("admin", path, access)).toBeNull();
    expect(getWorkspaceCapabilityDenial("admin", "/admin/admissions/AP-demo", access)?.state).toBe("forbidden");
    expect(getWorkspaceCapabilityDenial("admin", "/admin/admissions/AP-demo", {
      ...access, effectiveCapabilities: ["enrollment.applications.view_basic"],
    })).toBeNull();
  });

  it("requires the dashboard capability even before legacy cutover", () => {
    expect(getWorkspaceCapabilityDenial("admin", "/admin/dashboard", ready)?.state).toBe("forbidden");
    const managed = { ...ready, compatibility: { ...ready.compatibility, permissionManaged: true } };
    expect(getWorkspaceCapabilityDenial("admin", "/admin/dashboard", managed)?.state).toBe("forbidden");
    expect(getAccessibleWorkspaceSections("admin", { access: managed })).toEqual([]);
    const access = { ...managed, effectiveCapabilities: ["settings.general.view"] };
    expect(getWorkspaceCapabilityDenial("admin", "/admin/dashboard", access)).toBeNull();
    expect(getAccessibleWorkspaceSections("admin", { access }).map(section => section.href)).toEqual(["/admin/dashboard"]);
    expect(getWorkspaceCapabilityDenial("admin", "/unknown", access)?.state).toBe("forbidden");
  });
  it("admits only the exact Admin Users route for directory viewers", () => {
    const access = { ...ready, compatibility: { ...ready.compatibility, permissionManaged: true }, effectiveCapabilities: ["staff.list.view"] };
    expect(getWorkspaceCapabilityDenial("admin", "/admin", access)).toBeNull();
    expect(getAccessibleWorkspaceSections("admin", { access }).map(section => section.href)).toContain("/admin");
    expect(getWorkspaceCapabilityDenial("admin", "/admin/unreviewed", access)?.state).toBe("forbidden");
  });
  it.each([
    ["/academic/students", "enrollment.intakes.manage"],
    ["/billing", "finance.reports.view"],
    ["/admin/audit", "audit.branch.view"],
    ["/admin/permissions", "staff.permissions.manage"],
    ["/admin/settings", "settings.branding.manage"],
    ["/assessments/report-cards", "academic.report_cards.preview"],
  ])("uses the same effective permission for %s navigation and nested URLs", (path, capability) => {
    const access = { ...ready, compatibility: { ...ready.compatibility, permissionManaged: true }, effectiveCapabilities: [capability] };
    expect(getWorkspaceCapabilityDenial("admin", `${path}/detail`, access)).toBeNull();
    expect(getAccessibleWorkspaceSections("admin", { access }).some(s => s.href === path)).toBe(true);
    const restricted = { ...access, effectiveCapabilities: [] };
    expect(getWorkspaceCapabilityDenial("admin", `${path}/detail`, restricted)?.state).toBe("forbidden");
    expect(getAccessibleWorkspaceSections("admin", { access: restricted }).some(s => s.href === path)).toBe(false);
  });
  it("admits general-profile and branding settings authorities independently", () => {
    for (const capability of ["settings.general.edit", "settings.branding.manage"] as const) {
      const access = {
        ...ready,
        compatibility: { ...ready.compatibility, permissionManaged: true },
        effectiveCapabilities: [capability],
      };
      expect(getWorkspaceCapabilityDenial("admin", "/admin/settings", access)).toBeNull();
    }
  });
  it("admits managed teacher planning without granting curriculum administration or upload authority", () => {
    const planning = { ...ready, compatibility: { ...ready.compatibility, permissionManaged: true }, effectiveCapabilities: ["academic.planning.use"] };
    expect(getWorkspaceCapabilityDenial("teacher", "/planning/library", planning)).toBeNull();
    expect(getAccessibleWorkspaceSections("teacher", { access: planning }).map(section => section.href)).toContain("/planning");
    expect(getWorkspaceCapabilityDenial("admin", "/academic/knowledge/library", planning)?.state).toBe("forbidden");

    const uploadOnly = { ...planning, effectiveCapabilities: ["assets.upload"] };
    expect(getWorkspaceCapabilityDenial("teacher", "/planning/library", uploadOnly)?.state).toBe("forbidden");
    const curriculumManager = { ...planning, effectiveCapabilities: ["academic.curriculum.manage"] };
    expect(getWorkspaceCapabilityDenial("teacher", "/planning/library", curriculumManager)).toBeNull();
  });
  it("never treats a Platform identity, an absent cutover flag or a lookalike path as compatibility", () => {
    expect(getWorkspaceCapabilityDenial("admin", "/unknown", { ...ready, compatibility: { ...ready.compatibility, permissionManaged: undefined } })?.state).toBe("forbidden");
    expect(getWorkspaceCapabilityDenial("admin", "/academic/students-other", { ...ready, compatibility: { ...ready.compatibility, permissionManaged: true }, effectiveCapabilities: ["enrollment.intakes.manage"] })?.state).toBe("forbidden");
    const platform = { ...ready, compatibility: { ...ready.compatibility, mode: "platform" as const } };
    expect(getLegacyWorkspaceAccess("admin", platform).state).toBe("forbidden");
    expect(getAccessibleWorkspaceSections("admin", { access: platform })).toEqual([]);
  });
});

describe("post-sign-in routing and isolated workspaces", () => {
  const managed = {
    ...ready,
    membership: { personId: "person", membershipId: "membership", displayTitle: null, isProprietor: false },
    compatibility: { ...ready.compatibility, mode: "canonical" as const, permissionManaged: true },
  };
  const admin = { ...managed, effectiveCapabilities: ["settings.general.view"] };
  const standaloneOnly = (capability: string) => ({
    ...managed,
    effectiveCapabilities: [capability],
    compatibility: { ...managed.compatibility, legacyRole: null, legacyUserId: null },
  });

  it.each([["gate", "gate.scan"], ["ops", "ops.inventory.manage"]] as const)(
    "admits %s only with canonical managed membership and its explicit capability", (workspace, cap) => {
      const path = `/${workspace}`;
      const standalone = standaloneOnly(cap);
      for (const access of [
        { ...ready, effectiveCapabilities: [cap] },
        { ...standalone, membership: null },
        { ...standalone, effectiveCapabilities: [] },
        { ...standalone, compatibility: { ...standalone.compatibility, permissionManaged: false } },
        { ...standalone, compatibility: { ...standalone.compatibility, mode: "platform" as const } },
      ]) {
        expect(getWorkspaceCapabilityDenial(workspace, path, access)?.state).toBe("forbidden");
        expect(resolvePostSignInRoute(access)).not.toBe(path);
      }
      expect(getWorkspaceCapabilityDenial("admin", path, ready)?.state).toBe("forbidden");
      expect(getWorkspaceCapabilityDenial(workspace, path, standalone)).toBeNull();
      expect(getBranchScopedWorkspaceAccess(workspace, `${path}/detail`, standalone).state).toBe("allowed");
      expect(getWorkspaceCapabilityDenial("admin", "/admin/dashboard", standalone)?.state).toBe("forbidden");
      expect(resolvePostSignInRoute(standalone, { callbackUrl: "/admin/dashboard" })).toBe(path);
    },
  );

  it("prefers Admin Home, then a permitted staff route, and picks Gate before Ops for dual access", () => {
    const dual = ["gate.scan", "ops.inventory.manage"];
    expect(resolvePostSignInRoute({ ...admin, effectiveCapabilities: [...admin.effectiveCapabilities, ...dual] })).toBe("/admin/dashboard");
    expect(resolvePostSignInRoute({ ...standaloneOnly(dual[0]), effectiveCapabilities: dual })).toBe("/gate");
    expect(resolvePostSignInRoute({ ...managed, effectiveCapabilities: ["academic.assessments.enter"] })).toBe("/assessments/results/entry");
    expect(resolvePostSignInRoute({
      ...managed, effectiveCapabilities: ["finance.reports.view"],
      compatibility: { ...managed.compatibility, legacyRole: "teacher" },
    })).toBe("/admin/dashboard");
    expect(resolvePostSignInRoute({ ...managed, effectiveCapabilities: ["audit.branch.view"] }, { branchScopedOnly: true })).toBe("/admin/audit");
    expect(resolvePostSignInRoute({ ...managed, effectiveCapabilities: [] })).toBeNull();
    expect(resolvePostSignInRoute({ ...admin, branch: { ...admin.branch, status: "suspended" } })).toBeNull();
  });

  it("honors only registered authorized callback pages and keeps their query and fragment", () => {
    const access = { ...admin, effectiveCapabilities: [...admin.effectiveCapabilities, "enrollment.applications.view_basic"] };
    const callbackUrl = "/admin/admissions/application-1?tab=documents#review";
    expect(resolvePostSignInRoute(access, { callbackUrl, features: { admissions: true } })).toBe(callbackUrl);
    expect(resolvePostSignInRoute(access, { callbackUrl, features: { admissions: false } })).toBe("/admin/dashboard");
    expect(resolvePostSignInRoute(admin, { callbackUrl })).toBe("/admin/dashboard");
    for (const invalid of ["https://example.test/admin", "//example.test/admin", "admin", "/sign-in", "/admin/dashboard/unregistered", "/gate"]) {
      expect(resolvePostSignInRoute(admin, { callbackUrl: invalid })).toBe("/admin/dashboard");
    }
  });
});

describe("selected branch route adapters", () => {
  const selected = {
    ...ready,
    branch: { ...ready.branch, schoolId: "branch-two" },
    membership: { membershipId: "membership-two", personId: "person", displayTitle: "Admin", isProprietor: false },
    effectiveCapabilities: ["staff.permissions.manage", "audit.branch.view"],
    compatibility: { ...ready.compatibility, mode: "canonical" as const },
  };

  it("admits only audited explicit-school callers and requires canonical target membership", () => {
    expect(isWorkspaceBranchScopedRoute("admin", "/admin/permissions")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("admin", "/admin/dashboard")).toBe(true);
    for (const unaudited of ["/admin/dashboard/extra", "/billing/subscription/extra", "/admin/settings/group-defaults/extra", "/admin/group/extra"]) {
      expect(isWorkspaceBranchScopedRoute("admin", unaudited)).toBe(false);
      expect(getBranchScopedWorkspaceAccess("admin", unaudited, selected).state).toBe("reconciliation_required");
    }
    expect(getBranchScopedWorkspaceAccess("admin", "/admin/permissions", selected).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("admin", "/admin/dashboard", selected).state).toBe("forbidden");
    expect(getBranchScopedWorkspaceAccess("admin", "/admin/permissions", { ...selected, membership: null }).state).toBe("forbidden");
  });

  it.each([
    ["/academic/sessions", "academic.classes.manage"],
    ["/academic/classes", "academic.classes.manage"],
    ["/academic/subjects", "academic.subjects.manage"],
    ["/academic/events", "academic.classes.manage"],
    ["/assessments/results/entry", "academic.assessments.enter"],
    ["/assessments/report-cards", "academic.report_cards.preview"],
    ["/assessments/report-cards/release", "academic.report_cards.preview"],
    ["/billing/subscription", "finance.reports.view"],
    ["/billing/usage", "finance.reports.view"],
    ["/assessments/report-card-extras", "academic.report_cards.preview"],
    ["/assessments/report-cards/manual-adjustments", "academic.assessments.adjust"],
    ["/assessments/report-cards/backfill", "academic.assessments.adjust"],
    ["/assessments/setup/report-card-bundles", "academic.grading_bands.manage"],
    ["/assessments/setup/reporting-modes", "academic.grading_bands.manage"],
    ["/academic/knowledge/library", "academic.curriculum.manage"],
    ["/academic/knowledge/templates", "academic.curriculum.manage"],
    ["/academic/knowledge/curriculum-import", "academic.curriculum.manage"],
    ["/academic/knowledge/curriculum-readiness", "academic.curriculum.manage"],
    ["/academic/knowledge/assessment-profiles", "academic.curriculum.manage"],
    ["/admin/settings/group-defaults", "settings.general.edit"],
    ["/academic/students/onboarding", "enrollment.intakes.manage"],
    ["/academic/students/profile-corrections", "enrollment.intakes.manage"],
    ["/academic/students/transfers", "enrollment.intakes.manage"],
    ["/admin/records/family", "enrollment.intakes.manage"],
    ["/students/import", "system.migration.execute"],
    ["/academic/students/import", "system.migration.execute"],
    ["/admin/settings/site", "settings.branding.manage"],
    ["/admin", "staff.list.view"],
    ["/admin/group", "audit.group.view"],
    ["/admin/records/student", "enrollment.intakes.manage"],
    ["/admin/records/class", "academic.classes.manage"],
  ])("scopes %s exactly and requires %s", (path, capability) => {
    const secondary = path === "/assessments/setup/reporting-modes" ? "academic.classes.manage"
      : capability === "academic.assessments.adjust" ? "academic.report_cards.preview" : undefined;
    const operator = { ...selected, effectiveCapabilities: secondary ? [capability, secondary] : [capability] };
    if (secondary) {
      for (const single of [capability, secondary]) {
        expect(getBranchScopedWorkspaceAccess("admin", path, { ...selected, effectiveCapabilities: [single] }).state).toBe("forbidden");
      }
    }
    expect(WORKSPACE_ROUTE_REGISTRY.find(route => route.workspace === "admin" && route.path === path))
      .toMatchObject({ branchScoped: true, branchScopedExact: true });
    expect(getBranchScopedWorkspaceAccess("admin", path, operator).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("admin", path, { ...operator, effectiveCapabilities: [] }).state).toBe("forbidden");
    expect(getBranchScopedWorkspaceAccess("admin", `${path}/unreviewed`, operator).state).toBe("reconciliation_required");
  });

  it.each([
    "/assessments/report-cards/unreviewed",
    "/academic/timetable/unreviewed",
    "/admin/audit/unreviewed",
  ])("keeps the unaudited %s route unavailable on a selected branch", path => {
    expect(getAdminWorkspaceAccess(path, {
      ...selected, effectiveCapabilities: ["academic.report_cards.preview", "academic.assessments.adjust", "academic.report_cards.publish_final"],
    }, true).state).toBe("reconciliation_required");
  });

  it("allows the student editor without opening unknown descendants", () => {
    const editor = "/academic/students/edit";
    const enrollmentAccess = { ...selected, effectiveCapabilities: ["enrollment.intakes.manage"] };
    expect(getBranchScopedWorkspaceAccess("admin", editor, enrollmentAccess).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("admin", editor, selected).state).toBe("forbidden");
    for (const unaudited of [`${editor}/extra`, "/academic/students/unreviewed", "/admin/records/family/extra"]) {
      expect(getBranchScopedWorkspaceAccess("admin", unaudited, enrollmentAccess).state).toBe("reconciliation_required");
    }
  });

  it("does not extend an audited page to an unregistered child", () => {
    expect(isWorkspaceBranchScopedRoute("admin", "/admin/assets/unknown")).toBe(false);
    expect(isWorkspaceBranchScopedRoute("admin", "/admin/admissions/example/unknown")).toBe(false);
    expect(isWorkspaceBranchScopedRoute("teacher", "/planning/library/unknown")).toBe(false);
  });

  it("requires a target admin and branch audit authority for archives without changing default access", () => {
    const path = "/academic/archived-records";
    expect(getAdminWorkspaceAccess(path, ready).state).toBe("allowed");
    expect(getAdminWorkspaceAccess(path, selected, true).state).toBe("allowed");
    expect(getAdminWorkspaceAccess(path, { ...selected, effectiveCapabilities: [] }, true).state).toBe("forbidden");
    for (const change of [{ legacyUserId: null }, { legacyRole: "teacher" }]) {
      expect(getAdminWorkspaceAccess(path, {
        ...selected, compatibility: { ...selected.compatibility, ...change },
      }, true).state).toBe("forbidden");
    }
  });

  it("projects only selected-school-safe navigation and enforces each route capability", () => {
    const sections = getAccessibleWorkspaceSections("admin", { access: selected, branchScopedOnly: true });
    expect(sections.map(section => section.href)).toEqual(expect.arrayContaining(["/admin/permissions", "/admin/audit"]));
    expect(sections.map(section => section.href)).not.toContain("/admin/dashboard");
    expect(sections.map(section => section.href)).not.toContain("/academic/students");
    expect(getBranchScopedWorkspaceAccess("admin", "/admin/assets", selected).state).toBe("forbidden");
  });

  it.each([
    ["/assessments/exams", "academic.assessments.enter"],
    ["/assessments/report-card-workbench", "academic.report_cards.preview"],
    ["/assessments/report-card-extras", "academic.report_cards.preview"],
    ["/planning", "academic.planning.use"],
    ["/planning/videos", "academic.planning.use"],
    ["/planning/question-bank", "academic.planning.use"],
  ])("requires a target Teacher workspace role and authority on %s", (path, capability) => {
    const viewer = {
      ...selected, effectiveCapabilities: [capability],
      compatibility: { ...selected.compatibility, permissionManaged: true, legacyRole: "teacher" },
    };
    expect(getBranchScopedWorkspaceAccess("teacher", path, viewer).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("teacher", path, { ...viewer, effectiveCapabilities: [] }).state).toBe("forbidden");
    for (const change of [{ legacyRole: "staff" }, { legacyUserId: null }]) {
      expect(getBranchScopedWorkspaceAccess("teacher", path, {
        ...viewer, compatibility: { ...viewer.compatibility, ...change },
      }).state).toBe("forbidden");
    }
  });

  it("allows only the fully scoped teacher assessment, enrollment, and planning chains", () => {
    const teacher = {
      ...selected,
      effectiveCapabilities: ["academic.assessments.enter", "enrollment.intakes.manage", "academic.planning.use"],
      compatibility: { ...selected.compatibility, legacyRole: "teacher", permissionManaged: true },
      teacherAssignments: { source: "domain_checks_required" as const, legacyTeacherId: "teacher-two" },
    };
    expect(isWorkspaceBranchScopedRoute("teacher", "/")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/assessments/exams/entry")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/assessments/report-cards")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/enrollment/subjects")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/planning/lesson-plans")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/planning/library")).toBe(true);
    expect(isWorkspaceBranchScopedRoute("teacher", "/planning/videos")).toBe(true);
    expect(getAccessibleWorkspaceSections("teacher", { access: teacher, branchScopedOnly: true }).map(section => section.href))
      .toEqual(["/", "/assessments/exams/entry", "/enrollment/subjects", "/planning", "/planning/library", "/planning/videos"]);
    expect(getAccessibleWorkspaceSections("teacher", { access: teacher, branchScopedOnly: true, teacherHasAssignments: false }).map(section => section.href))
      .toEqual(["/", "/planning", "/planning/library", "/planning/videos"]);
    expect(getBranchScopedWorkspaceAccess("teacher", "/assessments/report-cards", {
      ...teacher,
      effectiveCapabilities: [...teacher.effectiveCapabilities, "academic.report_cards.preview"],
    }).state).toBe("allowed");
    const unscopedDecision = getBranchScopedWorkspaceAccess("teacher", "/planning/videos/unreviewed", teacher);
    expect(unscopedDecision.state).toBe("reconciliation_required");
    expect("message" in unscopedDecision ? unscopedDecision.message : "").not.toMatch(/domain adapters|data calls/i);

    // S1: Unmanaged (invite-claimed / transferred) teachers on a second school can open scoped planning/library routes
    const unmanagedTeacher = {
      ...teacher,
      effectiveCapabilities: [],
      compatibility: { ...teacher.compatibility, permissionManaged: false },
    };
    expect(getBranchScopedWorkspaceAccess("teacher", "/planning/lesson-plans", unmanagedTeacher).state).toBe("allowed");
    expect(getBranchScopedWorkspaceAccess("teacher", "/planning/library", unmanagedTeacher).state).toBe("allowed");
    expect(
      getBranchScopedWorkspaceAccess("teacher", "/planning/lesson-plans", {
        ...unmanagedTeacher,
        compatibility: { ...unmanagedTeacher.compatibility, legacyRole: "parent" },
      }).state,
    ).toBe("forbidden");
  });

  it("keeps the dashboard and non-class tools visible for an unassigned legacy teacher", () => {
    const teacher = {
      ...ready,
      compatibility: { ...ready.compatibility, legacyRole: "teacher" },
      teacherAssignments: { source: "domain_checks_required" as const, legacyTeacherId: "teacher" },
    };
    const paths = getAccessibleWorkspaceSections("teacher", {
      access: teacher,
      teacherHasAssignments: false,
    }).map((section) => section.href);

    expect(paths).toEqual(expect.arrayContaining(["/", "/planning", "/planning/library", "/planning/videos"]));
    expect(paths).not.toContain("/assessments/exams/entry");
    expect(paths).not.toContain("/assessments/report-card-workbench");
    expect(paths).not.toContain("/enrollment/subjects");
    expect(isTeacherAssignmentRequiredRoute("/assessments/report-cards")).toBe(true);
    expect(isTeacherAssignmentRequiredRoute("/planning/library")).toBe(false);
  });
});

describe("module defaults", () => {
  it("preserves legacy access while new schools and V2 modules start disabled", () => {
    expect(resolveSchoolModuleFeatures(undefined)).toEqual({
      familyPortal: true,
      billing: true,
      curriculum: true,
      knowledgeLibrary: true,
      admissions: false,
      collectionsV2: false,
      bulkCertification: false,
      admissionsCapacity: false,
      gateAttendance: false,
      opsFinance: false,
      mondayOps: false,
      payroll: false,
    });
    expect(NEW_SCHOOL_MODULE_DEFAULTS).toEqual({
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
    });
  });
});

describe("V2 module route gating", () => {
  it("gates Collections, Seat Capacity, Gate, and Ops routes independently from legacy defaults", () => {
    expect(getWorkspaceModuleDenial("admin", "/billing", undefined)).toBeNull();
    expect(getWorkspaceModuleDenial("admin", "/billing/collections", undefined)?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("admin", "/billing/collections", { billing: false, collectionsV2: true })?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("admin", "/billing/collections", { billing: true, collectionsV2: true })).toBeNull();

    expect(getWorkspaceModuleDenial("admin", "/admin/admissions/capacity", { admissions: true })?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("admin", "/admin/admissions/capacity", { admissions: false, admissionsCapacity: true })?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("admin", "/admin/admissions/capacity", { admissions: true, admissionsCapacity: true })).toBeNull();

    expect(getWorkspaceModuleDenial("gate", "/gate", undefined)?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("gate", "/gate", { gateAttendance: true })).toBeNull();
    expect(getWorkspaceModuleDenial("ops", "/ops", undefined)?.state).toBe("module_disabled");
    expect(getWorkspaceModuleDenial("ops", "/ops", { opsFinance: true })).toBeNull();
    for (const path of ["/admin/operations/monthly-costs", "/admin/operations/procurement-review"]) {
      expect(getWorkspaceModuleDenial("admin", path, undefined)?.state).toBe("module_disabled");
      expect(getWorkspaceModuleDenial("admin", path, { opsFinance: true })).toBeNull();
    }

    expect(getWorkspaceModuleDenial("admin", "/assessments/report-cards", { bulkCertification: false })).toBeNull();

    const gateOnly = {
      ...ready,
      membership: { membershipId: "m-gate", personId: "p-gate", displayTitle: "Security", isProprietor: false },
      effectiveCapabilities: ["gate.scan"],
      compatibility: { ...ready.compatibility, mode: "canonical" as const, permissionManaged: true, legacyRole: "staff" },
    };
    expect(resolvePostSignInRoute(gateOnly, { features: { gateAttendance: false } })).toBeNull();
    expect(resolvePostSignInRoute(gateOnly, { features: { gateAttendance: true } })).toBe("/gate");

    const opsOnly = {
      ...ready,
      membership: { membershipId: "m-ops", personId: "p-ops", displayTitle: "Operations", isProprietor: false },
      effectiveCapabilities: ["ops.inventory.manage"],
      compatibility: { ...ready.compatibility, mode: "canonical" as const, permissionManaged: true, legacyRole: "staff" },
    };
    expect(resolvePostSignInRoute(opsOnly, { features: { opsFinance: false } })).toBeNull();
    expect(resolvePostSignInRoute(opsOnly, { features: { opsFinance: true } })).toBe("/ops");
  });
});

describe("module navigation and deep links", () => {
  it("uses the same module rules for real Admin and Teacher routes", () => {
    const features = {
      familyPortal: false,
      billing: false,
      curriculum: false,
      knowledgeLibrary: false,
      admissions: false,
    };
    const adminSections = getAccessibleWorkspaceSections("admin", {
      access: ready,
      features,
    });
    for (const path of [
      "/billing",
      "/academic/knowledge/curriculum-import",
      "/academic/knowledge/curriculum-readiness",
      "/academic/knowledge/templates",
      "/academic/knowledge/assessment-profiles",
      "/academic/knowledge/library",
      "/admin/admissions",
    ]) {
      expect(adminSections.some((section) => section.href === path)).toBe(false);
      expect(
        getWorkspaceModuleDenial("admin", `${path}/details`, features)?.state,
      ).toBe("module_disabled");
    }
    for (const path of [
      "/planning",
      "/planning/lesson-plans",
      "/planning/library",
      "/planning/question-bank",
      "/planning/videos",
    ]) {
      expect(getWorkspaceModuleDenial("teacher", path, features)?.state).toBe(
        "module_disabled",
      );
    }
    expect(
      getWorkspaceModuleDenial("admin", "/academic/students/onboarding", features),
    ).toBeNull();
    expect(
      getWorkspaceModuleDenial("admin", "/academic/students/import", features),
    ).toBeNull();
    expect(
      getWorkspaceModuleDenial("admin", "/academic/students", features),
    ).toBeNull();
    expect(getWorkspaceModuleDenial("admin", "/billing-other", features)).toBeNull();
  });
  it("keeps Portal family navigation separate from staff capabilities", () => {
    expect(getAccessibleWorkspaceSections("portal", { access: { state: "forbidden", message: "No staff membership" }, userRole: "parent" }).map(section => section.href)).toContain("/billing");
    expect(getAccessibleWorkspaceSections("portal", { features: { familyPortal: false }, userRole: "parent" })).toEqual([]);
    expect(getWorkspaceModuleDenial("portal", "/results", { familyPortal: false })?.state).toBe("module_disabled");
    expect(getAccessibleWorkspaceSections("portal", { features: { billing: false }, userRole: "parent" }).map(section => section.href)).not.toContain("/billing");
    expect(getWorkspaceModuleDenial("portal", "/billing/invoice", { billing: false })?.state).toBe("module_disabled");
    expect(getAccessibleWorkspaceSections("portal", { userRole: "parent" }).map(section => section.href)).not.toContain("/learning/topics");
    expect(getAccessibleWorkspaceSections("portal", { userRole: "student" }).map(section => section.href)).toContain("/learning/topics");
    expect(getAccessibleWorkspaceSections("portal", { features: { knowledgeLibrary: false }, userRole: "student" }).map(section => section.href)).not.toContain("/learning/topics");
  });
  it("matches route segment boundaries, not lookalike prefixes", () => {
    expect(isWorkspaceSectionActive({ href: "/admin", label: "Admin", matchers: ["/admin"] }, "/administrator")).toBe(false);
  });
});
