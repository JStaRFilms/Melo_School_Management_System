import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { DepartureGuardProvider } from "@school/shared/drafts";
import ClassesPage from "../app/academic/classes/page";

const mocks = vi.hoisted(() => ({
  createClass: vi.fn(), updateClass: vi.fn(), setClassSubjects: vi.fn(), archiveClass: vi.fn(), assignTeacher: vi.fn(),
  query: vi.fn(), success: vi.fn(),
  capabilities: [] as string[],
}));
const teachers = [{ _id: "teacher-a", name: "Tomi Lawal" }, { _id: "teacher-b", name: "Ada Sori" }];
const subjects = [{ _id: "math", name: "Mathematics", code: "MTH" }, { _id: "english", name: "English", code: "ENG" }];
const offerings = [{ _id: "offering", subjectId: "math", subjectName: "Mathematics", subjectCode: "MTH", teacherId: "teacher-a", teacherName: "Tomi Lawal" }];
const sessions = [{ _id: "current", name: "2026/2027", isActive: true }, { _id: "past", name: "2025/2026", isActive: false }];
const classes = [
  { _id: "class-1", name: "Primary 1 - Blue", gradeName: "Primary 1", classLabel: "Blue", level: "Primary", subjectNames: ["Mathematics"], studentCount: 3, formTeacherId: "teacher-a", formTeacherName: "Tomi Lawal" },
  { _id: "class-2", name: "JSS 2", gradeName: "JSS 2", level: "Secondary", subjectNames: [], studentCount: 0 },
];

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => args === "skip" ? undefined : mocks.query(getFunctionName(ref).split(":").at(-1), args),
  useMutation: (ref: FunctionReference<"mutation">) => {
    switch (getFunctionName(ref).split(":").at(-1)) {
      case "createClass": return mocks.createClass;
      case "updateClass": return mocks.updateClass;
      case "setClassSubjects": return mocks.setClassSubjects;
      case "archiveClass": return mocks.archiveClass;
      case "assignTeacherToClassSubject": return mocks.assignTeacher;
      case "saveClassSubjectAggregation":
      case "removeClassSubjectAggregation": return vi.fn();
      default: throw new Error(`Unexpected mutation: ${getFunctionName(ref)}`);
    }
  },
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: "school", name: "Test School", status: "active" },
  effectiveCapabilities: mocks.capabilities, compatibility: { mode: "canonical", permissionManaged: true },
} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.capabilities = ["academic.classes.manage", "enrollment.intakes.manage", "staff.list.view", "staff.assignments.manage"];
  mocks.createClass.mockReset().mockResolvedValue("new-class");
  mocks.setClassSubjects.mockReset().mockResolvedValue(null);
  mocks.archiveClass.mockReset().mockResolvedValue(null);
  mocks.updateClass.mockReset().mockResolvedValue(null);
  mocks.assignTeacher.mockReset().mockResolvedValue(null);
  mocks.query.mockReset().mockImplementation((name: string, args: { sessionId?: string }) => {
    switch (name) {
      case "listSessions": return sessions;
      case "getTermsBySession": return [{ id: `${args.sessionId}-term`, name: "First term" }];
      case "listClasses": return classes.map(row => ({ ...row,
        studentCount: !mocks.capabilities.includes("enrollment.intakes.manage") ? undefined : args.sessionId === "past" ? 0 : row.studentCount,
        formTeacherId: mocks.capabilities.includes("staff.list.view") ? row.formTeacherId : undefined,
        formTeacherName: mocks.capabilities.includes("staff.list.view") ? row.formTeacherName : undefined,
      }));
      case "listTeachers": return teachers;
      case "listSubjects": return subjects;
      case "getClassSubjects": return offerings;
      default: return [];
    }
  });
});

afterEach(cleanup);

function openPage() {
  return render(<DepartureGuardProvider><ClassesPage /></DepartureGuardProvider>);
}
function classRow(name = "Primary 1 - Blue") {
  return within(screen.getByRole("listitem", { name }));
}
function clickIn(container: ReturnType<typeof within>, name: string) {
  const button = container.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}

it("lists classes by school stage and sends the selected session and term to the same-class roster", () => {
  openPage();
  expect(screen.getByRole("heading", { name: "Classes", level: 1 })).toBeVisible();
  expect(screen.getByRole("region", { name: "Junior secondary" })).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(classRow().getByRole("link", { name: "Open roster" })).toHaveAttribute("href", "/academic/students?schoolId=school&classId=class-1&sessionId=current&termId=current-term");
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "past" } });
  expect(mocks.query).toHaveBeenCalledWith("listClasses", { schoolId: "school", sessionId: "past" });
  expect(classRow().getByRole("link", { name: "Open roster" })).toHaveAttribute("href", "/academic/students?schoolId=school&classId=class-1&sessionId=past&termId=past-term");
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a class" }), { target: { value: "Blue" } });
  expect(screen.queryByRole("listitem", { name: "JSS 2" })).not.toBeInTheDocument();
});

it("does not infer counts or teacher assignments from a restricted response", () => {
  mocks.capabilities = ["academic.classes.manage"];
  openPage();
  expect(classRow().getByText("Learners restricted")).toBeVisible();
  expect(classRow().getByText("Teacher restricted")).toBeVisible();
  expect(screen.getAllByText("Restricted")).toHaveLength(2);
  expect(screen.queryByText("No active teacher")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open roster" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Assign teacher" })).not.toBeInTheDocument();
  expect(mocks.query.mock.calls.some(([name]) => name === "listTeachers")).toBe(false);
});

it("does not show counts or form-teacher assignments without a session", () => {
  const query = mocks.query.getMockImplementation();
  mocks.query.mockImplementation((name, args) => name === "listSessions" ? [] : query?.(name, args));
  openPage();
  expect(classRow().getByText("Learners unavailable")).toBeVisible();
  expect(classRow().getByText("No session")).toBeVisible();
  expect(screen.queryByText("Tomi Lawal")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open roster" })).not.toBeInTheDocument();
});

it("retries a partially added class without creating it twice or reporting early success", async () => {
  mocks.setClassSubjects.mockRejectedValueOnce(new Error("offline"));
  openPage();
  fireEvent.click(screen.getByRole("button", { name: "Add class" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add class" }));
  fireEvent.change(dialog.getByLabelText("Grade or year"), { target: { value: "Primary 3" } });
  fireEvent.change(dialog.getByLabelText("Form teacher for 2026/2027 (optional)"), { target: { value: "teacher-b" } });
  fireEvent.click(dialog.getByText("Choose subjects (optional)"));
  fireEvent.click(dialog.getByLabelText("English"));
  clickIn(dialog, "Add class");
  expect(await dialog.findByRole("alert")).toHaveTextContent("Class details were saved, but subjects weren’t");
  expect(dialog.getByLabelText("English")).toBeChecked();
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.createClass).toHaveBeenCalledWith(expect.objectContaining({ gradeName: "Primary 3", formTeacherId: "teacher-b", sessionId: "current", schoolId: "school" }));
  clickIn(dialog, "Retry saving subjects");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Class added"));
  expect(mocks.createClass).toHaveBeenCalledTimes(1);
  expect(mocks.setClassSubjects).toHaveBeenLastCalledWith({ schoolId: "school", classId: "new-class", subjectIds: ["english"] });
});

it("keeps the edit draft when a departure is cancelled, and retries only the unfinished write", async () => {
  mocks.setClassSubjects.mockRejectedValueOnce(new Error("offline"));
  openPage();
  clickIn(classRow(), "Edit");
  const element = screen.getByRole("dialog", { name: "Edit Primary 1 - Blue" });
  const dialog = within(element);
  fireEvent.change(dialog.getByLabelText("Grade or year"), { target: { value: "Primary 3" } });
  clickIn(dialog, "Close");
  const prompt = within(await screen.findByRole("dialog", { name: "Unsaved changes" }));
  expect(element).toHaveAttribute("open");
  clickIn(prompt, "Stay here");
  expect(dialog.getByLabelText("Grade or year")).toHaveValue("Primary 3");
  fireEvent.click(dialog.getByText("Review offered subjects (1)"));
  fireEvent.click(dialog.getByLabelText("English"));
  clickIn(dialog, "Save class details");
  expect(await dialog.findByRole("alert")).toHaveTextContent("Class details were saved, but subjects weren’t");
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.updateClass).toHaveBeenCalledWith({ schoolId: "school", classId: "class-1", gradeName: "Primary 3", classLabel: "Blue", level: "Primary" });
  clickIn(dialog, "Retry saving subjects");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Class updated"));
  expect(mocks.updateClass).toHaveBeenCalledTimes(1);
  expect(mocks.setClassSubjects).toHaveBeenLastCalledWith({ schoolId: "school", classId: "class-1", subjectIds: ["math", "english"] });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  clickIn(classRow("JSS 2"), "Edit");
  const next = within(screen.getByRole("dialog", { name: "Edit JSS 2" }));
  fireEvent.change(next.getByLabelText("Grade or year"), { target: { value: "JSS 3" } });
  clickIn(next, "Close");
  clickIn(within(await screen.findByRole("dialog", { name: "Unsaved changes" })), "Discard and leave");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mocks.updateClass).toHaveBeenCalledTimes(1);
});

it("filters offered subjects by name or code without losing selections", async () => {
  openPage();
  clickIn(classRow(), "Edit");
  const dialog = within(screen.getByRole("dialog", { name: "Edit Primary 1 - Blue" }));
  const save = dialog.getByRole("button", { name: "Save class details" });
  expect(save).toBeDisabled();
  expect(save).toHaveClass("disabled:bg-ui-surface-subtle", "disabled:text-ui-fg-muted");
  expect(dialog.getByRole("region", { name: "Related class settings" })).not.toContainElement(save);

  fireEvent.click(dialog.getByText("Review offered subjects (1)"));
  const search = dialog.getByRole("searchbox", { name: "Search offered subjects" });
  fireEvent.change(search, { target: { value: "  eng  " } });
  expect(dialog.getByRole("status")).toHaveTextContent("Showing 1 of 2 · 1 selected");
  expect(dialog.queryByLabelText("Mathematics")).not.toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.click(dialog.getByLabelText("English"));

  fireEvent.change(search, { target: { value: "mathematics" } });
  expect(dialog.getByLabelText("Mathematics")).toBeChecked();
  expect(dialog.queryByLabelText("English")).not.toBeInTheDocument();
  expect(dialog.getByRole("status")).toHaveTextContent("Showing 1 of 2 · 2 selected");
  expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);

  fireEvent.change(search, { target: { value: "invalid" } });
  expect(dialog.getByText("No subjects match your search.")).toBeVisible();
  clickIn(dialog, "Clear");
  expect(search).toHaveFocus();
  expect(dialog.getByLabelText("English")).toBeChecked();

  fireEvent.change(search, { target: { value: "MTH" } });
  clickIn(dialog, "Save class details");
  await waitFor(() => expect(mocks.setClassSubjects).toHaveBeenCalledWith({
    schoolId: "school", classId: "class-1", subjectIds: ["math", "english"],
  }));
});

it("waits for class offerings and does not rewrite them when only the class name changes", async () => {
  const query = mocks.query.getMockImplementation();
  mocks.query.mockImplementation((name, args) => name === "getClassSubjects" ? undefined : query?.(name, args));
  const { rerender } = openPage();
  clickIn(classRow(), "Edit");
  const dialog = within(screen.getByRole("dialog", { name: "Edit Primary 1 - Blue" }));
  expect(dialog.getByRole("status")).toHaveTextContent("Loading class details");
  expect(dialog.queryByRole("button", { name: "Save class details" })).not.toBeInTheDocument();
  if (query) mocks.query.mockImplementation(query);
  rerender(<DepartureGuardProvider><ClassesPage /></DepartureGuardProvider>);
  expect(dialog.getByText("Review offered subjects (1)")).toBeVisible();
  fireEvent.change(dialog.getByLabelText("Grade or year"), { target: { value: "Primary 3" } });
  clickIn(dialog, "Save class details");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Class updated"));
  expect(mocks.updateClass).toHaveBeenCalledWith(expect.objectContaining({ gradeName: "Primary 3" }));
  expect(mocks.setClassSubjects).not.toHaveBeenCalled();
});

it("keeps class details, subject teachers and report groups in separate views", async () => {
  openPage();
  clickIn(classRow(), "Edit");
  clickIn(within(screen.getByRole("dialog", { name: "Edit Primary 1 - Blue" })), "Subject teachers");
  const subjectTeachers = within(await screen.findByRole("dialog", { name: "Subject teachers" }));
  fireEvent.change(subjectTeachers.getByLabelText("Mathematics"), { target: { value: "teacher-b" } });
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Subject teacher saved"));
  expect(mocks.assignTeacher).toHaveBeenCalledWith({ schoolId: "school", classId: "class-1", subjectId: "math", teacherId: "teacher-b" });
  expect(mocks.updateClass).not.toHaveBeenCalled();
  expect(mocks.setClassSubjects).not.toHaveBeenCalled();
  clickIn(subjectTeachers, "Back to edit");
  clickIn(within(await screen.findByRole("dialog", { name: "Edit Primary 1 - Blue" })), "Report subject groups");
  expect(await screen.findByRole("dialog", { name: "Report subject groups" })).toBeVisible();
  expect(mocks.query).toHaveBeenCalledWith("getClassSubjectAggregations", { schoolId: "school", classId: "class-1" });
});

it("saves session form teachers separately and explains the class default for a past session", async () => {
  openPage();
  clickIn(classRow("JSS 2"), "Assign teacher");
  const current = within(screen.getByRole("dialog", { name: "Assign form teacher" }));
  fireEvent.change(current.getByLabelText("Form teacher"), { target: { value: "teacher-b" } });
  clickIn(current, "Save assignment");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mocks.updateClass).toHaveBeenLastCalledWith({ schoolId: "school", classId: "class-2", sessionId: "current", formTeacherId: "teacher-b" });
  expect(mocks.setClassSubjects).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "past" } });
  clickIn(classRow(), "Change teacher");
  const past = within(screen.getByRole("dialog", { name: "Assign form teacher" }));
  expect(past.getByText("Tomi Lawal", { selector: "strong" })).toBeVisible();
  expect(past.queryByRole("option", { name: "Remove form teacher" })).not.toBeInTheDocument();
  fireEvent.change(past.getByLabelText("Form teacher"), { target: { value: "default" } });
  clickIn(past, "Save assignment");
  await waitFor(() => expect(mocks.success).toHaveBeenLastCalledWith("Class default will be used for this session, if set"));
  expect(mocks.updateClass).toHaveBeenLastCalledWith({ schoolId: "school", classId: "class-1", sessionId: "past", formTeacherId: null });
});

it("shows the server’s archive blocker even when the selected historical roster is empty", async () => {
  mocks.archiveClass.mockRejectedValueOnce(new ConvexError("Move all enrolled students out of Primary 1 - Blue before archiving it."));
  openPage();
  fireEvent.change(screen.getByLabelText("Session"), { target: { value: "past" } });
  clickIn(classRow(), "Archive");
  expect(mocks.archiveClass).not.toHaveBeenCalled();
  clickIn(within(screen.getByRole("dialog", { name: "Archive Primary 1 - Blue?" })), "Archive class");
  const blocked = within(await screen.findByRole("dialog", { name: "This class can’t be archived" }));
  expect(blocked.getByText("Learners still assigned")).toBeVisible();
  expect(blocked.getByRole("link", { name: "Open class roster" })).toHaveAttribute("href", "/academic/students?schoolId=school&classId=class-1&sessionId=current");
  expect(mocks.success).not.toHaveBeenCalled();
  clickIn(blocked, "Back to classes");
  clickIn(classRow("JSS 2"), "Archive");
  clickIn(within(screen.getByRole("dialog", { name: "Archive JSS 2?" })), "Archive class");
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Class archived"));
  expect(mocks.archiveClass).toHaveBeenLastCalledWith({ schoolId: "school", classId: "class-2" });
});
