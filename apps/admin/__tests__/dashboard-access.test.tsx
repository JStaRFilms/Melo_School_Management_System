import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared";
import { reportClientError } from "@school/observability/client";
import AdminDashboardPage from "../app/admin/dashboard/page";
import HomeError from "../app/admin/dashboard/error";

const mocks = vi.hoisted(() => ({ query: vi.fn(), routes: [] as string[] }));
const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready",
  branch: { schoolId: "school", name: "Test School", slug: "test", status: "active" },
  membership: null,
  displayTitle: null,
  effectiveCapabilities: [],
  compatibility: { mode: "canonical", permissionManaged: true, legacyRole: "admin", legacyUserId: "user", legacyIsSchoolAdmin: false, adminParity: "review_required", legacyDefaultSchoolId: "school" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};
let access = ready;
vi.mock("convex/react", () => ({ useQuery: mocks.query }));
vi.mock("@school/observability/client", () => ({ reportClientError: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: access, session: { user: { id: "account", name: "Test Admin" } } }) }));
vi.mock("@/AdminWorkspaceFrame", async importOriginal => ({
  ...await importOriginal<typeof import("@/AdminWorkspaceFrame")>(),
  useAdminSections: () => mocks.routes.map(href => ({ href })),
}));

const billingQueryName = "functions/billing:getBillingDashboard";
const billing = {
  summary: { amountCollected: 125, outstandingBalance: 240, overdueInvoices: 2, paymentCount: 3 },
  settings: { defaultCurrency: "NGN" },
  payments: [
    { invoiceNumber: "INV-PENDING", payment: { _id: "pending", status: "pending", receivedAt: 4000, amountReceived: 100 } },
    { invoiceNumber: "INV-1", payment: { _id: "first", status: "successful", receivedAt: 1000, amountReceived: 100 } },
    { invoiceNumber: "INV-2", payment: { _id: "second", status: "reconciled", receivedAt: 2000, amountReceived: 25 } },
  ],
};

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-05T08:00:00Z"));
  access = ready;
  localStorage.clear();
  mocks.routes.splice(0);
  mocks.query.mockReset();
  mocks.query.mockImplementation((query, args) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(query)) {
      case billingQueryName: return billing;
      case "functions/academic/academicSetup:listClasses": return [{ name: "Primary 4", studentCount: 20 }];
      case "functions/academic/academicSetup:listTeachers": return [{ name: "Teacher" }];
      default: return [];
    }
  });
});

afterEach(() => { vi.restoreAllMocks(); });

it("does not subscribe to billing if the route is disabled, even with its capability", () => {
  access = { ...ready, effectiveCapabilities: ["finance.reports.view"] };
  render(<AdminDashboardPage />);
  expect(screen.getByRole("heading", { name: "Good morning, Test Admin" })).toBeVisible();
  expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);
  expect(screen.queryByText("Outstanding")).not.toBeInTheDocument();
});




it("replaces HQ dashboard reads with Annex reads after switching branches", () => {
  access = { ...ready, effectiveCapabilities: ["settings.general.view", "academic.classes.manage", "staff.list.view", "finance.reports.view"],
    membership: { membershipId: "member", personId: "person", displayTitle: "Proprietor", isProprietor: true } };
  mocks.routes.push("/billing");
  mocks.query.mockImplementation((query, args) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(query)) {
      case billingQueryName: return billing;
      case "functions/academic/academicSetup:listClasses": return [{ name: args.schoolId === "school" ? "HQ Class" : "Annex Class", studentCount: 20 }];
      default: return [];
    }
  });
  const view = render(<AdminDashboardPage />);
  expect(screen.getByText("HQ Class")).toBeVisible();
  mocks.query.mockClear();
  access = { ...access, branch: { ...ready.branch, schoolId: "annex", name: "Annex" } };
  view.rerender(<AdminDashboardPage />);
  expect(screen.getByText("Annex Class")).toBeVisible();
  expect(screen.queryByText("HQ Class")).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.filter(([, args]) => args !== "skip").map(([, args]) => args.schoolId))
    .toEqual(expect.arrayContaining(["annex"]));
  expect(mocks.query.mock.calls.some(([, args]) => args?.schoolId === "school")).toBe(false);
});


it("uses the submitted admissions queue without claiming a count for a partial page", () => {
  access = { ...ready, displayTitle: "Admissions Officer", membership: { membershipId: "member", personId: "person", displayTitle: "Admissions Officer", isProprietor: false }, effectiveCapabilities: ["settings.general.view", "enrollment.applications.list"] };
  mocks.routes.push("/admin/admissions");
  mocks.query.mockImplementation((_query, args) => args === "skip" ? undefined : { page: [{ publicId: "example" }], isDone: false });
  render(<AdminDashboardPage />);
  const priority = within(screen.getByRole("region", { name: "First priority" }));
  expect(priority.getByRole("link", { name: "View applications" })).toHaveAttribute("href", "/admin/admissions");
  expect(screen.queryByRole("region", { name: "Admissions at a glance" })).not.toBeInTheDocument();
  const subscribed = new Set(mocks.query.mock.calls.filter(([, args]) => args !== "skip").map(([query]) => getFunctionName(query)));
  expect(subscribed).toEqual(new Set(["functions/admissions/staff:listQueuePage"]));
});

it("reports a query error and offers a retry instead of displaying totals", () => {
  const error = new Error("Dashboard query failed");
  const reset = vi.fn();
  vi.mocked(reportClientError).mockResolvedValue(undefined);
  render(<HomeError error={error} reset={reset} />);
  expect(reportClientError).toHaveBeenCalledWith(error, { app: "admin", boundary: "admin/dashboard", handled: true });
  expect(screen.getByRole("alert")).toHaveTextContent("Try again");
  screen.getByRole("button", { name: "Try again" }).click();
  expect(reset).toHaveBeenCalledOnce();
});
