import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FamilyPage from "../app/admin/records/family/page";

const mocks = vi.hoisted(() => ({
  capabilities: ["enrollment.intakes.manage"],
  sections: [{ href: "/billing/collections" }],
  params: new URLSearchParams(),
  query: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/records/family", useSearchParams: () => mocks.params }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminSections: () => mocks.sections }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: "school", status: "active" }, effectiveCapabilities: mocks.capabilities,
  membership: { membershipId: "membership" }, compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user", legacyRole: "admin", legacyIsSchoolAdmin: true, legacyDefaultSchoolId: "school" },
} }) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref).split(":").at(-1), args),
}));

beforeEach(() => {
  mocks.capabilities = ["enrollment.intakes.manage"];
  mocks.sections = [{ href: "/billing/collections" }];
  mocks.params = new URLSearchParams("studentId=student&schoolId=school&classId=class&sessionId=session&termId=term");
  mocks.query.mockReset().mockImplementation((name: string) => {
    if (name === "getStudentProfile") return { displayName: "Naya" };
    if (name === "getFamilyRecordProfile") return {
      family: { name: "Kuro family" },
      parents: [
        { _id: "primary", name: "Mina Kuro", email: "mina@example.test", relationship: "Parent", isPrimaryContact: true },
        { _id: "alternate", name: "Tunde Kuro", email: "tunde@example.test", relationship: "Parent" },
      ],
      students: [
        { _id: "student", studentName: "Naya", admissionNumber: "001", className: "Primary 4" },
        { _id: "sibling", studentName: "Timi", admissionNumber: "002", className: "Primary 2" },
        { _id: "graduated", studentName: "Zara", admissionNumber: "003", className: "Primary 6" },
      ],
    };
    if (name === "listCollectionTerms") return { currency: "NGN", terms: [{ termId: "term", sessionId: "session", termName: "First Term", sessionName: "2026/27", active: true }] };
    if (name === "getFamilyTermAppliedFees") return {
      currency: "NGN",
      students: [
        { studentId: "student", hasIssuedInvoices: true, collectedMinor: 1250000 },
        { studentId: "sibling", hasIssuedInvoices: true, collectedMinor: 0 },
        { studentId: "graduated", hasIssuedInvoices: false, collectedMinor: 0 },
      ],
    };
  });
});
afterEach(cleanup);

it("selects a linked guardian and keeps Finance data out of an enrollment-only view", () => {
  render(<FamilyPage />);
  expect(screen.getByText("mina@example.test")).toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("getFamilyRecordProfile", { schoolId: "school", studentId: "student" });
  fireEvent.click(screen.getByRole("button", { name: /Tunde Kuro/ }));
  expect(screen.getByText("tunde@example.test")).toBeInTheDocument();
  expect(screen.queryByText("mina@example.test")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Collected by student" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("listCollectionTerms", expect.anything());
  expect(screen.getByRole("link", { name: "Back to student profile" })).toHaveAttribute("href", "/admin/records/student?schoolId=school&studentId=student&termId=term&classId=class&sessionId=session");
});

it.each([
  ["Back to students", "/academic/students?schoolId=school&classId=class&view=subjects"],
  ["Back to collections", "/billing/collections?schoolId=school&termId=term&status=unpaid"],
  ["Back to student profile", "/admin/records/student?studentId=student&tab=overview"],
  ["Back to student editor", "/academic/students/edit?studentId=student&tab=family"],
])("returns to the originating workspace with %s", (label, href) => {
  mocks.capabilities.push("finance.reports.view");
  mocks.params.set("returnTo", href);
  render(<FamilyPage />);
  expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", href);
});

it("uses the family tab when a path-only editor origin is supplied", () => {
  mocks.params.set("from", "/academic/students/edit");
  render(<FamilyPage />);
  expect(screen.getByRole("link", { name: "Back to student editor" })).toHaveAttribute("href", "/academic/students/edit?schoolId=school&studentId=student&termId=term&classId=class&sessionId=session&tab=family");
});

it.each([
  "https://example.test/academic/students", "//example.test", "/\\example.test", "/academic/students/../classes",
  "/admin/settings", "/billing/collections", "/academic/students?schoolId=other", "/academic/students/edit?studentId=other",
])("falls back to the student profile instead of linking to %s", href => {
  mocks.params.set("returnTo", href);
  render(<FamilyPage />);
  expect(screen.getByRole("link", { name: "Back to student profile" })).toHaveAttribute("href", expect.stringMatching(/^\/admin\/records\/student\?/));
});

it("hides family fee queries when Collections module is unavailable even with finance capability", () => {
  mocks.capabilities.push("finance.reports.view");
  mocks.sections = [];
  render(<FamilyPage />);
  expect(screen.queryByRole("region", { name: "Collected by student" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("listCollectionTerms", expect.anything());
  expect(mocks.query).not.toHaveBeenCalledWith("getFamilyTermAppliedFees", expect.anything());
});

it("shows bounded per-student term totals including graduated siblings without scanning school payments", () => {
  mocks.capabilities.push("finance.reports.view");
  render(<FamilyPage />);
  const fees = within(screen.getByRole("region", { name: "Collected by student" }));
  expect(fees.getByText(/12,500/)).toBeInTheDocument();
  expect(fees.getByText("₦0")).toBeInTheDocument();
  expect(fees.getByText("No issued fees in NGN")).toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("getFamilyTermAppliedFees", {
    schoolId: "school", anchorStudentId: "student", sessionId: "session", termId: "term", currency: "NGN",
  });
  expect(mocks.query).not.toHaveBeenCalledWith("listStudentInvoicesAndPayments", expect.anything());
});

it.each(["wrong branch", "no enrollment access"])("does not request family records with %s", condition => {
  if (condition === "wrong branch") mocks.params.set("schoolId", "elsewhere");
  else mocks.capabilities = ["finance.reports.view"];
  render(<FamilyPage />);
  expect(mocks.query).not.toHaveBeenCalled();
});
