import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import StudentEditorPage from "../app/academic/students/edit/page";
import { StaffDirectorySection } from "../app/admin/components/StaffDirectorySection";
import type { Id } from "@school/convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ query: vi.fn(), action: vi.fn(), mutation: vi.fn(), prepare: vi.fn(), mobile: false, canManagePermissions: false, paginated: vi.fn(), succeeded: vi.fn(), failed: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/academic/students", useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "operator" } }, workspaceAccess: { state: "ready", branch: { schoolId: "school" }, effectiveCapabilities: ["enrollment.intakes.manage", "staff.list.view", "staff.onboard", "staff.account.suspend", ...(mocks.canManagePermissions ? ["staff.permissions.manage"] : [])] } }) }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => mocks.mobile }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => ({ connected: true, authenticated: true, accountId: "operator" }) }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({ status: "saved", retrySave: vi.fn(), handleDiscardDraft: vi.fn(), prepareSubmission: mocks.prepare, submissionSucceeded: mocks.succeeded, submissionFailed: mocks.failed }) }));
vi.mock("@/components/drafts/PersistentFormDraftControls", () => ({ PersistentFormDraftControls: () => null }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => async () => true }));
vi.mock("convex/react", () => ({
  useQuery: (ref: string | FunctionReference<"query">, args: unknown) => { const name = typeof ref === "string" ? ref : getFunctionName(ref); mocks.query(name, args); if (args === "skip") return undefined;
    if (name.endsWith(":hasViewerCapability")) return mocks.canManagePermissions;
    if (name.endsWith(":listClassOptions")) return [];
    if (name.endsWith(":listSessions")) return [];
    if (name.endsWith(":getStudentProfile")) return { _id: "student", userId: "student-user", email: "student@test.invalid", name: "Ada Student", displayName: "Ada Student", firstName: "Ada", lastName: "Student", admissionNumber: "001", classId: "old-class", className: "Old class", enrollmentStatus: "withdrawn", enrollmentRevision: 3, houseName: null, gender: null, dateOfBirth: null, guardianName: null, guardianPhone: null, address: null, photoUrl: null, photoFileName: null, photoContentType: null };
    if (name.endsWith(":getTransferPilotAccess")) return { allowed: false };
    if (name.endsWith(":getStaffServiceProfile")) return { userId: "staff", name: "Generic Staff", email: "staff@test.invalid", role: "staff", status: "departed", revision: 1, isArchived: false, canDepart: false, canReviewRehire: true, departureBlockers: [], rehireBlockers: [], context: {} };
    return { policy: null };
  },
  usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.paginated(getFunctionName(ref), args),
  useAction: (ref: string | FunctionReference<"action">) => (args: unknown) => mocks.action(typeof ref === "string" ? ref : getFunctionName(ref), args),
  useMutation: () => mocks.mutation,
}));

beforeEach(() => {
  mocks.prepare.mockResolvedValue({ draftId: "draft", expectedRevision: 7, schoolId: "school" });
  mocks.action.mockResolvedValue({ userId: "staff", membershipId: "branch-member", email: "staff@test.invalid", temporaryPassword: "Staff123!Pass" });
  mocks.paginated.mockImplementation((name: string, args: { status?: string }) => ({ results: name.endsWith(":listStudentEnrollmentDirectory") ? [{ studentId: "student", studentName: "Ada Student", admissionNumber: "001", status: args.status }] : name.endsWith(":listStaffServiceDirectory") ? [{ userId: "staff", name: "Generic Staff", email: "staff@test.invalid", role: "staff", status: args.status }] : [], status: "Exhausted", loadMore: vi.fn() }));
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.mobile = false; mocks.canManagePermissions = false; window.history.replaceState(null, "", "/"); });

it("opens an inactive student profile with no setup context and retains it after filter change", async () => {
  render(<StudentEditorPage />);
  fireEvent.change(await screen.findByLabelText("Enrollment status"), { target: { value: "withdrawn" } });
  fireEvent.click(screen.getByRole("button", { name: /Ada Student.*001/i }));
  fireEvent.click(await screen.findByRole("tab", { name: "Enrollment history" }));
  expect(screen.getByRole("tab", { name: "Enrollment history" })).toHaveAttribute("aria-selected", "true");
  await screen.findByRole("heading", { name: "Enrollment: Withdrawn" });
  expect(screen.getByRole("button", { name: "Re-enroll" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Enrollment status"), { target: { value: "suspended" } });
  expect(screen.getByRole("heading", { name: "Enrollment: Withdrawn" })).toBeInTheDocument();
  expect(mocks.query.mock.calls.filter(([name]) => name.endsWith(":getClassStudentSubjectMatrix")).every(([, args]) => args === "skip")).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Placement" }));
  expect(screen.getByLabelText("Active class")).toBeDisabled();
});

it("keeps the dedicated editor available on phones without offering subject writes for inactive students", async () => {
  mocks.mobile = true;
  render(<StudentEditorPage />);
  fireEvent.change(await screen.findByLabelText("Enrollment status"), { target: { value: "withdrawn" } });
  fireEvent.click(screen.getByRole("button", { name: /Ada Student.*001/i }));
  expect(await screen.findByRole("heading", { name: "Ada Student" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Enrollment history" }));
  expect(screen.getByRole("button", { name: "Re-enroll" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Back to students" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to directory" }));
  expect(await screen.findByRole("button", { name: /Ada Student.*001/i })).toHaveFocus();
  expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", expect.not.stringContaining("studentId"));
  expect(screen.queryByRole("button", { name: "Select all" })).not.toBeInTheDocument();
  expect(mocks.mutation).not.toHaveBeenCalled();
});

it.each([true, false])("creates generic staff and offers permission review only when authorized (%s)", async (allowed) => {
  mocks.canManagePermissions = allowed;
  render(<StaffDirectorySection schoolId={"school" as Id<"schools">} />);
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Generic" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Staff" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@test.invalid" } });
  fireEvent.change(screen.getByLabelText(/Joining day correction/), { target: { value: "2026-01-10" } });
  const linkName = "Review permissions for this staff member";
  expect(screen.queryByRole("link", { name: linkName })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create Other staff Account" }));
  await waitFor(() => expect(mocks.action).toHaveBeenCalledOnce());
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(mocks.action).toHaveBeenCalledWith("functions/academic/academicSetup:createStaff", expect.objectContaining({ name: "Generic Staff", firstName: "Generic", lastName: "Staff", draftId: "draft", expectedDraftRevision: 7, joiningDay: "2026-01-10", origin: window.location.origin }));
  expect(mocks.succeeded).toHaveBeenCalledOnce();
  expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/rbac:hasViewerCapability", expect.anything());
  if (allowed) {
    expect(screen.getByRole("link", { name: linkName })).toHaveAttribute("href", "/admin/permissions?membershipId=branch-member");
  } else {
    expect(screen.queryByRole("link", { name: linkName })).not.toBeInTheDocument();
  }
  expect(mocks.mutation).not.toHaveBeenCalled();
});

it("opens departed generic staff on mobile and keeps their profile selected after filter changes", async () => {
  mocks.mobile = true;
  render(<StaffDirectorySection schoolId={"school" as Id<"schools">} />);
  fireEvent.change(screen.getByLabelText("Service filter"), { target: { value: "departed" } });
  fireEvent.click(screen.getByRole("button", { name: /Generic Staff/ }));
  const sheet = await screen.findByRole("dialog", { name: "Other staff service" });
  expect(within(sheet).getByRole("button", { name: "Review access and rehire" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Service filter"), { target: { value: "active" } });
  expect(within(sheet).getByRole("heading", { name: "Generic Staff · Service Departed" })).toBeInTheDocument();
  expect(mocks.action).not.toHaveBeenCalled();
});
