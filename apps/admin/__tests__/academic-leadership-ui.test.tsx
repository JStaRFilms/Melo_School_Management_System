import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { RequestForQueries } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getAccessibleWorkspaceSections, getAdminWorkspaceAccess, type WorkspaceAccessSummary } from "@school/shared";
import AcademicLeadershipPage from "../app/academic/leadership/page";

const mocks = vi.hoisted(() => ({ reads: vi.fn(), requests: vi.fn<[RequestForQueries], void>(), preview: vi.fn(), write: vi.fn(), access: vi.fn() }));
const endpoint = (ref: FunctionReference<"query"> | FunctionReference<"mutation">) => getFunctionName(ref).split(":").at(-1);
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mocks.preview(endpoint(ref), args) }),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mocks.write(endpoint(ref), args),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.reads(endpoint(ref), args),
  usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => ({
    results: args === "skip" ? [] : mocks.reads(endpoint(ref), args), status: "Exhausted", loadMore: vi.fn(),
  }),
  useQueries(requests: RequestForQueries) {
    // Convex updates subscription state during render when the request map changes.
    const [previous, setPrevious] = useState(requests);
    if (previous !== requests) setPrevious(requests);
    mocks.requests(requests);
    return Object.fromEntries(Object.entries(requests).map(([key, { query, args }]) => [key, mocks.reads(endpoint(query), args)]));
  },
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: mocks.access() }) }));

const schoolId = "north";
const head = { membershipId: "member-ada", displayName: "Ada Okafor", roleLabel: "Teacher", permissionManaged: true };
const department = { _id: "department", name: "Science", code: "SCI", subjectIds: ["math"], hodMembershipIds: [head.membershipId], isArchived: false };
const section = { _id: "section", name: "Junior section", classIds: ["jss1"], headMembershipIds: [], canCertifyReports: true, canPublishReports: true, isArchived: false };
const argsForStudy = { schoolId, departmentId: "department", sessionId: "session", termId: "term", subjectId: "math" };
const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", branch: { schoolId, name: "North School", slug: "north", status: "active" },
  membership: { membershipId: "viewer", personId: "person", displayTitle: null, isProprietor: false }, displayTitle: "Teacher",
  effectiveCapabilities: ["academic.subjects.manage", "academic.classes.manage", "academic.report_cards.publish_final"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: "user", legacyRole: "teacher", legacyIsSchoolAdmin: false,
    adminParity: "review_required", legacyDefaultSchoolId: schoolId },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: "user" },
};

const originalShow = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterAll(() => {
  HTMLDialogElement.prototype.showModal = originalShow;
  HTMLDialogElement.prototype.close = originalClose;
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockReturnValue(ready);
  mocks.write.mockResolvedValue({ scopeId: "new", replayed: false });
  mocks.preview.mockImplementation(async (name: string, args: { scopeId?: string }) => {
    const kind = name.endsWith("Department") ? "department" : "section";
    const operation = name.includes("Archive") ? "archive" : "save";
    const row = args.scopeId === "archived" ? { ...department, _id: "archived", isArchived: true } : kind === "department" ? department : section;
    return { reviewedKey: "reviewed", change: { ...args, kind, operation }, current: args.scopeId ? row : null,
      currentMembershipIds: args.scopeId && kind === "department" && !row.isArchived ? department.hodMembershipIds : [] };
  });
  mocks.reads.mockImplementation((name: string, args: { archived?: boolean }) => {
    const results: Record<string, unknown> = {
    listDepartments: args.archived ? [{ ...department, _id: "archived", isArchived: true, hodMembershipIds: [] }] : [department],
    listClassSections: [section],
    listLeadershipCandidates: [head],
    listSubjects: [{ _id: "math", name: "Mathematics" }],
    listClassOptions: [{ _id: "jss1", name: "JSS 1 A", level: "Junior" }],
    listSessions: [{ _id: "session", name: "2026/27", isActive: true }],
    listTermsBySession: [{ _id: "term", name: "First term", isActive: true }],
    getMyLeadershipScopes: { departments: [] },
    };
    return results[name];
  });
});

function click(name: string) { fireEvent.click(screen.getByRole("button", { name })); }

it("uses the canonical route for a managed HOD without granting management", () => {
  const access = { ...ready, effectiveCapabilities: ["academic.assessments.enter"] };
  expect(getAdminWorkspaceAccess("/academic/leadership", access)).toEqual({ state: "allowed" });
  expect(getAdminWorkspaceAccess("/academic/leadership", access, true)).toEqual({ state: "allowed" });
  expect(getAccessibleWorkspaceSections("admin", { access })).toContainEqual(expect.objectContaining({ href: "/academic/leadership", domain: "academics", task: "Leadership" }));
  expect(getAdminWorkspaceAccess("/academic/leadership", { ...access, effectiveCapabilities: [] }).state).toBe("forbidden");
});

it.each(["department", "section"])("keeps the New %s dialog subscribed while editing", (kind) => {
  render(<AcademicLeadershipPage />);
  if (kind === "section") fireEvent.click(screen.getByRole("tab", { name: "Class sections" }));
  click(`New ${kind}`);
  const request = mocks.requests.mock.lastCall?.[0];
  expect(request).toHaveProperty(kind === "department" ? "subjects" : "classes");
  mocks.requests.mockClear();

  const name = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Name" });
  fireEvent.change(name, { target: { value: "Senior" } });
  expect(name).toHaveValue("Senior");
  expect(mocks.requests.mock.lastCall?.[0] === request).toBe(true);
});

it("reviews before saving and requires a separate reviewed archive", async () => {
  render(<AcademicLeadershipPage />);
  click("New department");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Mathematics" } });
  fireEvent.change(screen.getByLabelText(/Code/), { target: { value: "MTH" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Mathematics" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Ada Okafor/ }));
  click("Review changes");
  const change = { schoolId, name: "Mathematics", code: "MTH", subjectIds: ["math"], membershipIds: [head.membershipId] };
  expect(await screen.findByRole("region", { name: "Reviewed changes" })).toHaveTextContent("Heads addedAda Okafor");
  expect(mocks.preview).toHaveBeenCalledWith("previewSaveDepartment", change);
  expect(mocks.write).not.toHaveBeenCalled();
  click("Save changes");
  expect(await screen.findByText("Mathematics was saved.")).toBeVisible();
  expect(mocks.write).toHaveBeenLastCalledWith("saveDepartment", { ...change, reviewedKey: "reviewed", idempotencyKey: expect.any(String) });
  click("Archive Science");
  expect(screen.getByRole("dialog")).toHaveTextContent("All head assignments are removed immediately. Posted reports are unaffected.");
  click("Review archive");
  fireEvent.click(await screen.findByRole("button", { name: "Confirm archive" }));
  expect(await screen.findByText("Science was archived.")).toBeVisible();
  expect(mocks.write).toHaveBeenLastCalledWith("archiveDepartment", { schoolId, scopeId: department._id, reviewedKey: "reviewed", idempotencyKey: expect.any(String) });
  expect(mocks.write.mock.calls[0][1].idempotencyKey).not.toBe(mocks.write.mock.calls[1][1].idempotencyKey);
});

it("restores with a new assignment selection and requires a fresh review after a stale write", async () => {
  mocks.write.mockRejectedValueOnce(new ConvexError("This scope changed since review. Review it again before saving."));
  render(<AcademicLeadershipPage />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Show archived" }));
  click("Restore Science");
  expect(screen.getByText(/Choose the heads again/)).toBeVisible();
  const staff = screen.getByRole("checkbox", { name: /Ada Okafor/ });
  expect(staff).not.toBeChecked();
  fireEvent.click(staff);
  click("Review changes");
  fireEvent.click(await screen.findByRole("button", { name: "Restore department" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Review it again");
  expect(screen.queryByText("Science was restored.")).not.toBeInTheDocument();
  click("Review changes");
  fireEvent.click(await screen.findByRole("button", { name: "Restore department" }));
  expect(await screen.findByText("Science was restored.")).toBeVisible();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it("does not retain publishing by default, keeps the flags separate, and gates both with branch-wide authority", async () => {
  const view = render(<AcademicLeadershipPage />);
  fireEvent.click(screen.getByRole("tab", { name: "Class sections" }));
  click("Edit Junior section");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("checkbox", { name: "Can certify reports" })).toBeChecked();
  expect(dialog.getByRole("checkbox", { name: "Can publish reports" })).not.toBeChecked();
  fireEvent.click(dialog.getByRole("checkbox", { name: "Can certify reports" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: "Can publish reports" }));
  click("Review changes");
  fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
  expect(await screen.findByText("Junior section was saved.")).toBeVisible();
  expect(mocks.write).toHaveBeenLastCalledWith("saveClassSection", expect.objectContaining({ canCertifyReports: false, canPublishReports: true }));
  mocks.access.mockReturnValue({ ...ready, effectiveCapabilities: ["academic.classes.manage"] });
  view.rerender(<AcademicLeadershipPage />);
  expect(screen.queryByRole("tab", { name: "Departments" })).not.toBeInTheDocument();
  click("Edit Junior section");
  expect(screen.getByRole("checkbox", { name: "Can certify reports" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Can publish reports" })).toBeDisabled();
  expect(screen.getByText(/Saving turns off this section's report access/)).toBeVisible();
  click("Review changes");
  expect(await screen.findByRole("region", { name: "Reviewed changes" })).toBeVisible();
  expect(mocks.preview).toHaveBeenLastCalledWith("previewSaveClassSection", expect.objectContaining({ canCertifyReports: false, canPublishReports: false }));
});

it("does not show a success for an unconfirmed save and keeps the key on retry", async () => {
  mocks.write.mockRejectedValueOnce(new Error("[CONVEX M(academicLeadership:saveDepartment)] internal failure"));
  render(<AcademicLeadershipPage />);
  click("Edit Science");
  click("Review changes");
  fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't confirm this change.");
  expect(screen.queryByText(/\[CONVEX/)).not.toBeInTheDocument();
  expect(screen.queryByText("Science was saved.")).not.toBeInTheDocument();
  click("Save changes");
  expect(await screen.findByText("Science was saved.")).toBeVisible();
  expect(mocks.write.mock.calls[0][1].idempotencyKey).toBe(mocks.write.mock.calls[1][1].idempotencyKey);
});

it("shows both progress limits honestly and pages only a selected subject", () => {
  const rows = mocks.reads.getMockImplementation();
  const limit = { scoreEntry: { status: "limit_reached", page: [], nextCursor: null },
    lessonPlans: [{ subjectId: "math", subjectName: "Mathematics", status: "limit_reached" }] };
  mocks.access.mockReturnValue({ ...ready, effectiveCapabilities: ["academic.assessments.enter"] });
  mocks.reads.mockImplementation((name: string, args: { subjectId?: string; paginationOpts?: { cursor: string | null } }) => {
    if (name === "getMyLeadershipScopes") return { departments: [department] };
    if (name !== "getDepartmentProgressOverview") return rows?.(name, args);
    if (!args.subjectId) return limit;
    const more = args.paginationOpts?.cursor === "next";
    return { ...limit, scoreEntry: { status: "available", nextCursor: more ? null : "next", page: [{ classId: more ? "jss2" : "jss1",
      className: more ? "JSS 2 A" : "JSS 1 A", subjectId: "math", subjectName: "Mathematics", status: "in_progress",
      recordedScoreCount: 6, expectedStudentCount: 8, individualScore: "PRIVATE_SCORE" }] } };
  });
  const { rerender } = render(<AcademicLeadershipPage />);
  const request = mocks.requests.mock.lastCall?.[0];
  expect(request?.["0"]?.args).toMatchObject({ schoolId, departmentId: department._id });
  mocks.requests.mockClear();
  rerender(<AcademicLeadershipPage />);
  expect(mocks.requests.mock.lastCall?.[0] === request).toBe(true);
  expect(screen.getByText(/Some score counts exceed/)).toBeVisible();
  expect(screen.getByText(/Some lesson-plan counts exceed/)).toBeVisible();
  expect(screen.queryByText("Complete")).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Departments" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "math" } });
  expect(mocks.reads).toHaveBeenCalledWith("getDepartmentProgressOverview", { ...argsForStudy, paginationOpts: { cursor: null, numItems: 6 } });
  click("Load more");
  expect(mocks.reads).toHaveBeenCalledWith("getDepartmentProgressOverview", { ...argsForStudy, paginationOpts: { cursor: "next", numItems: 6 } });
  expect(screen.getByText("JSS 1 A · Mathematics")).toBeVisible();
  expect(screen.getByText("JSS 2 A · Mathematics")).toBeVisible();
  expect(screen.queryByText("PRIVATE_SCORE")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
});

it("distinguishes no assigned departments from denied route access", () => {
  mocks.access.mockReturnValue({ ...ready, effectiveCapabilities: ["academic.assessments.enter"] });
  const view = render(<AcademicLeadershipPage />);
  expect(screen.getByText(/aren't assigned to any departments/)).toBeVisible();
  expect(mocks.reads).not.toHaveBeenCalledWith("getDepartmentProgressOverview", expect.anything());
  mocks.reads.mockClear();
  mocks.access.mockReturnValue({ ...ready, effectiveCapabilities: [] });
  view.rerender(<AcademicLeadershipPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("You don't have access");
  expect(mocks.reads).not.toHaveBeenCalled();
});
