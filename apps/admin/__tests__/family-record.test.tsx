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
        { _id: "primary", name: "Mina Kuro", email: " mina+family@example.test ", phone: "+234 (803) 123-4567", relationship: "Parent", isPrimaryContact: true },
        { _id: "alternate", name: "Tunde Kuro", email: "mina@example.test?bcc=other@example.test", phone: null, relationship: "Parent" },
        { _id: "no-contact", name: "Sade Kuro", email: " ", phone: null },
      ],
      students: [
        { _id: "student", studentName: "Naya", admissionNumber: "001", classId: "class", className: "Primary 4" },
        { _id: "sibling", studentName: "Timi", admissionNumber: "002", classId: "sibling-class", className: "Primary 2" },
        { _id: "graduated", studentName: "Zara", admissionNumber: "003", classId: "former-class", className: "Primary 6" },
      ],
    };
    if (name === "listCollectionTerms") return { currency: "NGN", terms: [
      { termId: "term", sessionId: "session", termName: "First Term", sessionName: "2026/27", active: true },
      { termId: "earlier-term", sessionId: "earlier-session", termName: "Third Term", sessionName: "2025/26", active: false },
    ] };
    if (name === "getFamilyTermAppliedFees") return {
      currency: "NGN",
      students: [
        { studentId: "student", hasIssuedInvoices: true, collectedMinor: 1250000, outstandingMinor: 0, billedMinor: 1250000 },
        { studentId: "sibling", hasIssuedInvoices: true, collectedMinor: 0, outstandingMinor: 6450000, billedMinor: 6450000 },
        { studentId: "graduated", hasIssuedInvoices: false, collectedMinor: 0, outstandingMinor: 0, billedMinor: 0 },
      ],
    };
  });
});
afterEach(cleanup);

it("selects a linked guardian and keeps Finance data out of an enrollment-only view", () => {
  render(<FamilyPage />);
  expect(screen.getByRole("link", { name: "mina+family@example.test" })).toHaveAttribute("href", "mailto:mina%2Bfamily@example.test");
  expect(screen.getByRole("link", { name: "+234 (803) 123-4567" })).toHaveAttribute("href", "tel:+2348031234567");
  expect(mocks.query).toHaveBeenCalledWith("getFamilyRecordProfile", { schoolId: "school", studentId: "student" });
  fireEvent.click(screen.getByRole("button", { name: /Tunde Kuro/ }));
  expect(screen.getByText("mina@example.test?bcc=other@example.test")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /example\.test/ })).not.toBeInTheDocument();
  expect(screen.getByText("No phone listed")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Sade Kuro/ }));
  expect(screen.getByText("No email listed")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Fee balance by student" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("listCollectionTerms", expect.anything());
  expect(screen.getByRole("link", { name: "Back to student profile" })).toHaveAttribute("href", "/admin/records/student?schoolId=school&studentId=student&termId=term&classId=class&sessionId=session");
});

it("links each student and their own class while keeping the selected school and period", () => {
  render(<FamilyPage />);
  const students = within(screen.getByRole("region", { name: "Linked students" }));
  expect(students.getByRole("link", { name: "Timi" })).toHaveAttribute("href",
    "/admin/records/student?schoolId=school&classId=sibling-class&sessionId=session&termId=term&studentId=sibling");
  expect(students.getByRole("link", { name: "Primary 2" })).toHaveAttribute("href",
    "/academic/students?schoolId=school&classId=sibling-class&sessionId=session&termId=term");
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
  expect(screen.queryByRole("region", { name: "Fee balance by student" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("listCollectionTerms", expect.anything());
  expect(mocks.query).not.toHaveBeenCalledWith("getFamilyTermAppliedFees", expect.anything());
});

it("shows owed before paid for each student, and fee links follow the fee term", () => {
  mocks.capabilities.push("finance.reports.view");
  render(<FamilyPage />);
  const fees = within(screen.getByRole("region", { name: "Fee balance by student" }));
  const [paid, unpaid, noFees] = fees.getAllByRole("listitem").map(row => within(row));
  expect(paid.getByText("₦0 owed")).toBeInTheDocument();
  expect(paid.getByText("₦12,500 paid")).toBeInTheDocument();
  expect(unpaid.getByText("₦64,500 owed").nextElementSibling).toBe(unpaid.getByText("₦0 paid"));
  expect(noFees.getByText("No issued fees in NGN")).toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("getFamilyTermAppliedFees", {
    schoolId: "school", anchorStudentId: "student", sessionId: "session", termId: "term", currency: "NGN",
  });
  expect(mocks.query).not.toHaveBeenCalledWith("listStudentInvoicesAndPayments", expect.anything());
  fireEvent.change(fees.getByRole("combobox", { name: "Fee term" }), { target: { value: "earlier-term" } });
  expect(fees.getByRole("link", { name: "Timi" })).toHaveAttribute("href",
    "/admin/records/student?schoolId=school&classId=sibling-class&sessionId=earlier-session&termId=earlier-term&studentId=sibling");
  expect(fees.getByRole("link", { name: "Primary 2" })).toHaveAttribute("href",
    "/academic/students?schoolId=school&classId=sibling-class&sessionId=earlier-session&termId=earlier-term");
});

it.each(["wrong branch", "no enrollment access"])("does not request family records with %s", condition => {
  if (condition === "wrong branch") mocks.params.set("schoolId", "elsewhere");
  else mocks.capabilities = ["finance.reports.view"];
  render(<FamilyPage />);
  expect(mocks.query).not.toHaveBeenCalled();
});
