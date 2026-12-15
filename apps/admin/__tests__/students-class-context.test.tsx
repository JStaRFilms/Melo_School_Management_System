import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import StudentsPage from "../app/academic/students/page";

const mocks = vi.hoisted(() => ({ params: new URLSearchParams(), query: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/academic/students", useSearchParams: () => mocks.params }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school" }, effectiveCapabilities: [] } }) }));
vi.mock("@/useDraftConnection", () => ({ useDraftConnection: () => "connected" }));
vi.mock("@/usePersistentFormDraft", () => ({ usePersistentFormDraft: () => ({ state: "idle" }) }));
vi.mock("@school/shared/drafts", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/drafts")>(), useDirtyForm: () => () => true }));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("../app/academic/students/components/StudentEnrollmentDirectory", () => ({ StudentEnrollmentDirectory: () => null }));

const scope = "schoolId=school&sessionId=old&termId=first&classId=p4";
const classes = [{ _id: "p1", name: "Primary 1" }, { _id: "p4", name: "Primary 4 A" }];
const sessions = [{ _id: "current", name: "2027/28", isActive: true }, { _id: "old", name: "2026/27" }];
const terms = [{ id: "first", name: "First Term" }];
const matrix = { students: [{ _id: "learner", studentName: "Naya Kuro", admissionNumber: "123", selectedSubjectIds: [] }], subjects: [] };
const sessionTerms: [] = [];
beforeEach(() => {
  mocks.params = new URLSearchParams(scope);
  mocks.query.mockReset().mockImplementation((ref: string | FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    switch ((typeof ref === "string" ? ref : getFunctionName(ref)).split(":").at(-1)) {
      case "listClasses": return classes;
      case "listSessions": return sessions;
      case "getTermsBySession": return terms;
      case "listTermsBySession": return sessionTerms;
      case "getClassStudentSubjectMatrix": return matrix;
      case "getStudentProfile": return { _id: "learner", displayName: "Naya Kuro", admissionNumber: "123", className: "Primary 4 A", enrollmentStatus: "active" };
      default: return undefined;
    }
  });
});

it("uses the linked class and session instead of today's default roster", () => {
  render(<StudentsPage />);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), { schoolId: "school", classId: "p4", sessionId: "old" });
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), expect.objectContaining({ sessionId: "current" }));
});

it("opens a read-only profile beside the roster and carries the selected learner and period to the editor", () => {
  render(<StudentsPage />);
  expect(screen.queryByRole("region", { name: "Student profile" })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Naya Kuro" }).at(-1)!);
  expect(screen.getByRole("region", { name: "Student profile" })).toBeInTheDocument();
  const link = screen.getByRole("link", { name: "Edit student profile" });
  expect(link).toHaveAttribute("href", "/academic/students/edit?schoolId=school&classId=p4&sessionId=old&termId=first&studentId=learner");
  expect(screen.queryByLabelText("First Name")).not.toBeInTheDocument();
});

it.each([["schoolId", "other"], ["sessionId", "removed"], ["termId", "removed"], ["classId", "removed"]])("rejects an unavailable %s without opening a different roster", (key, value) => {
  mocks.params.set(key, value);
  render(<StudentsPage />);
  expect(screen.getByRole("button", { name: "Choose a new selection" })).toBeVisible();
  expect(mocks.query).not.toHaveBeenCalledWith(expect.stringMatching(/:getClassStudentSubjectMatrix$/), expect.any(Object));
});
