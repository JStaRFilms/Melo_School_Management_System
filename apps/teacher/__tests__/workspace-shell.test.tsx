import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { deriveSchoolTheme } from "@school/shared/theme";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import type { BranchSummary } from "@school/shared";
import HomePage from "../app/page";
import { StaffWorkspace } from "../lib/StaffWorkspace";

const mocks = vi.hoisted(() => ({ query: vi.fn(), replace: vi.fn(), push: vi.fn(), departure: vi.fn(), select: vi.fn(), clear: vi.fn(), signOut: vi.fn() }));
let path = "/assessments/exams/entry";
let access: WorkspaceAccessSummary | undefined;
let selectedSchoolId: string | null = null;
let sessionRole = "teacher";
let branches: BranchSummary[] = [];

vi.mock("convex/react", () => ({ useQuery: (...args: unknown[]) => mocks.query(...args), useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }), useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: mocks.replace, push: mocks.push }) }));
vi.mock("@/lib/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/lib/auth-client", () => ({ authClient: { changePassword: vi.fn() } }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDepartureGuard: () => ({ requestDeparture: mocks.departure }) }));
vi.mock("@/lib/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "account", name: "Teacher", role: sessionRole } }, workspaceAccess: access,
  availableBranches: branches, selectedSchoolId, selectSchool: mocks.select, clearSelectedSchool: mocks.clear,
  isAuthenticated: true, isLoading: false, signOut: mocks.signOut,
}) }));

const defaultAccess: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", branch: { schoolId: "default", name: "Default", slug: "default", status: "active" },
  membership: { membershipId: "membership-default", personId: "person", displayTitle: "Teacher", isProprietor: false }, displayTitle: "Teacher",
  effectiveCapabilities: ["academic.assessments.enter", "enrollment.intakes.manage"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "teacher-default", legacyRole: "teacher", legacyIsSchoolAdmin: false, adminParity: "not_applicable", legacyDefaultSchoolId: "default" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: "teacher-default" },
};
const branchAccess: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  ...defaultAccess, branch: { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active" },
  membership: { membershipId: "membership-two", personId: "person", displayTitle: "Teacher", isProprietor: false },
  compatibility: { ...defaultAccess.compatibility, legacyUserId: "teacher-two" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: "teacher-two" },
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.clearAllMocks();
  localStorage.clear();
  path = "/assessments/exams/entry";
  window.history.replaceState(null, "", path);
  access = defaultAccess;
  selectedSchoolId = null;
  sessionRole = "teacher";
  branches = [
    { schoolId: "default", name: "Default", slug: "default", status: "active", isHeadquarters: true },
    { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active", isHeadquarters: false },
  ];
  mocks.departure.mockResolvedValue(true);
  mocks.query.mockImplementation((reference: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
    if (name.includes("hasTeacherAssignments")) return true;
    return { schoolId: access?.state === "ready" ? access.branch.schoolId : "default", name: "School", status: "active", features: {} };
  });
});

describe("teacher selected-branch shell", () => {
  it("re-derives branch tokens as the selected system color scheme changes", () => {
    const primaryColor = "#173731";
    const accentColor = "#1d4ed8";
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", () => media);
    mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (args === "skip") return undefined;
      if (getFunctionName(reference).includes("hasTeacherAssignments")) return true;
      return { schoolId: "default", name: "School", status: "active", theme: { primaryColor, accentColor } };
    });

    try {
      render(<StaffWorkspace><p>Exam records</p></StaffWorkspace>);
      const shell = screen.getByRole("main").closest<HTMLElement>(".melo-first-bell");
      fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
      fireEvent.click(screen.getByRole("button", { name: "System" }));
      expect(shell).toHaveClass("dark");
      expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primaryColor, accentColor, "dark")["--school-primary-surface"]);
      act(() => { media.matches = false; media.dispatchEvent(new Event("change")); });
      expect(shell).not.toHaveClass("dark");
      expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primaryColor, accentColor, "light")["--school-primary-surface"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["forbidden", "reconciliation_required"] as const)("shows the server's %s message and recovery actions", (state) => {
    access = { state, message: "Your school administrator needs to review this account." };
    selectedSchoolId = "revoked";
    mocks.signOut.mockReturnValueOnce(new Promise<void>(() => {}));
    const view = render(<StaffWorkspace><p>Private records</p></StaffWorkspace>);

    expect(screen.getByRole("alert")).toHaveTextContent(access.message);
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out / use another account" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Return to default branch" }));
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(mocks.signOut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sign out / use another account" }));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);

    mocks.signOut.mockClear();
    mocks.signOut.mockReturnValueOnce(new Promise<void>(() => {}));
    selectedSchoolId = null;
    view.rerender(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.getByRole("alert")).toHaveTextContent(access.message);
    expect(screen.queryByRole("button", { name: "Return to default branch" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out / use another account" }));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("awaits the dirty departure guard and clears route entity parameters only after approval", async () => {
    mocks.departure.mockResolvedValueOnce(false);
    const oldSearch = "?classId=default-class&sourceIds=default-source&futureRecord=default-record&releaseKind=midterm_ca";
    window.history.replaceState(null, "", `${path}${oldSearch}#old-selection`);
    render(<StaffWorkspace><p>Exam records</p></StaffWorkspace>);
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "default" });
    const switcher = screen.getByRole("button", { name: /Active branch:/ });
    fireEvent.click(switcher);
    fireEvent.click(screen.getByRole("option", { name: "Branch Two" }));
    await waitFor(() => expect(switcher).toHaveAttribute("aria-disabled", "false"));
    expect(mocks.departure).toHaveBeenCalledWith({ kind: "branch", schoolId: "branch-two" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(window.location.search).toBe(oldSearch);
    expect(window.location.hash).toBe("#old-selection");

    mocks.departure.mockResolvedValueOnce(true);
    mocks.select.mockImplementationOnce(() => {
      expect(window.location.pathname).toBe(path);
      expect(window.location.search).toBe("?releaseKind=midterm_ca");
      expect(window.location.hash).toBe("");
    });
    fireEvent.click(switcher);
    fireEvent.click(screen.getByRole("option", { name: "Branch Two" }));
    await waitFor(() => expect(mocks.select).toHaveBeenCalledWith("branch-two"));
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("shows connection issues in the header and stays quiet while connected", () => {
    render(<StaffWorkspace><p>Exam records</p></StaffWorkspace>);
    const header = within(screen.getByRole("banner"));
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    expect(header.getByRole("status")).toHaveTextContent("Browser offline");
    onLine.mockRestore();
    fireEvent(window, new Event("online"));
    expect(header.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not flash old data while a selected branch summary is revalidating", () => {
    const view = render(<StaffWorkspace><p>Default exam records</p></StaffWorkspace>);
    expect(screen.getByText("Default exam records")).toBeInTheDocument();
    selectedSchoolId = "branch-two";
    access = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    view.rerender(<StaffWorkspace><p>Default exam records</p></StaffWorkspace>);
    expect(screen.queryByText("Default exam records")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveClass("melo-loader-fullscreen");
    expect(screen.getByText("Checking workspace access…")).toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("denies a selected direct URL whose caller chain is still unscoped", () => {
    path = "/planning/videos/unreviewed-child";
    selectedSchoolId = "branch-two";
    access = branchAccess;
    render(<StaffWorkspace><p>Legacy planning data</p></StaffWorkspace>);
    expect(screen.queryByText("Legacy planning data")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Branch switching is unavailable on this page");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("allows /assessments/report-cards in selected non-default branch mode", () => {
    path = "/assessments/report-cards";
    selectedSchoolId = "branch-two";
    access = {
      ...branchAccess,
      effectiveCapabilities: [...branchAccess.effectiveCapabilities, "academic.report_cards.preview"],
    };
    render(<StaffWorkspace><p>Branch report card</p></StaffWorkspace>);
    expect(screen.getByText("Branch report card")).toBeInTheDocument();
  });

  it("offers an eligible teacher workspace switcher when the default school is parent-only", () => {
    path = "/";
    selectedSchoolId = null;
    access = {
      ...defaultAccess,
      compatibility: {
        ...defaultAccess.compatibility,
        legacyRole: "parent",
        legacyIsSchoolAdmin: false,
      },
    };
    branches = [
      { schoolId: "default", name: "Default", slug: "default", status: "active", isHeadquarters: true, legacyRole: "parent" },
      { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active", isHeadquarters: false, legacyRole: "teacher", membershipRoleTitle: "Teacher" },
    ];
    render(<StaffWorkspace><p>Dashboard</p></StaffWorkspace>);
    expect(screen.queryByText("Dashboard")).not.toBeInTheDocument();
    const switchBtn = screen.getByRole("button", { name: /Branch Two/i });
    fireEvent.click(switchBtn);
    expect(mocks.select).toHaveBeenCalledWith("branch-two");
  });

  it("keeps navigation available while blocking assignment-dependent routes", () => {
    selectedSchoolId = "branch-two";
    access = { ...branchAccess, effectiveCapabilities: [] };
    const denied = render(<StaffWorkspace><p>Branch student data</p></StaffWorkspace>);
    expect(screen.queryByText("Branch student data")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("permissions");

    access = branchAccess;
    mocks.query.mockImplementation((reference: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
      return name.includes("hasTeacherAssignments") ? false : { schoolId: "branch-two", name: "Branch Two", status: "active", features: {} };
    });
    denied.rerender(<StaffWorkspace><p>Branch student data</p></StaffWorkspace>);
    expect(screen.getByRole("alert")).toHaveTextContent("No class or subject assignment yet");
    expect(screen.getByRole("navigation", { name: "Primary workspace navigation" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Exam Entry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Report Cards" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go to teacher dashboard" }));
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/");
    expect(screen.queryByText(/Sign out \/ use another account/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Active branch:/ })).toBeInTheDocument();
  });

  it("welcomes an unassigned teacher on the dashboard without ending the session", () => {
    path = "/";
    access = {
      ...defaultAccess,
      membership: null,
      compatibility: {
        ...defaultAccess.compatibility,
        mode: "legacy_default",
        permissionManaged: false,
      },
    };
    mocks.query.mockImplementation((reference: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
      return name.includes("hasTeacherAssignments")
        ? false
        : { schoolId: "default", name: "Default", status: "active", features: {} };
    });

    render(<StaffWorkspace><HomePage /></StaffWorkspace>);

    expect(screen.getByRole("heading", { name: "Teacher", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("No class or subject has been assigned yet.").closest('[role="status"]')).toHaveTextContent("No class or subject has been assigned yet");
    const tools = within(screen.getByRole("region", { name: "Teacher tools" }));
    expect(tools.getByRole("link", { name: "Open plans" })).toHaveAttribute("href", "/planning/lesson-plans");
    expect(tools.getByRole("link", { name: "Open library" })).toHaveAttribute("href", "/planning/library");
    expect(tools.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Exam Entry" })).not.toBeInTheDocument();
  });

  it("lists all six teacher home destinations when allowed and hides disabled modules", () => {
    path = "/";
    access = {
      ...defaultAccess,
      effectiveCapabilities: [...defaultAccess.effectiveCapabilities, "academic.report_cards.preview", "academic.planning.use"],
    };
    const view = render(<StaffWorkspace><HomePage /></StaffWorkspace>);
    const tools = () => within(screen.getByRole("region", { name: "Teacher tools" }));

    for (const [label, href] of [
      ["Open score entry", "/assessments/exams/entry"],
      ["Open workbench", "/assessments/report-card-workbench"],
      ["Open report cards", "/assessments/report-cards"],
      ["Open plans", "/planning/lesson-plans"],
      ["Open library", "/planning/library"],
      ["Open enrollment", "/enrollment/subjects"],
    ]) {
      expect(tools().getByRole("link", { name: label })).toHaveAttribute("href", href);
    }

    mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (args === "skip") return undefined;
      if (getFunctionName(reference).includes("hasTeacherAssignments")) return true;
      return { schoolId: "default", name: "Default", status: "active", features: { curriculum: false, knowledgeLibrary: false } };
    });
    view.rerender(<StaffWorkspace><HomePage /></StaffWorkspace>);
    expect(tools().queryByRole("link", { name: "Open plans" })).not.toBeInTheDocument();
    expect(tools().queryByRole("link", { name: "Open library" })).not.toBeInTheDocument();
    expect(tools().getAllByRole("link")).toHaveLength(4);
  });

  it("shows only branch-safe and permitted tools on a selected branch home", () => {
    path = "/";
    selectedSchoolId = "branch-two";
    access = { ...branchAccess, effectiveCapabilities: ["academic.report_cards.preview"] };
    render(<StaffWorkspace><HomePage /></StaffWorkspace>);

    const tools = within(screen.getByRole("region", { name: "Teacher tools" }));
    expect(tools.getByRole("link", { name: "Open report cards" })).toHaveAttribute("href", "/assessments/report-cards");
    expect(tools.getByRole("link", { name: "Open workbench" })).toHaveAttribute("href", "/assessments/report-card-workbench");
    expect(tools.getAllByRole("link")).toHaveLength(2);
  });

  it("does not require a teacher assignment from an authorized school administrator", () => {
    sessionRole = "admin";
    access = {
      ...defaultAccess,
      membership: null,
      compatibility: {
        ...defaultAccess.compatibility,
        mode: "legacy_default",
        permissionManaged: false,
        legacyRole: "admin",
        legacyIsSchoolAdmin: true,
      },
      teacherAssignments: {
        source: "domain_checks_required",
        legacyTeacherId: null,
      },
    };
    mocks.query.mockImplementation((reference: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
      return name.includes("hasTeacherAssignments")
        ? false
        : { schoolId: "default", name: "Default", status: "active", features: {} };
    });

    render(<StaffWorkspace><p>Administrator exam entry</p></StaffWorkspace>);

    expect(screen.getByText("Administrator exam entry")).toBeInTheDocument();
    expect(screen.queryByText(/No class has been assigned/)).not.toBeInTheDocument();
  });

  it("fails closed after branch revocation without mounting route callers", () => {
    selectedSchoolId = "branch-two";
    access = { state: "forbidden", message: "Membership revoked" };
    render(<StaffWorkspace><p>Branch assessment data</p></StaffWorkspace>);
    expect(screen.queryByText("Branch assessment data")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Membership revoked");
  });
});
