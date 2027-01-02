import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render as renderView, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
const render = (ui: ReactNode) => renderView(ui);
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import { ClassWorkspaceContext } from "../lib/ClassWorkspaceContext";
import { StaffWorkspace } from "../lib/StaffWorkspace";
import { SettingsNavigationTabs } from "../app/admin/settings/components/SettingsNavigationTabs";
import { BranchSwitcher, type BranchSummary } from "../../../packages/shared/src/components/BranchSwitcher";
import { WorkspaceNavbar } from "../../../packages/shared/src/components/WorkspaceNavbar";
import { deriveSchoolTheme } from "@school/shared/theme";
import { DraftHeaderStatus } from "@school/shared/drafts";
import { DepartureGuardProvider, useDepartureGuard, useDirtyForm } from "../../../packages/shared/src/drafts/DepartureGuard";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queries: vi.fn(), replace: vi.fn(), push: vi.fn(), signOut: vi.fn(), departure: vi.fn(), connected: true }));
let access: WorkspaceAccessSummary | undefined;
let path = "/admin/dashboard";
let loading = false;
let selectedSchoolId: string | null = null;
let availableBranches: BranchSummary[] | undefined;
const selectSchool = vi.fn();
const clearSelectedSchool = vi.fn();
vi.mock("convex/react", () => ({ useQuery: (...args: unknown[]) => mocks.query(...args), useQueries: (...args: unknown[]) => mocks.queries(...args), useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }), useConvexConnectionState: () => ({ isWebSocketConnected: mocks.connected }) }));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: mocks.replace, push: mocks.push }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/auth-client", () => ({ authClient: { changePassword: vi.fn() } }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDepartureGuard: () => ({ requestDeparture: mocks.departure }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "account", name: "Test Admin", role: "admin" } },
  workspaceAccess: access, availableBranches, selectedSchoolId, selectSchool, clearSelectedSchool,
  isLoading: loading, isAuthenticated: true, signOut: mocks.signOut,
}) }));
vi.mock("@school/shared", async () => ({
  ...await import("../../../packages/shared/src/workspace-navigation"),
  ...await import("../../../packages/shared/src/workspace-route-access"),
  ...await import("../../../packages/shared/src/workspace-route-registry"),
  ...await import("../../../packages/shared/src/workspace-access"),
  ...await import("../../../packages/shared/src/components/AuthoritativeForbiddenView"),
  ...await import("../../../packages/shared/src/components/BranchSwitcher"),
  ...await import("../../../packages/shared/src/components/WorkspaceNavbar"),
  ...await import("../../../packages/shared/src/components/MeloLoader"),
}));

const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", branch: { schoolId: "default", name: "Default School", slug: "default", status: "active" },
  membership: null, displayTitle: null, effectiveCapabilities: ["settings.general.view"],
  compatibility: { mode: "legacy_default", permissionManaged: false, legacyUserId: "legacy-user", legacyRole: "admin", legacyIsSchoolAdmin: false, adminParity: "review_required", legacyDefaultSchoolId: "default" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

beforeEach(() => {
  // jsdom does not implement layout scrolling.
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.clearAllMocks();
  localStorage.clear();
  mocks.connected = true;
  access = ready;
  path = "/admin/dashboard";
  loading = false;
  selectedSchoolId = null;
  availableBranches = undefined;
  selectSchool.mockReset();
  clearSelectedSchool.mockReset();
  mocks.departure.mockResolvedValue(true);
  mocks.queries.mockReturnValue({});
  mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
    schoolId: "default", name: "Default School", status: "active", features: { billing: false },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("settings navigation", () => {
  const settingsAccess: typeof ready = {
    ...ready,
    membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false },
    compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true, adminParity: "review_required" },
  };

  const settingsPages = [
    ["School Settings", "/admin/settings"],
    ["School Website", "/admin/settings/site"],
    ["Institutional Email", "/admin/settings/email-domains"],
    ["Group Defaults", "/admin/settings/group-defaults"],
    ["Admission Numbering", "/admin/settings/admission-numbering"],
  ] as const;

  it.each(settingsPages)("shows %s under Operations and marks only its link current", (label, route) => {
    path = route;
    access = { ...settingsAccess, effectiveCapabilities: ["settings.branding.manage", "settings.domains.manage", "enrollment.intakes.manage"] };
    mocks.query.mockImplementation((_query, args) => args === "skip" ? undefined : {
      ...ready.branch, features: { admissions: true },
    });
    render(<StaffWorkspace><p>Settings content</p></StaffWorkspace>);

    const header = within(screen.getByRole("banner"));
    expect(header.getByText("Operations")).toBeVisible();
    expect(header.queryByText("Admissions")).not.toBeInTheDocument();
    const nav = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    const operations = nav.getByRole("button", { name: "Operations" });
    expect(operations).toHaveAttribute("aria-current", "true");
    expect(nav.getByRole("button", { name: "Admissions" })).not.toHaveAttribute("aria-current");

    fireEvent.click(operations);
    const dialog = within(screen.getByRole("dialog", { name: "Operations" }));
    const group = within(dialog.getByRole("region", { name: "School settings" }));
    expect(group.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(settingsPages.map(([, href]) => href));
    for (const [pageLabel, href] of settingsPages) {
      expect(group.getByRole("link", { name: pageLabel })).toHaveAttribute("href", href);
    }
    expect(dialog.getAllByRole("link", { current: "page" })).toEqual([group.getByRole("link", { name: label })]);
  });

  it("only lists Institutional Email in Operations for staff with email management alone", () => {
    path = "/admin/settings/email-domains";
    access = { ...settingsAccess, effectiveCapabilities: ["settings.domains.manage"] };
    render(<StaffWorkspace><p>Email settings content</p></StaffWorkspace>);

    const nav = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    fireEvent.click(nav.getByRole("button", { name: "Operations" }));
    const dialog = within(screen.getByRole("dialog", { name: "Operations" }));
    const group = within(dialog.getByRole("region", { name: "School settings" }));
    expect(group.getAllByRole("link")).toEqual([group.getByRole("link", { name: "Institutional Email" })]);
  });

  it("shows only the current route to staff with email management alone", () => {
    path = "/admin/settings/email-domains";
    access = { ...settingsAccess, effectiveCapabilities: ["settings.domains.manage"] };
    render(<SettingsNavigationTabs />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Institutional email", current: "page" }))
      .toHaveAttribute("href", path);
  });

  it("keeps authorized settings available after branch selection", () => {
    path = "/admin/settings";
    access = { ...settingsAccess, effectiveCapabilities: ["settings.branding.manage", "settings.domains.manage", "enrollment.intakes.manage"] };
    const view = render(<SettingsNavigationTabs />);
    expect(screen.getByRole("link", { name: "School website" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Group defaults" })).toBeVisible();
    selectedSchoolId = "other-school";
    view.rerender(<SettingsNavigationTabs />);
    expect(screen.getByRole("link", { name: "School website" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Group defaults" })).toBeVisible();
    expect(screen.getByRole("link", { name: "School profile and branding", current: "page" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Admission numbering" })).toBeVisible();
  });
});

describe("default-school shell", () => {
  it.each(["forbidden", "reconciliation_required"] as const)("shows the server's %s message and recovery actions", (state) => {
    access = { state, message: "Your school administrator needs to review this account." };
    selectedSchoolId = "revoked";
    mocks.signOut.mockReturnValueOnce(new Promise<void>(() => {}));
    const view = render(<StaffWorkspace><p>Private records</p></StaffWorkspace>);

    expect(screen.getByRole("alert")).toHaveTextContent(access.message);
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out / use another account" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Return to default branch" }));
    expect(clearSelectedSchool).toHaveBeenCalledTimes(1);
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

  it("mounts the dashboard with its overview capability and no implied module access", () => {
    access = { ...ready, compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    render(<StaffWorkspace><p>Dashboard overview</p></StaffWorkspace>);
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "default" });
    expect(screen.getByText("Dashboard overview")).toBeInTheDocument();
    const primary = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    expect(primary.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "Students" })).not.toBeInTheDocument();
  });

  it("toggles the First Bell theme, remembers it on reload and locates reconnecting in the header", () => {
    const view = render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    const draftSlot = view.container.querySelector("[data-workspace-status-slot]");
    expect(draftSlot).toBeEmptyDOMElement();
    const primary = "#173731";
    const accent = "#1d4ed8";
    mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
      schoolId: "default", name: "Default School", status: "active", theme: { primaryColor: primary, accentColor: accent },
    });
    view.rerender(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    const shell = screen.getByRole("main").closest<HTMLElement>(".melo-first-bell");
    expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primary, accent, "light")["--school-primary-surface"]);
    fireEvent.click(screen.getByRole("button", { name: "Color theme" }));
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(shell).toHaveClass("dark");
    expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primary, accent, "dark")["--school-primary-surface"]);
    view.unmount();
    mocks.connected = false;
    render(<StaffWorkspace><DraftHeaderStatus><button type="button">Save draft</button></DraftHeaderStatus></StaffWorkspace>);
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("status")).toHaveTextContent("Server reconnecting");
    expect(screen.getByRole("button", { name: "Save draft" }).closest("[data-workspace-status-slot]")).not.toBeNull();
    const theme = header.getByRole("button", { name: "Color theme" });
    expect(theme).toHaveAccessibleDescription("Dark");
    fireEvent.click(theme);
    fireEvent.click(header.getByRole("button", { name: "Light" }));
    expect(screen.getByRole("main").closest(".melo-first-bell")).not.toHaveClass("dark");
  });

  it("keeps the toggle, account menu and unsaved content mounted when the sidebar changes", () => {
    const child = <input aria-label="Class note" defaultValue="Original" />;
    const view = render(<StaffWorkspace>{child}</StaffWorkspace>);
    const primary = screen.getByRole("navigation", { name: "Primary workspace navigation" });
    const mobile = screen.getByRole("navigation", { name: "Mobile workspace navigation" });
    const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
    const note = screen.getByRole("textbox", { name: "Class note" });
    const account = screen.getByRole("button", { name: "Account menu" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(collapse).toHaveAttribute("aria-controls", primary.id);

    fireEvent.change(note, { target: { value: "Draft" } });
    act(() => collapse.focus());
    fireEvent.click(collapse);

    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand).toBe(collapse);
    expect(expand).toHaveFocus();
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("navigation", { name: "Primary workspace navigation" })).toBe(primary);
    expect(screen.getByRole("navigation", { name: "Mobile workspace navigation" })).toBe(mobile);
    expect(within(mobile).getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Class note" })).toBe(note);
    expect(note).toHaveValue("Draft");
    expect(within(screen.getByRole("banner")).getByText("Default School", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account menu" })).toBe(account);
    fireEvent.click(account);
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(screen.getByPlaceholderText("Enter current password")).toHaveAttribute("autocomplete", "current-password");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByPlaceholderText("Enter current password")).not.toBeInTheDocument();
    expect(note).toHaveValue("Draft");
    expect(mocks.departure).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(selectSchool).not.toHaveBeenCalled();

    view.unmount();
    render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    const restored = screen.getByRole("button", { name: "Expand sidebar" });
    fireEvent.click(restored);
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBe(restored);
    expect(restored).toHaveAttribute("aria-expanded", "true");
  });

  it("opens the permitted Finance dialog from the compact rail and retains the current destination", async () => {
    path = "/billing/collections";
    access = { ...ready, effectiveCapabilities: ["finance.reports.view", "finance.settlements.view"], compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.query.mockReturnValue({ schoolId: "default", name: "Default School", status: "active", features: { billing: true, collectionsV2: true } });
    const wide = vi.fn(() => ({ matches: false }));
    vi.stubGlobal("matchMedia", wide);
    const view = render(<StaffWorkspace><p>Collections content</p></StaffWorkspace>);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    const primary = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    expect(primary.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(primary.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/admin/dashboard");
    expect(primary.queryByRole("button", { name: "Academics" })).not.toBeInTheDocument();
    expect(primary.queryByRole("link", { name: "Academics" })).not.toBeInTheDocument();

    const finance = primary.getByRole("button", { name: "Finance" });
    expect(finance).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.mouseEnter(finance);
    expect(primary.getAllByText("Finance")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(primary.getAllByText("Finance")).toHaveLength(1);
    fireEvent.mouseLeave(finance);
    act(() => finance.focus());
    expect(primary.getAllByText("Finance")).toHaveLength(2);
    fireEvent.keyDown(finance, { key: "Escape" });
    expect(primary.getAllByText("Finance")).toHaveLength(1);
    expect(finance).toHaveFocus();

    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    act(() => expand.focus());
    fireEvent.click(finance);
    expect(wide).toHaveBeenCalledWith("(min-width: 1200px)");
    expect(expand).toHaveFocus(); // jsdom's modal stub does not move focus into the dialog.
    fireEvent(screen.getByRole("dialog", { name: "Finance" }), new Event("cancel", { cancelable: true }));

    wide.mockReturnValue({ matches: true });
    fireEvent.click(finance);
    const dialog = screen.getByRole("dialog", { name: "Finance" });
    expect(finance).toHaveFocus();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.departure).not.toHaveBeenCalled();
    fireEvent.click(finance);
    const collections = within(screen.getByRole("dialog", { name: "Finance" })).getByRole("link", { name: "Collections" });
    expect(collections).toHaveAttribute("href", "/billing/collections");
    fireEvent.click(collections);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/billing/collections"));
    expect(mocks.departure).toHaveBeenCalledWith({ kind: "link", href: new URL("/billing/collections", window.location.href).href });

    path = "/billing/collections";
    view.rerender(<StaffWorkspace><p>Collections content</p></StaffWorkspace>);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    expect(within(screen.getByRole("banner")).getByText("/ Collections")).toBeInTheDocument();
    const currentFinance = within(screen.getByRole("navigation", { name: "Primary workspace navigation" })).getByRole("button", { name: "Finance" });
    expect(currentFinance).toHaveAttribute("aria-current", "true");
    fireEvent.click(currentFinance);
    expect(within(screen.getByRole("dialog", { name: "Finance" })).getByRole("link", { name: "Collections" })).toHaveAttribute("aria-current", "page");

    path = "/billing/settlements";
    view.rerender(<StaffWorkspace><p>Settlements content</p></StaffWorkspace>);
    expect(within(screen.getByRole("banner")).getByText("/ Settlements")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Primary workspace navigation" })).getByRole("button", { name: "Finance" }));
    const directory = within(screen.getByRole("dialog", { name: "Finance" }));
    expect(directory.getByRole("link", { name: "Settlements" })).toHaveAttribute("aria-current", "page");
    expect(directory.queryByRole("link", { name: "Bank accounts" })).not.toBeInTheDocument();
  });

  it("opens notifications without requesting alerts for an account that lacks access", () => {
    render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(within(screen.getByRole("dialog", { name: "Notifications" })).getByText("Notifications aren’t available for this account.")).toBeVisible();
    expect(mocks.queries).not.toHaveBeenCalled();
  });

  it("loads leadership alerts only when opened and keeps them scoped to the active school", () => {
    access = { ...ready, effectiveCapabilities: ["settings.general.view", "audit.branch.view"] };
    mocks.queries.mockReturnValue({ alerts: [{ _id: "alert", title: "Permissions updated", message: "Review audit history." }] });
    render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    expect(mocks.queries).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    const notifications = within(screen.getByRole("dialog", { name: "Notifications" }));
    expect(notifications.getByText("Permissions updated")).toBeVisible();
    expect(notifications.getByRole("link", { name: "Open audit history" })).toHaveAttribute("href", "/admin/audit");
    expect(mocks.queries).toHaveBeenCalledWith({ alerts: { query: expect.anything(), args: { schoolId: "default" } } });
  });

  it("keeps the bursar’s phone navigation and keyboard search limited to permitted pages", async () => {
    access = { ...ready, effectiveCapabilities: ["finance.reports.view"], compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.query.mockReturnValue({ schoolId: "default", name: "Default School", status: "active", features: { billing: true, collectionsV2: true } });
    render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);

    const mobile = within(screen.getByRole("navigation", { name: "Mobile workspace navigation" }));
    expect(mobile.getAllByRole("link").map(link => link.textContent)).toEqual(["Home", "Finance"]);
    const finance = mobile.getByRole("link", { name: "Finance" });
    expect(finance).toHaveAttribute("href", "/billing/collections");
    fireEvent.click(finance);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/billing/collections"));
    fireEvent.click(mobile.getByRole("button", { name: "More" }));
    const more = within(screen.getByRole("dialog", { name: "More" }));
    const findPage = more.getByRole("searchbox", { name: "Find a page" });
    await waitFor(() => expect(findPage).toHaveFocus());
    expect(more.getByRole("heading", { name: "Billing" })).toBeVisible();
    expect(more.getByRole("link", { name: "Billing & Invoices" })).toHaveAttribute("href", "/billing");
    fireEvent.change(findPage, { target: { value: "clearance policy" } });

    expect(more.queryByRole("link", { name: "Billing & Invoices" })).not.toBeInTheDocument();
    expect(mobile.getAllByRole("link").length + mobile.getAllByRole("button").length).toBeLessThanOrEqual(5);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = within(screen.getByRole("dialog", { name: "Search pages and records" }));
    const input = search.getByRole("searchbox", { name: "Find a page or record" });
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.change(input, { target: { value: "students" } });
    expect(search.queryByRole("link", { name: "Students" })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "invoices" } });
    fireEvent.click(search.getByRole("link", { name: "Billing & Invoices" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/billing"));
    expect(mocks.departure).toHaveBeenCalledWith({ kind: "link", href: new URL("/billing", window.location.href).href });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["feature", "explicit access"])("opens Billing when Collections is unavailable by %s", (reason) => {
    if (reason === "feature") access = { ...ready, effectiveCapabilities: ["finance.reports.view"], compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.query.mockReturnValue({ schoolId: "default", name: "Default School", status: "active", features: { billing: true, collectionsV2: reason !== "feature" } });
    const view = render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    const mobile = () => within(screen.getByRole("navigation", { name: "Mobile workspace navigation" }));
    expect(mobile().getByRole("link", { name: "Finance" })).toHaveAttribute("href", "/billing");
    path = "/billing";
    view.rerender(<StaffWorkspace><p>Billing content</p></StaffWorkspace>);
    fireEvent.click(mobile().getByRole("button", { name: "Finance" }));
    const directory = within(screen.getByRole("dialog", { name: "Finance" }));
    expect(directory.getByRole("link", { name: "Billing & Invoices" })).toHaveAttribute("aria-current", "page");
    expect(directory.queryByRole("link", { name: "Collections" })).not.toBeInTheDocument();
  });
  it("carries the class between authorized domains and restores the previous URL on Back", async () => {
    access = { ...ready, effectiveCapabilities: ["academic.classes.manage", "academic.report_cards.preview", "enrollment.intakes.manage", "finance.reports.view"], compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.query.mockReturnValue({ schoolId: "default", name: "Default School", status: "active", features: { billing: true, collectionsV2: true } });
    const selection = { schoolId: "default", classId: "p4a", sessionId: "2026", termId: "first" };
    const query = new URLSearchParams(selection).toString();
    const reportUrl = `/assessments/report-cards?${query}`;
    const renderFrame = () => <StaffWorkspace><ClassWorkspaceContext selection={selection} className="Primary 4 A" termName="First Term" sessionName="2026/27" /></StaffWorkspace>;
    window.history.replaceState(null, "", reportUrl);
    path = window.location.pathname;
    const view = render(renderFrame());
    const context = () => within(screen.getByRole("navigation", { name: "Class context views" }));
    expect(context().getByText("Report Cards")).toHaveAttribute("aria-current", "page");
    expect(context().queryByRole("link", { name: "Classes" })).not.toBeInTheDocument();
    const collections = context().getAllByRole("link", { name: "Collections" });
    const collectionUrl = `/billing/collections?${query}`;
    for (const link of collections) expect(link).toHaveAttribute("href", collectionUrl);
    fireEvent.click(collections[0]);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(collectionUrl));
    window.history.pushState(null, "", collectionUrl);
    path = window.location.pathname;
    view.rerender(renderFrame());
    const rail = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    expect(rail.getByRole("button", { name: "Finance" })).toHaveAttribute("aria-current", "true");
    for (const link of context().getAllByRole("link", { name: "Students" })) {
      expect(link).toHaveAttribute("href", `/academic/students?${query}`);
    }
    for (const link of context().getAllByRole("link", { name: "Report Cards" })) {
      expect(link).toHaveAttribute("href", reportUrl);
    }

    act(() => window.history.back());
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(reportUrl));
    path = window.location.pathname;
    access = { ...access, effectiveCapabilities: ["academic.report_cards.preview", "enrollment.intakes.manage"] };
    view.rerender(renderFrame());
    expect(context().getByText("Report Cards")).toHaveAttribute("aria-current", "page");
    expect(context().queryByRole("link", { name: "Collections" })).not.toBeInTheDocument();
    window.history.replaceState(null, "", "/");
  });
  it("scopes record search to the school and omits inaccessible profile links", async () => {
    access = { ...ready, effectiveCapabilities: ["settings.general.view", "enrollment.intakes.manage"], compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.queries.mockImplementation(request => request.records ? { records: {
      students: [
        { id: "ada", label: "Ada Learner", subtitle: "JSS 1", branchId: "default", classId: "jss1", sessionId: "2026" },
        { id: "other", label: "Other School Learner", branchId: "another", classId: "jss1" },
      ],
      staff: [{ id: "teacher", label: "Staff record", href: "/academic/teachers?userId=teacher", branchId: "default" }], classes: [],
    } } : {});
    render(<StaffWorkspace><input aria-label="Another field" /></StaffWorkspace>);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "/" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "/" });
    const search = within(screen.getByRole("dialog", { name: "Search pages and records" }));
    fireEvent.change(search.getByRole("searchbox"), { target: { value: "Ada" } });
    expect(await search.findByRole("link", { name: /Ada Learner/ })).toHaveAttribute("href", "/admin/records/student?studentId=ada&classId=jss1&sessionId=2026");
    expect(mocks.queries).toHaveBeenCalledWith({ records: { query: expect.anything(), args: { schoolId: "default", search: "Ada" } } });
    expect(search.queryByText("Staff record")).not.toBeInTheDocument();
    expect(search.queryByText("Other School Learner")).not.toBeInTheDocument();
  });
  it("opens class search results in Students with the supplied school and period", async () => {
    access = { ...ready, effectiveCapabilities: ["settings.general.view", "enrollment.intakes.manage", "academic.classes.manage"],
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    const roster = "/academic/students?schoolId=default&classId=jss1&sessionId=2026&termId=first";
    mocks.queries.mockImplementation(request => request.records ? { records: { students: [], staff: [], classes: [
      { id: "jss1", label: "JSS 1 Orchid", branchId: "default", href: roster },
    ] } } : {});
    render(<StaffWorkspace><p>Dashboard</p></StaffWorkspace>);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = within(screen.getByRole("dialog", { name: "Search pages and records" }));
    fireEvent.change(search.getByRole("searchbox"), { target: { value: "Orchid" } });
    expect(await search.findByRole("link", { name: /JSS 1 Orchid/ })).toHaveAttribute("href", roster);
  });

  it.each([
    ["/admin/records/student", "enrollment.intakes.manage"],
    ["/admin/records/staff", "staff.list.view"],
    ["/admin/records/class", "academic.classes.manage"],
    ["/academic/students/onboarding", "enrollment.intakes.manage"],
    ["/students/import", "system.migration.execute"],
    ["/billing/bank-accounts", "finance.bank_details.manage"],
    ["/admin/permissions", "staff.permissions.manage"],
    ["/admin/assets/trash", "assets.trash.manage"],
  ])("denies managed legacy direct URL %s before any child subscription", (url, capability) => {
    path = url;
    access = { ...ready, compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true }, effectiveCapabilities: [] };
    const child = vi.fn(() => <p>Private operation</p>);
    const Child = child;
    render(<StaffWorkspace><Child /></StaffWorkspace>);
    expect(child).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("permissions");
    expect(mocks.query.mock.calls.at(-1)?.[1]).toBe("skip");
    expect(access.effectiveCapabilities).not.toContain(capability);
  });
  it.each([
    ["audit.group.view", "School group"],
    ["audit.branch.view", "Audit"],
    ["staff.permissions.manage", "Permissions"],
  ])("renders the governance destination for managed capability %s", (capability, label) => {
    access = {
      ...ready,
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true },
      effectiveCapabilities: ["settings.general.view", capability],
    };
    render(<StaffWorkspace><p>Dashboard overview</p></StaffWorkspace>);
    fireEvent.click(screen.getByRole("button", { name: "Search pages and records" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: label })).toBeInTheDocument();
  });
  it("does not mount domain content or request branding during loading or denied access", () => {
    loading = true;
    access = undefined;
    localStorage.setItem("melo:admin-theme", "dark");
    const view = render(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.getByRole("status")).toHaveClass("melo-loader-fullscreen");
    expect(document.documentElement).toHaveClass("dark");
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(mocks.query.mock.calls.at(-1)?.[1]).toBe("skip");
    loading = false;
    access = { state: "forbidden", message: "Membership revoked" };
    view.rerender(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.getByRole("alert")).toHaveTextContent("Membership revoked");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
  it("retains legacy admin navigation but blocks disabled deep links before child mount", () => {
    path = "/billing";
    render(<StaffWorkspace><p>Private invoices</p></StaffWorkspace>);
    expect(screen.getByRole("alert")).toHaveTextContent("Module disabled");
    expect(screen.queryByText("Private invoices")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Billing & Invoices" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search pages and records" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Import Students" })).toHaveAttribute("href", "/students/import");
    expect(screen.queryByText(/Branch switching is unavailable/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Active branch:/ })).not.toBeInTheDocument();
  });
  it("switches only on a scoped route after guard approval and scopes branding to the target", async () => {
    path = "/admin/permissions";
    selectedSchoolId = "branch-two";
    availableBranches = [
      { schoolId: "default", name: "Default School", slug: "default", status: "active", isHeadquarters: true },
      { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active", isHeadquarters: false },
    ];
    access = {
      ...ready,
      branch: { ...ready.branch, schoolId: "branch-two", name: "Branch Two", slug: "branch-two" },
      membership: { membershipId: "membership-two", personId: "person", displayTitle: "Admin", isProprietor: false },
      effectiveCapabilities: ["staff.permissions.manage"],
      compatibility: { ...ready.compatibility, mode: "canonical" },
    };
    mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
      schoolId: "branch-two", name: "Branch Two", status: "active", features: {},
    });
    render(<StaffWorkspace><p>Scoped permissions</p></StaffWorkspace>);
    expect(screen.getByText("Scoped permissions")).toBeInTheDocument();
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "branch-two" });
    expect(screen.queryByRole("link", { name: "Students" })).not.toBeInTheDocument();
    const branch = screen.getByRole("button", { name: "Active branch: Branch Two" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("button", { name: "Active branch: Branch Two" })).toBe(branch);
    expect(mocks.departure).not.toHaveBeenCalled();
    fireEvent.click(branch);
    fireEvent.click(screen.getByRole("option", { name: /Default School/ }));
    await waitFor(() => expect(selectSchool).toHaveBeenCalledWith("default"));
  });

  it("keeps daily workspaces in navigation after a proprietor switches branches", async () => {
    availableBranches = [
      { ...ready.branch, status: "active", isHeadquarters: true },
      { ...ready.branch, status: "active", schoolId: "branch-two", name: "Annex", slug: "annex", isHeadquarters: false },
    ];
    const effectiveCapabilities = ["settings.general.view", "settings.general.edit", "finance.reports.view",
      "finance.bank_details.manage", "finance.settlements.view", "enrollment.intakes.manage", "staff.list.view"];
    access = { ...ready, effectiveCapabilities, membership: { membershipId: "hq-member", personId: "owner",
      displayTitle: "Proprietor", isProprietor: true }, compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true } };
    mocks.query.mockImplementation((_query, args) => args === "skip" ? undefined : {
      schoolId: args.schoolId, name: args.schoolId === "branch-two" ? "Annex" : "Default School", status: "active",
      features: { billing: true, collectionsV2: true },
    });
    const view = render(<StaffWorkspace><p>Home content</p></StaffWorkspace>);
    fireEvent.click(screen.getByRole("button", { name: /Active branch:/ }));
    fireEvent.click(screen.getByRole("option", { name: "Annex" }));
    await waitFor(() => expect(selectSchool).toHaveBeenCalledWith("branch-two"));
    selectedSchoolId = "branch-two";
    access = { ...access, branch: { ...ready.branch, schoolId: "branch-two", name: "Annex", slug: "annex" } };
    view.rerender(<StaffWorkspace><p>Home content</p></StaffWorkspace>);

    const nav = within(screen.getByRole("navigation", { name: "Primary workspace navigation" }));
    expect(nav.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/admin/dashboard");
    expect(nav.getByRole("link", { name: "Finance" })).toHaveAttribute("href", "/billing/collections");
    path = "/billing/collections";
    view.rerender(<StaffWorkspace><p>Collections content</p></StaffWorkspace>);
    for (const [area, destinations] of [
      ["Finance", ["Collections", "Billing & Invoices", "Fee clearance policy", "Bank accounts", "Settlements"]],
      ["People", ["Students", "Teachers"]],
    ] as const) {
      fireEvent.click(nav.getByRole("button", { name: area }));
      const dialog = screen.getByRole("dialog", { name: area });
      for (const destination of destinations) expect(within(dialog).getByRole("link", { name: destination })).toBeVisible();
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
    }
    fireEvent.click(nav.getByRole("button", { name: "Operations" }));
    const dialog = within(screen.getByRole("dialog", { name: "Operations" }));
    const group = within(dialog.getByRole("region", { name: "School settings" }));
    expect(group.getAllByRole("link")).toEqual([
      group.getByRole("link", { name: "School Settings" }),
      group.getByRole("link", { name: "School Website" }),
      group.getByRole("link", { name: "Institutional Email" }),
      group.getByRole("link", { name: "Group Defaults" }),
      group.getByRole("link", { name: "Admission Numbering" }),
    ]);
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "branch-two" });
    expect(screen.getByText("Collections content")).toBeVisible();
  });

  it("blocks a persisted selected branch on an unscoped route and offers an explicit reset", () => {
    path = "/admin/settings/unreviewed";
    selectedSchoolId = "branch-two";
    access = {
      ...ready,
      branch: { ...ready.branch, schoolId: "branch-two", name: "Branch Two" },
      membership: { membershipId: "membership-two", personId: "person", displayTitle: "Admin", isProprietor: false },
      compatibility: { ...ready.compatibility, mode: "canonical" },
    };
    render(<StaffWorkspace><p>Default dashboard records</p></StaffWorkspace>);
    expect(screen.queryByText("Default dashboard records")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Return to default branch" }));
    expect(clearSelectedSchool).toHaveBeenCalledTimes(1);
  });

  it("drops the old application path and filters only after a confirmed switch", async () => {
    path = "/admin/admissions/old-application";
    const original = window.location.href;
    window.history.replaceState(null, "", `${path}?returnTo=old-queue#private`);
    availableBranches = [
      { ...ready.branch, status: "active", isHeadquarters: true },
      { status: "active", schoolId: "annex", name: "Annex", slug: "annex", isHeadquarters: false },
    ];
    mocks.query.mockReturnValue({ ...ready.branch, features: { admissions: true } });
    mocks.departure.mockResolvedValueOnce(false);
    try {
      render(<StaffWorkspace><p>Application</p></StaffWorkspace>);
      const choose = async () => {
        fireEvent.click(screen.getByRole("button", { name: /Active branch:/ }));
        await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Annex" })); });
      };
      await choose();
      expect(selectSchool).not.toHaveBeenCalled();
      expect(window.location.search).toBe("?returnTo=old-queue");
      expect(mocks.replace).not.toHaveBeenCalled();
      await choose();
      expect(selectSchool).toHaveBeenCalledWith("annex");
      expect(window.location.search).toBe("");
      expect(mocks.replace).toHaveBeenCalledWith("/admin/admissions");
    } finally {
      window.history.replaceState(null, "", original);
    }
  });

  it("clears the old report tuple before selecting another branch", async () => {
    path = "/assessments/report-cards";
    const original = window.location.href;
    window.history.replaceState(null, "", `${path}?schoolId=default&classId=old-class&sessionId=old-session&termId=old-term&studentId=old-student&view=print&student=old&reference=old&trxref=old&melo_ref=old&releaseKind=full_term#private`);
    access = { ...ready, effectiveCapabilities: ["academic.report_cards.preview"] };
    availableBranches = [
      { ...ready.branch, status: "active", isHeadquarters: true },
      { ...ready.branch, status: "active", schoolId: "branch-two", name: "Annex", slug: "annex", isHeadquarters: false },
    ];
    try {
      selectSchool.mockImplementation(() => expect(window.location.search).toBe("?releaseKind=full_term"));
      render(<StaffWorkspace><p>Report cards</p></StaffWorkspace>);
      fireEvent.click(screen.getByRole("button", { name: /Active branch:/ }));
      fireEvent.click(screen.getByRole("option", { name: "Annex" }));
      await waitFor(() => expect(selectSchool).toHaveBeenCalledWith("branch-two"));
      expect(window.location.search).toBe("?releaseKind=full_term");
      expect(window.location.hash).toBe("");
    } finally {
      window.history.replaceState(null, "", original);
    }
  });

  it.each([
    ["/academic/sessions", "academic.classes.manage"], ["/academic/classes", "academic.classes.manage"],
    ["/academic/subjects", "academic.subjects.manage"], ["/academic/events", "academic.classes.manage"],
    ["/assessments/results/entry", "academic.assessments.enter"], ["/assessments/report-cards", "academic.report_cards.preview"],
    ["/assessments/report-cards/release", "academic.report_cards.preview"],
    ["/admin", "staff.list.view"], ["/admin/group", "audit.group.view"],
    ["/admin/records/student", "enrollment.intakes.manage"], ["/admin/records/class", "academic.classes.manage"],
  ])("mounts the exact route %s with selected-branch authority", (route, capability) => {
    path = route;
    selectedSchoolId = "branch-two";
    access = {
      ...ready,
      branch: { ...ready.branch, schoolId: "branch-two" },
      membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false },
      effectiveCapabilities: [capability],
      compatibility: { ...ready.compatibility, mode: "canonical", permissionManaged: true },
    };
    mocks.query.mockImplementation((_query, args) => args === "skip" ? undefined : {
      schoolId: "branch-two", name: "Annex", status: "active", features: {},
    });
    render(<StaffWorkspace><p>Selected branch record</p></StaffWorkspace>);
    expect(screen.getByText("Selected branch record")).toBeVisible();
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "branch-two" });
  });

  it.each([
    "/assessments/report-cards/unreviewed", "/admin/assets/unreviewed",
    "/assessments/report-card-extras/unknown", "/admin/unreviewed",
  ])("does not mount an unaudited page after a branch switch: %s", route => {
    path = route;
    selectedSchoolId = "branch-two";
    access = {
      ...ready,
      branch: { ...ready.branch, schoolId: "branch-two" },
      membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: true },
      effectiveCapabilities: ["academic.report_cards.preview", "academic.assessments.adjust", "academic.report_cards.publish_final", "staff.list.view"],
    };
    render(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(mocks.query.mock.calls.at(-1)?.[1]).toBe("skip");
  });

  it("unmounts records after revocation and never renders a target header over default data", () => {
    const view = render(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.getByText("Private records")).toBeInTheDocument();
    access = { ...ready, branch: { ...ready.branch, schoolId: "target", name: "Target School" } };
    view.rerender(<StaffWorkspace><p>Private records</p></StaffWorkspace>);
    expect(screen.queryByText("Private records")).not.toBeInTheDocument();
    expect(screen.queryByText("Target School")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Workspace access needs review");
    expect(mocks.query.mock.calls.at(-1)?.[1]).toBe("skip");
  });
});

describe("branch and departure seams", () => {
  const branch: BranchSummary = { schoolId: "default", name: "Default School", slug: "default", status: "active", isHeadquarters: false };
  it("shows no selector for zero/single branches or a blocked route", () => {
    const select = vi.fn();
    const other = { ...branch, schoolId: "other" };
    const view = render(<BranchSwitcher currentBranch={branch} availableBranches={[]} onSelectBranch={select} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    view.rerender(<BranchSwitcher currentBranch={branch} availableBranches={[branch]} onSelectBranch={select} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    view.rerender(<BranchSwitcher currentBranch={branch} availableBranches={[branch, other]} onSelectBranch={select} disabled />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    view.rerender(<BranchSwitcher currentBranch={branch} availableBranches={[branch, other]} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(select).not.toHaveBeenCalled();
  });
  it("supports arrow navigation, Escape and outside dismissal with no suspended option", async () => {
    const other = { ...branch, schoolId: "other", name: "Other School" };
    const select = vi.fn().mockRejectedValueOnce(new Error("offline"));
    render(<BranchSwitcher currentBranch={branch} availableBranches={[branch, other, { ...branch, schoolId: "suspended", name: "Suspended School", status: "suspended" }]} onSelectBranch={select} />);
    const trigger = screen.getByRole("button", { name: "Active branch: Default School" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const current = screen.getByRole("option", { name: /Default School/ });
    expect(current).toHaveAttribute("aria-selected", "true");
    expect(current).toHaveFocus();
    expect(screen.queryByRole("option", { name: "Suspended School" })).not.toBeInTheDocument();
    fireEvent.keyDown(current, { key: "End" });
    const target = screen.getByRole("option", { name: "Other School" });
    expect(target).toHaveFocus();
    fireEvent.keyDown(target, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Other School" }));
    expect(select).toHaveBeenCalledWith(other);
    expect(screen.getByRole("status")).toHaveTextContent("Switching branch");
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t switch branch");
  });
  it("shows branch labels and falls back to slugs only for duplicate active branches", () => {
    const hq = { ...branch, branchLabel: "Main campus", isHeadquarters: true };
    const duplicate = { ...branch, schoolId: "other", slug: "other-campus" };
    const unique = { ...branch, schoolId: "unique", name: "Unique School", slug: "unique" };
    const suspended = { ...unique, schoolId: "suspended", slug: "suspended", status: "suspended" as const };
    render(<BranchSwitcher currentBranch={hq} availableBranches={[hq, duplicate, unique, suspended]} onSelectBranch={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Active branch:/ }));
    expect(screen.getByRole("option", { name: /Default School — Main campus \(HQ\) Headquarters Current/ })).toBeVisible();
    expect(screen.getByRole("option", { name: "Default School (other-campus)" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Unique School" })).toBeVisible();
  });
  it("awaits sign-out approval and attaches/removes browser guard callbacks", async () => {
    const requestDeparture = vi.fn().mockResolvedValue(false);
    const signOut = vi.fn();
    const beforeUnload = vi.fn();
    const popState = vi.fn();
    const view = render(<WorkspaceNavbar workspace="admin" currentPath="/admin/dashboard" requestDeparture={requestDeparture} onSignOut={signOut} onBeforeUnload={beforeUnload} onPopState={popState} renderLink={props => <a key={props.href} href={props.href}>{props.children}</a>}><p>Open form</p></WorkspaceNavbar>);
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(beforeUnload).toHaveBeenCalledTimes(1);
    expect(popState).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(requestDeparture).toHaveBeenCalledWith({ kind: "sign_out" }));
    expect(signOut).not.toHaveBeenCalled();
    requestDeparture.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    view.unmount();
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(beforeUnload).toHaveBeenCalledTimes(1);
    expect(popState).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])("closes mobile navigation on the current page (departure guard: %s)", (guarded) => {
    const requestDeparture = vi.fn().mockResolvedValue(false);
    const navigate = vi.fn();
    render(
      <WorkspaceNavbar
        workspace="admin"
        currentPath="/admin/dashboard"
        requestDeparture={guarded ? requestDeparture : undefined}
        onNavigate={navigate}
        renderLink={({ href, children }) => <a key={href} href={href}>{children}</a>}
      >
        <p>Open form</p>
      </WorkspaceNavbar>
    );
    const dashboardLinks = screen.getAllByRole("link", { name: "Home" });

    const toggle = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(toggle);
    const mobileLink = screen.getAllByRole("link", { name: "Home" })
      .find((link) => !dashboardLinks.includes(link));
    if (!mobileLink) throw new Error("Home link was not rendered in the mobile drawer");
    fireEvent.click(mobileLink);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Close navigation" })).not.toBeInTheDocument();
    expect(requestDeparture).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("closes mobile navigation on the current page even with a real dirty form in DepartureGuardProvider", () => {
    const previousPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState(null, "", "/admin/dashboard");
    const navigate = vi.fn();
    function DirtyPage() {
      useDirtyForm({ name: "Class record", isDirty: true, discard: vi.fn() });
      return <p>Dirty form</p>;
    }
    function GuardedShell() {
      const { requestDeparture } = useDepartureGuard();
      return (
        <WorkspaceNavbar
          workspace="admin"
          currentPath="/admin/dashboard"
          requestDeparture={requestDeparture}
          onNavigate={navigate}
          renderLink={({ href, children }) => <a key={href} href={href}>{children}</a>}
        >
          <DirtyPage />
        </WorkspaceNavbar>
      );
    }
    try {
      render(<DepartureGuardProvider><GuardedShell /></DepartureGuardProvider>);
      const dashboardLinks = screen.getAllByRole("link", { name: "Home" });
      const toggle = screen.getByRole("button", { name: "Open navigation" });
      fireEvent.click(toggle);
      const mobileLink = screen.getAllByRole("link", { name: "Home" })
        .find((link) => !dashboardLinks.includes(link));
      if (!mobileLink) throw new Error("Home link was not rendered in the mobile drawer");
      fireEvent.click(mobileLink);

      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: "Close navigation" })).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", previousPath || "/");
    }
  });

  it("awaits the guard for links, stays on rejection, and exposes failure without departing", async () => {
    const requestDeparture = vi.fn().mockResolvedValue(false);
    const navigate = vi.fn();
    render(<WorkspaceNavbar workspace="admin" currentPath="/admin/dashboard" requestDeparture={requestDeparture} onNavigate={navigate} renderLink={props => <a key={props.href} href={props.href}>{props.children}</a>}><p>Open form</p></WorkspaceNavbar>);
    fireEvent.click(screen.getByRole("link", { name: "Students" }));
    await waitFor(() => expect(requestDeparture).toHaveBeenCalledTimes(1));
    expect(navigate).not.toHaveBeenCalled();
    requestDeparture.mockRejectedValueOnce(new Error("Save failed"));
    fireEvent.click(screen.getByRole("link", { name: "Students" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not complete departure");
    expect(navigate).not.toHaveBeenCalled();
    requestDeparture.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole("link", { name: "Students" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/academic/students"));
  });
});
