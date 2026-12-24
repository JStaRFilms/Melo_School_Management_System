// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import AdminReportCardPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({ inferred: { classId: "class", mode: "graded" } as { classId: string; mode: "graded" | "narrative" } | null,
  params: "studentId=student&sessionId=session&termId=term", explicitMode: "narrative" as "graded" | "narrative" | undefined,
  calls: [] as Array<{ name: string; args: unknown }>, replace: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school", status: "active" },
  compatibility: { legacyUserId: "staff", legacyDefaultSchoolId: "school", legacyRole: "admin" }, effectiveCapabilities: ["academic.report_cards.preview"] } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: state.replace, push: vi.fn() }), usePathname: () => "/assessments/report-cards",
  useSearchParams: () => new URLSearchParams(state.params) }));
vi.mock("convex/react", () => ({ useQuery: (ref: string | FunctionReference<"query">, args: unknown) => {
  const name = typeof ref === "string" ? ref : getFunctionName(ref);
  state.calls.push({ name, args });
  if (args === "skip") return undefined;
  if (name.endsWith("getStaffPeriodReportMode")) return state.inferred;
  if (name.endsWith("getClassMode")) return state.explicitMode;
  if (name.endsWith("getStudentReportCard")) return { classId: "class", className: "Nursery", sessionName: "2025", termName: "First", student: { _id: "student", name: "Ada" }, summary: { pendingSubjects: 0 }, results: [] };
  if (name.endsWith("getStudentsForReportCardBatch")) return [{ studentId: "student", studentName: "Ada", admissionNumber: "001" }, { studentId: "next", studentName: "Bola", admissionNumber: "002" }];
  if (name.endsWith("getStudentRecordSummary")) return { name: "Ada", admissionNumber: "001", className: "Nursery", status: "active" };
  if (name.endsWith("getAdminSessions")) return [{ id: "session", name: "2025" }];
  if (name.endsWith("getTermsBySession")) return [{ id: "term", name: "First" }];
  if (name.endsWith("getStudentRecordResults") || name.endsWith("getStudentRecordSubjects")) return undefined;
  return typeof ref === "string" ? [] : false;
}, useMutation: () => vi.fn() }));
vi.mock("@school/shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  buildReportCardExtrasHref: () => "#" }));
vi.mock("@school/shared/components/ReportCardPdfPrintView", () => ({
  ReportCardPdfPrintView: () => null,
}));
vi.mock("../app/assessments/report-cards/components/NarrativeReview", () => ({ NarrativeReview: () => <p>Narrative review</p> }));
vi.mock("../app/assessments/report-cards/components/ReportCardAdminPanel", () => ({ ReportCardAdminPanel: () => null }));
vi.mock("../app/assessments/report-cards/components/ReportCardLauncher", () => ({ ReportCardLauncher: () => null }));
vi.mock("../app/assessments/report-cards/components/NarrativeClassPrint", () => ({ NarrativeClassPrint: ({ classId }: { classId: string }) => <p>Issued batch for {classId}</p> }));
afterEach(() => { cleanup(); state.calls.length = 0; state.replace.mockClear(); state.params = "studentId=student&sessionId=session&termId=term"; state.explicitMode = "narrative"; });
it("loads the graded builder only after resolving a verified legacy class", () => {
  state.inferred = { classId: "class", mode: "graded" };
  render(<AdminReportCardPage />);
  expect(screen.getByRole("heading", { name: "Ada" })).toBeVisible();
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ classId: "class" });
});
it("opens Academics from the learner review and keeps the resolved class for the report and Next", () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  state.inferred = { classId: "class", mode: "graded" };
  render(<AdminReportCardPage />);
  fireEvent.click(screen.getByRole("button", { name: "Ada" }));
  const drawer = within(screen.getByRole("dialog", { name: "Student profile" }));
  expect(drawer.getByRole("tab", { name: "Academics", selected: true })).toBeVisible();
  expect(drawer.getByRole("link", { name: "Open report" })).toHaveAttribute("href", "/assessments/report-cards?studentId=student&sessionId=session&termId=term&schoolId=school&classId=class&releaseKind=full_term");
  fireEvent.click(drawer.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.replace).toHaveBeenLastCalledWith("/assessments/report-cards?studentId=next&sessionId=session&termId=term&classId=class", { scroll: false });
});
it("routes a no-class narrative link without querying any graded report", () => {
  state.inferred = { classId: "class", mode: "narrative" };
  render(<AdminReportCardPage />);
  expect(screen.getByText("Narrative review")).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
});
it("loads issued narrative batch without a graded roster or seed student", () => {
  state.params = "sessionId=session&termId=term&classId=class&printClass=1";
  state.explicitMode = "narrative";
  render(<AdminReportCardPage />);
  expect(screen.getByText("Issued batch for class")).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
  expect(state.calls.some(call => call.name.endsWith("getClassReportCards") && call.args !== "skip")).toBe(false);
  expect(state.calls.some(call => call.name.endsWith("getStudentsForReportCardBatch") && call.args !== "skip")).toBe(false);
});
it("waits for a positive mode before querying graded batch on a seedless narrative link", () => {
  state.params = "sessionId=session&termId=term&classId=class&printClass=1";
  state.explicitMode = undefined;
  const view = render(<AdminReportCardPage />);
  expect(screen.getByText("Checking reporting mode...")).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getClassReportCards") && call.args !== "skip")).toBe(false);
  state.calls.length = 0;
  state.explicitMode = "narrative";
  view.rerender(<AdminReportCardPage />);
  expect(screen.getByText("Issued batch for class")).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getClassReportCards") && call.args !== "skip")).toBe(false);
});
it("keeps a seed student requirement for graded batch printing", () => {
  state.params = "sessionId=session&termId=term&classId=class&printClass=1";
  state.explicitMode = "graded";
  render(<AdminReportCardPage />);
  expect(screen.queryByText("Issued batch for class")).toBeNull();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
});
it("asks for a class if no historical evidence exists", () => {
  state.inferred = null;
  render(<AdminReportCardPage />);
  expect(screen.getByText(/No verified class was found/)).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
});
