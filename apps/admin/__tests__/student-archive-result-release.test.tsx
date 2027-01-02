import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { StudentProfileEditor } from "../app/academic/students/components/StudentProfileEditor";

const mocks = vi.hoisted(() => ({ schoolId: "branch-school", read: vi.fn(), query: vi.fn(), archive: vi.fn(), other: vi.fn() }));
const client = { query: mocks.query };
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: mocks.schoolId }, effectiveCapabilities: [] } }) }));
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useQuery: (...args: unknown[]) => mocks.read(...args),
  useMutation: (ref: FunctionReference<"mutation"> | string) => (typeof ref === "string" ? ref : getFunctionName(ref)).endsWith(":archiveStudent") ? mocks.archive : mocks.other,
  useAction: () => mocks.other,
}));
vi.mock("../app/academic/students/components/StudentPhotoPanel", () => ({ StudentPhotoPanel: () => null }));
vi.mock("../app/academic/students/components/PortalCredentialPanel", () => ({ PortalCredentialPanel: () => null }));
vi.mock("../app/academic/students/components/StudentFamilyPanel", () => ({ StudentFamilyPanel: () => null }));

const offer = { sessionId: "active-session", sessionName: "2026-2027", termId: "active-term", termName: "First term", classId: "stored-class", className: "JSS 1", reviewedKey: "review-1" };
const context = { schoolId: "branch-school", schoolName: "Branch School", studentId: "student", studentName: "Ada Cole", admissionNumber: "ADM-1", classId: "stored-class", className: "JSS 1", canArchiveAndExclude: true, unavailableReason: null, offer };
const profile = { _id: "student", userId: "user", email: "ada@example.test", name: "Ada Cole", displayName: "Ada Cole", firstName: "Ada", lastName: "Cole", middleName: null, admissionNumber: "ADM-1", classId: "stored-class", className: "JSS 1", activeSessionId: "active-session", enrollmentStatus: "active", enrollmentRevision: 0, houseName: null, gender: null, dateOfBirth: null, guardianName: null, guardianPhone: null, address: null, storedAddress: null, addressMode: null, addressSource: "none", emergencyContactMode: null, emergencyContact: { source: "legacy", name: null, phone: null }, photoUrl: null, photoFileName: null, photoContentType: null };
const otherProfile = { ...profile, _id: "another-student" };
const classes = [{ _id: "stored-class", name: "JSS 1", level: "JSS1" }, { _id: "unsaved-class", name: "JSS 2", level: "JSS2" }];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount() {
  const onNotice = vi.fn(), onArchived = vi.fn();
  const editor = (id: string) => <DepartureGuardProvider><StudentProfileEditor studentId={id} classes={classes} onNotice={onNotice} onStudentArchived={onArchived} /></DepartureGuardProvider>;
  const view = render(editor("student"));
  return { ...view, onNotice, onArchived, switchTo: (id: string) => view.rerender(editor(id)) };
}
function open() { fireEvent.click(screen.getByRole("button", { name: "Archive record" })); }
async function chooseCombined() {
  fireEvent.click(await screen.findByRole("radio", { name: "Archive and exclude from First term results" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Reason for exclusion" }), { target: { value: "Reviewed withdrawal this term" } });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.schoolId = "branch-school";
  mocks.read.mockImplementation((ref: FunctionReference<"query"> | string, args: unknown) => {
    const name = typeof ref === "string" ? ref : getFunctionName(ref);
    if (!name.endsWith(":getStudentProfile") || !args || typeof args !== "object" || !("studentId" in args)) return undefined;
    return args.studentId === "student" ? profile : otherProfile;
  });
  mocks.query.mockResolvedValue(context);
  mocks.archive.mockResolvedValue(null);
});
afterEach(cleanup);

describe("student profile archive and result exclusion", () => {



  it("reviews the stored tuple and persisted identity, validates reason length and sends one atomic request", async () => {
    const { onNotice } = mount();
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Unsaved" } });
    fireEvent.change(screen.getByLabelText("Active class"), { target: { value: "unsaved-class" } });
    open(); await chooseCombined();
    expect(screen.getByRole("dialog")).toHaveTextContent("Ada Cole, ADM-1");
    expect(screen.getByText("Branch School / JSS 1 / 2026-2027 / First term")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Existing records and released reports are kept.");
    expect(screen.getByRole("dialog")).toHaveTextContent("The student will not receive this class release, even if a report is certified.");
    expect(screen.getByRole("dialog")).toHaveTextContent("terms that begin after the archive date unless their records need review");
    const reason = screen.getByRole("textbox", { name: "Reason for exclusion" });
    for (const length of [9, 501]) {
      fireEvent.change(reason, { target: { value: "x".repeat(length) } });
      expect(screen.getByRole("button", { name: "Archive and exclude" })).toBeDisabled();
    }
    for (const length of [10, 500]) {
      fireEvent.change(reason, { target: { value: "x".repeat(length) } });
      expect(screen.getByRole("button", { name: "Archive and exclude" })).toBeEnabled();
    }
    fireEvent.change(reason, { target: { value: "  Reviewed withdrawal this term  " } });
    fireEvent.click(screen.getByRole("button", { name: "Archive and exclude" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith({ tone: "success", message: "Student archived and excluded from First term results." }));
    expect(mocks.archive).toHaveBeenCalledOnce();
    expect(mocks.archive).toHaveBeenCalledWith({ studentId: "student", schoolId: "branch-school", resultExclusion: { sessionId: offer.sessionId, termId: offer.termId, classId: offer.classId, reviewedKey: offer.reviewedKey, reason: "Reviewed withdrawal this term" } });
    expect(mocks.other).not.toHaveBeenCalled();
  });


  it.each(["Cancel", "Escape"])("%s closes without writes and restores the archive trigger", async action => {
    mount(); const trigger = screen.getByRole("button", { name: "Archive record" }); trigger.focus(); open();
    await chooseCombined();
    if (action === "Cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    else fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(mocks.archive).not.toHaveBeenCalled();
    open();
    await screen.findByRole("radio", { name: "Archive and exclude from First term results" });
    expect(screen.getByRole("radio", { name: "Archive only" })).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Reason for exclusion" })).not.toBeInTheDocument();
  });


  it("preserves a reason on ordinary validation error and shows no success", async () => {
    mocks.archive.mockRejectedValueOnce(new Error("Provide a specific reason (10-500 characters)"));
    const { onNotice, onArchived } = mount(); open(); await chooseCombined();
    fireEvent.click(screen.getByRole("button", { name: "Archive and exclude" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Provide a specific reason");
    expect(screen.getByRole("textbox", { name: "Reason for exclusion" })).toHaveValue("Reviewed withdrawal this term");
    expect(onNotice).not.toHaveBeenCalled(); expect(onArchived).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Archive and exclude" })).toBeEnabled();
  });




});
