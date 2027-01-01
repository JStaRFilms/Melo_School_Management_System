import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import BillingPage from "../app/billing/page";
import type { BillingDashboardData } from "../app/billing/types";

const mocks = vi.hoisted(() => ({ canIssue: true, invoice: vi.fn(), success: vi.fn(), candidates: vi.fn() }));
const classes = [{ _id: "class", name: "Primary 4" }, { _id: "other-class", name: "Primary 5" }];
const sessions = [{ _id: "session", name: "2026/27", isActive: true }];
const terms = [{ _id: "term", name: "First Term", isActive: true }, { _id: "term-2", name: "Second Term", isActive: false }];
const plan: BillingDashboardData["feePlans"][number] = {
  _id: "plan", name: "Tuition", currency: "NGN", billingMode: "class_default", targetClassIds: ["class"], lineItems: [],
  installmentPolicy: { enabled: false, installmentCount: 1, intervalDays: 0, firstDueDays: 14 }, isActive: true,
  usage: { applicationCount: 0, invoiceCount: 1, revocableInvoiceCount: 1, blockedPaidInvoiceCount: 0, cancelledInvoiceCount: 0, canDelete: false },
  description: null, createdAt: 1, updatedAt: 1, createdBy: "staff", updatedBy: "staff",
};

vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "staff" } },
  workspaceAccess: { state: "ready", branch: { schoolId: "branch" }, effectiveCapabilities: mocks.canIssue
    ? ["finance.reports.view", "finance.invoices.issue"] : ["finance.reports.view"] },
}) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminFeatures: () => ({}) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => ({ connected: true, authenticated: true }) }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({ serverDraft: null, isOnline: true }) }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => undefined }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(ref)) {
      case "functions/billing:listFeePlanSingleStudentCandidates": return mocks.candidates(args);
      case "functions/academic/academicSetup:listSessions": return sessions;
      case "functions/academic/academicSetup:listTermsBySession": return terms;
      case "functions/academic/bankAccounts:listBankAccounts": return [{ _id: "bank", bankName: "Test Bank", currency: "NGN", status: "active", accountNumber: "1234567890" }];
      default: return undefined;
    }
  },
  useMutation: (ref: FunctionReference<"mutation">) => getFunctionName(ref) === "functions/billing:createInvoiceFromFeePlan" ? mocks.invoice : vi.fn(),
  useAction: () => vi.fn(),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
}));
vi.mock("../app/billing/hooks/useBillingData", () => ({ useBillingData: () => ({
  data: { school: { id: "branch", name: "Selected branch" }, feePlans: [plan, { ...plan, _id: "archived", name: "Archived tuition", isActive: false }], invoices: [], payments: [], applications: [] },
  classes, sessions, applicationTerms: terms, classNameById: new Map(classes.map(item => [item._id, item.name])),
}) }));

beforeEach(() => {
  mocks.canIssue = true;
  mocks.invoice.mockReset().mockResolvedValue({ invoiceNumber: "INV-2" });
  mocks.success.mockReset();
  mocks.candidates.mockReset().mockReturnValue([
    { studentId: "billed", name: "Ada Cole", admissionNumber: "A-1", alreadyBilled: true, invoiceNumber: "INV-1" },
    { studentId: "cancelled", name: "Chi Okafor", admissionNumber: "A-3", alreadyBilled: true, invoiceNumber: "INV-3", invoiceCancelled: true },
    { studentId: "new", name: "Bola Bello", admissionNumber: "A-2", alreadyBilled: false },
  ]);
  window.sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

function openFeePlans() {
  const page = render(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Fee plans" }));
  return page;
}

it("opens a targeted plan, skips already-billed students and bills the chosen student in the selected branch", async () => {
  openFeePlans();
  fireEvent.click(screen.getByRole("button", { name: "Bill one student" }));
  const drawer = within(screen.getByRole("dialog", { name: "Bill one student" }));
  expect(drawer.getByLabelText("Fee plan")).toHaveValue("plan");
  expect(drawer.getByLabelText("Class")).toHaveValue("class");
  expect(drawer.queryByRole("option", { name: "Primary 5" })).not.toBeInTheDocument();
  expect(drawer.queryByRole("option", { name: "Archived tuition" })).not.toBeInTheDocument();
  expect(drawer.getByLabelText("Session")).toHaveValue("session");
  expect(drawer.getByLabelText("Term")).toHaveValue("term");
  const scope = { schoolId: "branch", feePlanId: "plan", classId: "class", sessionId: "session", termId: "term" };
  expect(mocks.candidates).toHaveBeenLastCalledWith(scope);

  const issue = drawer.getByRole("button", { name: "Issue invoice" });
  const students = within(drawer.getByRole("radiogroup", { name: "Matching students" }));
  const billed = students.getByRole("radio", { name: /Ada Cole.*Already billed.*INV-1/ });
  expect(billed).toBeDisabled();
  expect(students.getByRole("radio", { name: /Chi Okafor.*Already billed.*INV-3 \(cancelled\)/ })).toBeDisabled();
  fireEvent.click(drawer.getByText("Ada Cole"));
  expect(billed).not.toBeChecked();
  expect(issue).toBeDisabled();
  expect(mocks.invoice).not.toHaveBeenCalled();

  const search = drawer.getByRole("searchbox", { name: "Student" });
  expect(drawer.queryByRole("combobox", { name: "Student" })).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: "missing" } });
  expect(drawer.getByText("No students match this search.")).toHaveAttribute("role", "status");
  fireEvent.click(drawer.getByRole("button", { name: "Clear student search" }));
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: "A-2" } });
  const match = drawer.getByRole("radio", { name: /Bola Bello.*A-2/ });
  expect(drawer.getAllByRole("radio")).toEqual([match]);
  fireEvent.click(drawer.getByText("Bola Bello"));
  expect(match).toBeChecked();
  expect(drawer.getByText("Selected: Bola Bello · A-2")).toBeVisible();
  expect(issue).toBeEnabled();
  fireEvent.click(drawer.getByRole("button", { name: "Change" }));
  expect(issue).toBeDisabled();
  expect(search).toHaveFocus();
  fireEvent.click(drawer.getByRole("radio", { name: /Bola Bello/ }));
  fireEvent.change(drawer.getByLabelText("Term"), { target: { value: "term-2" } });
  expect(issue).toBeDisabled();
  expect(mocks.candidates).toHaveBeenLastCalledWith({ ...scope, termId: "term-2" });
  fireEvent.change(search, { target: { value: "bello" } });
  expect(drawer.getAllByRole("radio")).toHaveLength(1);
  fireEvent.click(drawer.getByRole("radio", { name: /Bola Bello/ }));
  fireEvent.change(drawer.getByLabelText("Bank transfer account"), { target: { value: "bank" } });
  fireEvent.change(drawer.getByLabelText(/Due date/), { target: { value: "2026-12-19" } });
  fireEvent.change(drawer.getByLabelText("Notes (optional)"), { target: { value: "Mid-term enrolment" } });
  fireEvent.click(issue);

  expect(mocks.invoice).toHaveBeenCalledTimes(1);
  expect(mocks.invoice).toHaveBeenCalledWith({ ...scope, termId: "term-2", studentId: "new", bankAccountId: "bank",
    notes: "Mid-term enrolment", dueDate: Date.parse("2026-12-19") });
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Invoice INV-2 issued"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Bill one student" })).toBeVisible();
});

it("does not offer billing without invoice-issuing permission or on archived plans", () => {
  const { rerender } = openFeePlans();
  fireEvent.click(screen.getByRole("button", { name: "Archived (1)" }));
  expect(screen.queryByRole("button", { name: "Bill one student" })).not.toBeInTheDocument();
  mocks.canIssue = false;
  rerender(<BillingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Active" }));
  expect(screen.queryByRole("button", { name: "Bill one student" })).not.toBeInTheDocument();
});

it("explains which students class billing skips and points to single-student billing", () => {
  openFeePlans();
  fireEvent.click(screen.getByRole("button", { name: "Bulk invoice a class" }));
  const drawer = within(screen.getByRole("dialog", { name: "Bulk invoice a class" }));
  expect(drawer.getByText(/^Applies to active students in Primary 4/)).toHaveTextContent(
    "Applies to active students in Primary 4 who do not already have a bill for this fee plan and term. Students already billed are skipped. Need to bill just one student? Use Bill one student.",
  );
});
