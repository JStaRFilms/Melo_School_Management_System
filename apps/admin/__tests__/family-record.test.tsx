import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FamilyPage from "../app/admin/records/family/page";

const mocks = vi.hoisted(() => ({ capabilities: ["enrollment.intakes.manage"], params: new URLSearchParams(), query: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/records/family", useSearchParams: () => mocks.params }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: "school", status: "active" }, effectiveCapabilities: mocks.capabilities,
  membership: { membershipId: "membership" }, compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user", legacyRole: "admin", legacyIsSchoolAdmin: true, legacyDefaultSchoolId: "school" },
} }) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref).split(":").at(-1), args),
}));

const invoice = { schoolId: "school", studentId: "student", sessionId: "session", termId: "term", currency: "NGN", status: "paid", amountPaid: 12500 };

beforeEach(() => {
  mocks.capabilities = ["enrollment.intakes.manage"];
  mocks.params = new URLSearchParams("studentId=student&schoolId=school&classId=class&sessionId=session&termId=term");
  mocks.query.mockReset().mockImplementation((name: string, args: { studentId?: string }) => {
    if (name === "getStudentProfile") return { displayName: "Naya" };
    if (name === "getStudentFamilyProfile") return {
      family: { name: "Kuro family" },
      parents: [
        { _id: "primary", name: "Mina Kuro", email: "mina@example.test", relationship: "Parent", isPrimaryContact: true },
        { _id: "alternate", name: "Tunde Kuro", email: "tunde@example.test", relationship: "Parent" },
      ],
      students: [
        { _id: "student", studentName: "Naya", admissionNumber: "001", className: "Primary 4" },
        { _id: "sibling", studentName: "Timi", admissionNumber: "002", className: "Primary 2" },
      ],
    };
    if (name === "listCollectionTerms") return { currency: "NGN", terms: [{ termId: "term", sessionId: "session", termName: "First Term", sessionName: "2026/27", active: true }] };
    if (name === "listStudentInvoicesAndPayments") return { invoices: args.studentId === "sibling" ? [{ invoice: { ...invoice, studentId: "sibling", amountPaid: 0 } }] : [
      { invoice }, { invoice: { ...invoice, termId: "other" } }, { invoice: { ...invoice, status: "cancelled" } }, { invoice: { ...invoice, currency: "USD" } },
    ], payments: [] };
  });
});
afterEach(cleanup);

it("selects a linked guardian and keeps Finance data out of an enrollment-only view", () => {
  render(<FamilyPage />);
  expect(screen.getByText("mina@example.test")).toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("getStudentFamilyProfile", { schoolId: "school", studentId: "student" });
  fireEvent.click(screen.getByRole("button", { name: /Tunde Kuro/ }));
  expect(screen.getByText("tunde@example.test")).toBeInTheDocument();
  expect(screen.queryByText("mina@example.test")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Collected by student" })).not.toBeInTheDocument();
  expect(mocks.query).not.toHaveBeenCalledWith("listCollectionTerms", expect.anything());
  expect(screen.getByRole("link", { name: "Back to student editor" })).toHaveAttribute("href", "/academic/students/edit?schoolId=school&studentId=student&termId=term&classId=class&sessionId=session&tab=family");
});

it("shows amounts applied to issued fees only in the selected term and currency", () => {
  mocks.capabilities.push("finance.reports.view");
  render(<FamilyPage />);
  const fees = within(screen.getByRole("region", { name: "Collected by student" }));
  expect(fees.getByText(/12,500/)).toBeInTheDocument();
  expect(fees.getByText("₦0")).toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("listStudentInvoicesAndPayments", { schoolId: "school", studentId: "sibling" });
});

it.each(["wrong branch", "no enrollment access"])("does not request family records with %s", condition => {
  if (condition === "wrong branch") mocks.params.set("schoolId", "elsewhere");
  else mocks.capabilities = ["finance.reports.view"];
  render(<FamilyPage />);
  expect(mocks.query).not.toHaveBeenCalled();
});
