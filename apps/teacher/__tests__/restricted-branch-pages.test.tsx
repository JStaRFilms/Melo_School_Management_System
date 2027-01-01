import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DepartureGuardProvider } from "@school/shared/drafts";
import ReportCardWorkbench from "../app/assessments/report-card-workbench/page";
import PlanningPage from "../app/planning/page";
import QuestionBankPage from "../app/planning/question-bank/page";
import VideosPage from "../app/planning/videos/page";

const mocks = vi.hoisted(() => ({ reads: vi.fn(), writes: vi.fn(), replace: vi.fn(), push: vi.fn() }));
let schoolId: string;
let selectedSchoolId: string | null;
let params: URLSearchParams;

vi.mock("@/lib/AuthProvider", () => ({ useAuth: () => ({
  session: { user: { id: "account", role: "admin", schoolId: "main" } },
  selectedSchoolId,
  workspaceAccess: { state: "ready", branch: { schoolId }, compatibility: { legacyRole: "teacher", legacyUserId: "branch-teacher", permissionManaged: false } },
}) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useSearchParams: () => params, useRouter: () => ({ replace: mocks.replace, push: mocks.push }) }));
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.reads(getFunctionName(ref).split(":").at(-1), args),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mocks.writes(getFunctionName(ref).split(":").at(-1), args),
  useAction: () => vi.fn(),
}));
vi.mock("@school/shared/toast", async importOriginal => ({ ...await importOriginal<typeof import("@school/shared/toast")>(), appToast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../app/assessments/report-card-workbench/components/ResultsSummary", () => ({ ResultsSummary: () => <p>Report loaded</p> }));

beforeEach(() => {
  vi.clearAllMocks();
  schoolId = "branch";
  selectedSchoolId = "branch";
  params = new URLSearchParams();
  const resultFor = (name: string) => {
    switch (name) {
      case "getTeacherSessions": return [{ _id: `${schoolId}-session`, name: "Session" }];
      case "getTeacherActiveTerms":
      case "getTermsBySession": return [{ id: `${schoolId}-term`, name: "Term", isActive: true }];
      case "getTeacherAssignableClasses": return [{ _id: `${schoolId}-class`, name: "JSS 1" }];
      case "getStudentsForReportCardBatch": return [{ studentId: `${schoolId}-student`, studentName: "Branch pupil", admissionNumber: "001" }];
      case "getClassMode": return "graded";
      case "getStudentReportCard": return { student: { _id: `${schoolId}-student` }, classTeacherComment: "", headTeacherComment: "" };
      case "getClassStudentSubjectMatrix": return { students: [], subjects: [] };
      case "getStudentReportCardExtrasEntry": return { canEdit: false, bundles: [] };
      case "listTeacherLibrarySubjects": return [{ id: `${schoolId}-subject`, name: "Maths", code: "MTH" }];
      case "listTeacherYoutubeSubmissions": return { materials: [], summary: { loaded: 0, needsAttention: 0 } };
      case "listTeacherPlanningTopicWork": return { items: [], totalCount: 0, totalIsExact: true, hasMore: false, subjectCounts: [] };
      default: return undefined;
    }
  };
  const results = new Map<string, ReturnType<typeof resultFor>>();
  mocks.reads.mockImplementation((name: string, args: unknown) => {
    if (args === "skip") return undefined;
    const key = `${schoolId}:${name}`;
    if (!results.has(key)) results.set(key, resultFor(name));
    return results.get(key);
  });
  mocks.writes.mockResolvedValue(null);
});
afterEach(() => { vi.useRealTimers(); });

it.each([["planning", PlanningPage], ["videos", VideosPage], ["question bank", QuestionBankPage], ["workbench", ReportCardWorkbench]] as const)("%s waits for the selected school rather than falling back to an old ready branch", (_name, Page) => {
  schoolId = "main";
  render(<Page />, { wrapper: DepartureGuardProvider });
  expect(screen.getByRole("status")).toHaveTextContent("Checking branch access");
  expect(mocks.reads).not.toHaveBeenCalled();
});

it("uses branch workbench data despite old deep-link IDs, and saves without the main-school admin role", async () => {
  vi.useFakeTimers();
  params = new URLSearchParams("sessionId=main-session&termId=main-term&classId=main-class&studentId=main-student");
  render(<ReportCardWorkbench />, { wrapper: DepartureGuardProvider });
  expect(screen.getByText("Report loaded")).toBeTruthy();
  const activeCalls = mocks.reads.mock.calls.filter(([, args]) => args !== "skip");
  expect(activeCalls.every(([, args]) => args.schoolId === "branch" && !JSON.stringify(args).includes("main-"))).toBe(true);
  expect(activeCalls.map(([name]) => name)).toEqual(expect.arrayContaining(["getStudentReportCard", "getClassStudentSubjectMatrix", "getStudentReportCardExtrasEntry", "get"]));
  fireEvent.change(screen.getByPlaceholderText(/Enter comments about this student's performance/), { target: { value: "Branch comment" } });
  await act(async () => { vi.advanceTimersByTime(1200); });
  expect(mocks.writes).toHaveBeenCalledWith("saveStudentReportCardComments", {
    schoolId: "branch", studentId: "branch-student", sessionId: "branch-session", termId: "branch-term", classTeacherComment: "Branch comment",
  });
});

it("reads the selected branch for planning work and assessment bank context", () => {
  const planning = render(<PlanningPage />, { wrapper: DepartureGuardProvider });
  expect(mocks.reads).toHaveBeenCalledWith("listTeacherPlanningTopicWork", expect.objectContaining({ schoolId: "branch" }));
  planning.unmount();
  render(<QuestionBankPage />, { wrapper: DepartureGuardProvider });
  expect(mocks.reads).toHaveBeenCalledWith("getTeacherAssessmentBankWorkspace", expect.objectContaining({ schoolId: "branch" }));
});

it("opens a clean video form after the branch changes and submits only to the selected school", async () => {
  schoolId = "main";
  selectedSchoolId = null;
  const view = render(<VideosPage />, { wrapper: DepartureGuardProvider });
  const title = () => screen.getByPlaceholderText("Fractions for Beginners");
  fireEvent.change(title(), { target: { value: "Old branch draft" } });
  schoolId = "branch";
  selectedSchoolId = "branch";
  view.rerender(<VideosPage />);
  expect(title()).toHaveValue("");
  expect(mocks.reads).toHaveBeenCalledWith("listTeacherYoutubeSubmissions", { schoolId: "branch", limit: 100 });
  fireEvent.change(title(), { target: { value: "Branch video" } });
  fireEvent.change(screen.getByPlaceholderText("https://www.youtube.com/..."), { target: { value: "https://www.youtube.com/watch?v=fixture1234" } });
  fireEvent.change(screen.getByPlaceholderText("Fractions introduction"), { target: { value: "Fractions" } });
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "branch-subject" } });
  fireEvent.click(screen.getByRole("button", { name: "Request review" }));
  await waitFor(() => expect(mocks.writes).toHaveBeenCalledWith("registerKnowledgeMaterialLink", expect.objectContaining({ schoolId: "branch", subjectId: "branch-subject", title: "Branch video" })));
});
