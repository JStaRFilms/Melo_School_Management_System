import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import StudentsPage from "../app/academic/students/page";
import StudentEditorPage from "../app/academic/students/edit/page";
import StudentsLayout from "../app/academic/students/layout";

const mocks = vi.hoisted(() => ({ params: new URLSearchParams(), query: vi.fn(), queries: vi.fn(), paginatedQuery: vi.fn(), mutate: vi.fn(),
  requestDeparture: vi.fn(), isMobile: false, schoolId: "school", selectedSchoolId: undefined as string | undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/academic/students", useSearchParams: () => mocks.params }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ selectedSchoolId: mocks.selectedSchoolId, workspaceAccess: { state: "ready", branch: { schoolId: mocks.schoolId }, compatibility: { legacyIsSchoolAdmin: true }, effectiveCapabilities: ["enrollment.intakes.manage"] } }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminSections: () => [], useAdminNavigation: () => ({
  pathname: "/academic/students", sections: [], access: { state: "ready", branch: { schoolId: mocks.schoolId, name: "School" } },
}) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => "connected" }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({ state: "idle" }) }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => mocks.isMobile }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(),
  useDirtyForm: () => () => true, useOptionalDepartureGuard: () => ({ requestDeparture: mocks.requestDeparture }) }));
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useQueries: mocks.queries,
  usePaginatedQuery: mocks.paginatedQuery,
  useMutation: (ref: string | FunctionReference<"mutation">) => (args: unknown) => mocks.mutate(typeof ref === "string" ? ref : getFunctionName(ref), args),
  useAction: () => vi.fn(),
}));

const scope = "schoolId=school&sessionId=old&termId=first&classId=p4";
const hit = { studentId: "learner", name: "Naya Kuro", admissionNumber: "123", classId: "p4", className: "Primary 4 A" };
const roster = { activeStudents: 1, needsSetup: 1, guardianLinked: 1, classSubjectCount: 2,
  students: [{ ...hit, photoUrl: null, hasGuardianLink: true, subjectCount: 0, status: "missingSubjects" }] };
const overview = { activeStudents: 1, activeClasses: 1, needsSetup: 1, inactive: 2,
  classes: [{ classId: "p4", name: "Primary 4 A", formTeacherName: "Ada Cole", enrolledCount: 1, seatCapacity: 10, readiness: "needsSetup", missingSubjectsCount: 1, missingGuardianCount: 0 }],
  sessionSnapshot: { portalCovered: 0, portalPercent: 0, newIntakes: 1, promoted: 0 } };
function routeTo(params: string) {
  mocks.params = new URLSearchParams(params);
  window.history.replaceState(null, "", `/academic/students${params ? `?${params}` : ""}`);
}
const classes = [{ _id: "p1", name: "Primary 1" }, { _id: "p4", name: "Primary 4 A" }];
const sessions = [{ _id: "current", name: "2027/28", isActive: true }, { _id: "old", name: "2026/27" }];
const terms = [{ id: "first", name: "First Term" }];
const matrix = { students: [{ _id: "learner", studentName: "Naya Kuro", admissionNumber: "123", selectedSubjectIds: [] }], subjects: [] };
const sessionTerms: [] = [];
const profile = { _id: "learner", userId: "learner-user", email: "learner@test.invalid", displayName: "Naya Kuro", firstName: "Naya", lastName: "Kuro", admissionNumber: "123", classId: "p4", className: "Primary 4 A", enrollmentStatus: "suspended" };
const directoryPage = { results: [{ ...hit, studentName: hit.name, status: "suspended" }], status: "CanLoadMore", loadMore: vi.fn() };
beforeEach(() => {
  mocks.requestDeparture.mockReset().mockResolvedValue(true);
  mocks.paginatedQuery.mockReset().mockReturnValue(directoryPage);
  mocks.isMobile = false;
  mocks.schoolId = "school";
  mocks.selectedSchoolId = undefined;
  routeTo(scope);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.mutate.mockReset().mockResolvedValue({ cancelled: true });
  mocks.queries.mockReset().mockImplementation(request => request.students ? { students: [hit] } : {});
  mocks.query.mockReset().mockImplementation((ref: string | FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    switch ((typeof ref === "string" ? ref : getFunctionName(ref)).split(":").at(-1)) {
      case "listClassOptions": return classes;
      case "listSessions": return sessions;
      case "getTermsBySession": return terms;
      case "listTermsBySession": return sessionTerms;
      case "getClassStudentSubjectMatrix": return matrix;
      case "getStudentsOverview": return overview;
      case "getClassRoster": return roster;
      case "getStudentRecordSummary": return { name: "Naya Kuro", admissionNumber: "123", classId: "p4", className: "Primary 4 A", photoUrl: null, status: "active" };
      case "getStudentProfile": return profile;
      case "getTransferPilotAccess": return { allowed: true };
      default: return undefined;
    }
  });
});

it("uses the linked class and session instead of today's default roster", () => {
  render(<StudentsPage />);
  expect(mocks.query.mock.calls.some(([ref, args]) => typeof ref !== "string" && getFunctionName(ref).endsWith(":getClassRoster")
    && args.classId === "p4" && args.sessionId === "old")).toBe(true);
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), expect.any(Object));
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), expect.objectContaining({ sessionId: "current" }));
});

it("opens on Students overview, then drills into a roster and opens the same overview drawer", async () => {
  routeTo("sessionId=old&termId=first");
  const view = render(<StudentsPage />);
  expect(screen.getByRole("heading", { name: "Students" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Student totals" })).toHaveTextContent("Inactive / archived2");
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  const input = screen.getByRole("searchbox", { name: "Quick student search" });
  fireEvent.change(input, { target: { value: "Naya" } });
  const result = await screen.findByRole("button", { name: /Naya Kuro/ });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(result).toHaveFocus();
  fireEvent.click(result);
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

  const klass = screen.getByRole("link", { name: /Primary 4 A/ });
  expect(klass).toHaveAttribute("href", "/academic/students?schoolId=school&classId=p4&sessionId=old&termId=first");
  routeTo(klass.getAttribute("href")?.split("?")[1] ?? "");
  view.rerender(<StudentsPage />);
  expect(screen.getByRole("link", { name: "Roster" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "All classes" })).toHaveAttribute("href", "/academic/students?schoolId=school&sessionId=old&termId=first");
  fireEvent.click(screen.getByRole("button", { name: /Naya Kuro.*Missing subjects/ }));
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("region", { name: "Class roster" })).toBeInTheDocument();
  // The branch switcher clears record IDs before changing branches.
  routeTo("");
  mocks.schoolId = "other";
  view.rerender(<StudentsPage />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Students" })).toBeVisible();
});

it("opens the Add student action with no class selected from the overview", () => {
  routeTo("");
  const view = render(<StudentsPage />);
  const add = screen.getByRole("link", { name: "Add student" });
  const url = new URL(add.getAttribute("href") ?? "", window.location.href);
  expect(url.pathname).toBe("/academic/students/edit");
  expect(url.searchParams.get("classId")).toBe("");
  routeTo(url.searchParams.toString());
  view.rerender(<StudentEditorPage />);
  expect(screen.getByRole("heading", { name: "New admission" })).toBeVisible();
});

it("loads the selected branch directory and only requests admission numbering when the form opens", async () => {
  mocks.schoolId = "branch-two";
  mocks.selectedSchoolId = "branch-two";
  mocks.params.set("schoolId", "branch-two");
  const view = render(<StudentsPage />);
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getAdmissionNumberPolicy$/), expect.any(Object));
  view.rerender(<StudentEditorPage />);
  expect(mocks.paginatedQuery.mock.calls[0]?.[1]).toEqual({ schoolId: "branch-two", status: "active" });
  expect(mocks.query.mock.calls.some(([ref, args]) => typeof ref !== "string" && getFunctionName(ref).endsWith(":listClassOptions")
    && args.schoolId === "branch-two")).toBe(true);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringMatching(/:listSessions$/), { schoolId: "branch-two" });
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getAdmissionNumberPolicy$/), expect.any(Object));
  expect(screen.getByRole("link", { name: "Student onboarding" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Profile corrections" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Student transfers" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Import students" })).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.some(([ref, args]) => typeof ref !== "string" && getFunctionName(ref).endsWith(":getTransferPilotAccess") && args.schoolId === "branch-two")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "New admission" }));
  await waitFor(() => expect(mocks.query.mock.calls.some(([ref, args]) => typeof ref === "string" && ref.endsWith(":getAdmissionNumberPolicy") && args?.schoolId === "branch-two")).toBe(true));
});

it("returns from phone editing to the selected row at the same scroll position with filters intact", async () => {
  mocks.isMobile = true;
  render(<main><StudentEditorPage /></main>);
  const scroller = screen.getByRole("main");
  const search = screen.getByRole("searchbox", { name: "Find a student" });
  const filter = screen.getByLabelText("Enrollment status");
  fireEvent.change(filter, { target: { value: "suspended" } });
  fireEvent.change(search, { target: { value: "Kuro" } });
  const student = screen.getByRole("button", { name: /Naya Kuro/ });
  scroller.scrollTop = 320;
  fireEvent.click(student);
  const editor = await screen.findByRole("region", { name: "Student editor" });
  expect(editor).toHaveFocus();
  expect(within(editor).getByPlaceholderText("First name")).toHaveValue("Naya");
  expect(screen.queryByRole("searchbox", { name: "Find a student" })).not.toBeInTheDocument();
  expect(scroller.scrollTop).toBe(0);

  const back = screen.getByRole("button", { name: "Back to directory" });
  mocks.requestDeparture.mockClear().mockResolvedValueOnce(false);
  fireEvent.click(back);
  await waitFor(() => expect(mocks.requestDeparture).toHaveBeenCalledWith({ kind: "close" }));
  expect(editor).toBeVisible();
  fireEvent.click(back);
  await waitFor(() => expect(student).toHaveFocus());
  expect(student).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("searchbox", { name: "Find a student" })).toBe(search);
  expect(search).toHaveValue("Kuro");
  expect(filter).toHaveValue("suspended");
  expect(scroller.scrollTop).toBe(320);
  expect(window.location.search).toBe(`?${scope}&studentId=learner`);
});

it("opens the editor on a selected tab with a class-aware back link and guards tab departures", async () => {
  routeTo(`${scope}&studentId=learner`);
  const view = render(<StudentEditorPage />);
  expect(screen.getByRole("heading", { level: 1, name: "Student editor" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Student record" })).toHaveTextContent("Naya Kuro");
  expect(screen.queryByRole("region", { name: "Subject assignment context" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Term for related pages")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to class" })).toHaveAttribute("href", "/academic/students?schoolId=school&classId=p4&sessionId=old&termId=first");
  expect(screen.getByRole("region", { name: "Student directory" })).toHaveTextContent("Primary 4 A · 2026/27");
  const identity = screen.getByRole("tab", { name: "Identity & photo" });
  const family = screen.getByRole("tab", { name: "Parents & contacts" });
  expect(identity).toHaveAttribute("aria-selected", "true");
  mocks.requestDeparture.mockResolvedValueOnce(false);
  fireEvent.click(family);
  await waitFor(() => expect(mocks.requestDeparture).toHaveBeenCalledWith({ kind: "close" }));
  expect(identity).toHaveAttribute("aria-selected", "true");
  fireEvent.click(family);
  await waitFor(() => expect(family).toHaveAttribute("aria-selected", "true"));
  expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "student-editor-family");

  routeTo("schoolId=school&sessionId=old&classId=&studentId=learner");
  view.rerender(<StudentEditorPage />);
  expect(screen.getByRole("link", { name: "Back to students" })).toHaveAttribute("href", "/academic/students?schoolId=school&sessionId=old&termId=first");
});

it.each([
  { status: { graduationStatus: { isGraduated: true } }, action: "Cancel graduation", confirm: "Restore Active Status", mutation: "cancelStudentGraduation", sessionKey: "sessionId" },
  { status: { promotionStatus: { isPromoted: true } }, action: "Cancel staged promotion", confirm: "Cancel Promotion", mutation: "cancelStudentPromotion", sessionKey: "fromSessionId" },
])("sends the selected branch and session when staff choose $action", async ({ status, action, confirm, mutation, sessionKey }) => {
  mocks.schoolId = "branch-two";
  mocks.selectedSchoolId = "branch-two";
  mocks.params.set("schoolId", "branch-two");
  mocks.params.set("view", "subjects");
  const query = mocks.query.getMockImplementation();
  const roster = { ...matrix, students: matrix.students.map(student => ({ ...student, ...status })) };
  mocks.query.mockImplementation((ref, args) => typeof ref === "string" && ref.endsWith(":getClassStudentSubjectMatrix") && args !== "skip"
    ? roster : query?.(ref, args));
  render(<StudentsPage />);
  fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: action }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: confirm }));
  expect(mocks.mutate).toHaveBeenCalledWith(`functions/academic/studentEnrollment:${mutation}`, { schoolId: "branch-two", studentId: "learner", [sessionKey]: "old" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it.each(["mobile", "desktop"])("opens the same read-only profile drawer from the %s subject matrix", layout => {
  routeTo(`${scope}&view=subjects`);
  render(<StudentsPage />);
  expect(screen.queryByRole("dialog", { name: "Student profile" })).not.toBeInTheDocument();
  const table = screen.getByRole("table");
  const trigger = layout === "desktop" ? within(table).getByRole("button", { name: /Naya Kuro/ })
    : screen.getByRole("button", { name: "Naya Kuro" });
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Student profile" });
  expect(dialog).toHaveAttribute("open");
  expect(table).toBeInTheDocument();
  const editHref = new URL(within(dialog).getByRole("link", { name: "Edit student profile" }).getAttribute("href") ?? "", window.location.href);
  expect(editHref.pathname).toBe("/academic/students/edit");
  expect(editHref.searchParams.get("studentId")).toBe("learner");
  expect(editHref.searchParams.get("returnTo")).toBe("/academic/students?schoolId=school&classId=p4&sessionId=old&termId=first&view=subjects");
  expect(within(dialog).queryByLabelText("First name")).not.toBeInTheDocument();

  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(dialog).not.toBeInTheDocument();
  expect(screen.getByRole("table")).toBe(table);
  expect(window.location.search).toBe(`?${scope}&view=subjects`);
});

it("opens a directly linked profile and dismisses it on Escape", () => {
  mocks.params.set("studentId", "learner");
  window.history.replaceState(null, "", `/academic/students?${mocks.params}`);
  render(<StudentsPage />);
  const dialog = screen.getByRole("dialog", { name: "Student profile" });
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(dialog).not.toBeInTheDocument();
  expect(window.location.search).toBe(`?${scope}`);
});

it("keeps the roster usable and lets Clear selection recover from a stale studentId link", () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.params.set("studentId", "archived-student");
    mocks.params.set("tab", "profile");
    window.history.replaceState(null, "", `/academic/students?${mocks.params}`);
    const baseQuery = mocks.query.getMockImplementation();
    mocks.query.mockImplementation((ref, args) => {
      const name = typeof ref === "string" ? ref : getFunctionName(ref);
      if (args !== "skip" && name.endsWith(":getStudentRecordSummary")) {
        throw new Error("Student not found");
      }
      return baseQuery?.(ref, args);
    });
    render(<StudentsPage />);
    expect(screen.getByRole("region", { name: "Class roster" })).toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Student profile" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("This student record isn’t available.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear selection" }));
    expect(dialog).not.toBeInTheDocument();
    expect(window.location.search).toBe(`?${scope}`);
  } finally {
    errSpy.mockRestore();
  }
});

it("returns from the directory and student editor to the same filtered subject assignments", () => {
  const query = mocks.query.getMockImplementation();
  const twoStudents = { ...matrix, students: [...matrix.students, { _id: "other", studentName: "Lami Taro", admissionNumber: "456", selectedSubjectIds: [] }] };
  mocks.query.mockImplementation((ref, args) => typeof ref === "string" && ref.endsWith(":getClassStudentSubjectMatrix") && args !== "skip"
    ? twoStudents : query?.(ref, args));
  const wrap = (editor: boolean) => <StudentsLayout>{editor ? <StudentEditorPage /> : <StudentsPage />}</StudentsLayout>;
  const view = render(wrap(false));
  function follow(link: HTMLElement, editor = false) {
    const url = new URL(link.getAttribute("href") ?? "", window.location.href);
    expect(url.search).not.toContain("Kuro");
    routeTo(url.searchParams.toString());
    view.rerender(wrap(editor));
    return url;
  }
  follow(screen.getByRole("link", { name: "Subject assignments" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Find in class" }), { target: { value: "Kuro" } });
  expect(within(screen.getByRole("table")).queryByText("Lami Taro")).not.toBeInTheDocument();
  follow(screen.getByRole("link", { name: "Directory" }), true);
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a student" }), { target: { value: "123" } });
  fireEvent.change(screen.getByLabelText("Enrollment status"), { target: { value: "suspended" } });
  follow(screen.getByRole("link", { name: "Back to subject assignments" }));
  expect(screen.getByRole("searchbox", { name: "Find in class" })).toHaveValue("Kuro");
  fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: /Naya Kuro/ }));
  const edit = follow(within(screen.getByRole("dialog")).getByRole("link", { name: "Edit student profile" }), true);
  expect(edit.searchParams.get("studentId")).toBe("learner");
  expect(screen.getByRole("searchbox", { name: "Find a student" })).toHaveValue("123");
  expect(screen.getByLabelText("Enrollment status")).toHaveValue("suspended");
  const returned = follow(screen.getByRole("link", { name: "Back to subject assignments" }));
  expect(Object.fromEntries(returned.searchParams)).toEqual({ schoolId: "school", classId: "p4", sessionId: "old", termId: "first", view: "subjects" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("searchbox", { name: "Find in class" })).toHaveValue("Kuro");
});

it("does not use an editor return link from another branch or outside Students", () => {
  const view = render(<StudentEditorPage />);
  for (const target of ["/academic/students?schoolId=other&view=subjects", "//test.invalid/academic/students?schoolId=school"]) {
    routeTo(`${scope}&returnTo=${encodeURIComponent(target)}`);
    view.rerender(<StudentEditorPage />);
    expect(screen.getByRole("link", { name: "Back to class" })).toHaveAttribute("href", "/academic/students?schoolId=school&classId=p4&sessionId=old&termId=first");
  }
});

it("opens Subject assignments for the selected class and pages only when columns overflow", () => {
  const view = render(<StudentsPage />);
  const assignments = screen.getByRole("link", { name: "Subject assignments" });
  expect(assignments).toHaveAttribute("href", "/academic/students?schoolId=school&classId=p4&sessionId=old&termId=first&view=subjects");
  expect(screen.getAllByRole("link").filter(link => link.getAttribute("href") === assignments.getAttribute("href"))).toEqual([assignments]);
  routeTo(assignments.getAttribute("href")?.split("?")[1] ?? "");
  view.rerender(<StudentsPage />);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), { schoolId: "school", classId: "p4", sessionId: "old" });
  expect(screen.getByRole("link", { name: "Subject assignments" })).toHaveAttribute("aria-current", "page");
  expect(screen.queryByRole("button", { name: "Next subjects" })).not.toBeInTheDocument();
  const scroller = screen.getByRole("table").parentElement!;
  const scrollBy = vi.fn();
  Object.defineProperties(scroller, {
    clientWidth: { value: 600 }, scrollWidth: { value: 1200 }, scrollBy: { value: scrollBy },
  });
  fireEvent.scroll(scroller);
  const next = screen.getByRole("button", { name: "Next subjects" });
  const previous = screen.getByRole("button", { name: "Previous subjects" });
  expect(previous).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(next);
  expect(scrollBy).toHaveBeenCalledWith({ left: expect.any(Number) });

  scroller.scrollLeft = 600;
  fireEvent.scroll(scroller);
  expect(next).toHaveAttribute("aria-disabled", "true");
  expect(previous).toHaveAttribute("aria-disabled", "false");
  fireEvent.click(previous);
  expect(scrollBy.mock.lastCall?.[0].left).toBeLessThan(0);
});

it.each([["schoolId", "other"], ["sessionId", "removed"], ["termId", "removed"], ["classId", "removed"]])("rejects an unavailable %s without opening a different roster", (key, value) => {
  mocks.params.set(key, value);
  render(<StudentsPage />);
  expect(screen.getByRole("button", { name: "Choose a new selection" })).toBeVisible();
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), expect.any(Object));
});
