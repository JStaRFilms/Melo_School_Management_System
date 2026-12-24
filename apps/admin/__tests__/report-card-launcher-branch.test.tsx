import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { ReportCardLauncher } from "../app/assessments/report-cards/components/ReportCardLauncher";

vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ push, replace: (href: string) => window.history.replaceState(null, "", href) }), useSearchParams: () => new URLSearchParams(window.location.search) }));

vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "a", status: "active" },
  compatibility: { mode: "canonical", permissionManaged: true, legacyDefaultSchoolId: "a", legacyUserId: "staff", legacyRole: "admin" }, effectiveCapabilities: ["academic.report_cards.preview"] } }) }));

const path = "/assessments/report-cards";
const client = new ConvexReactClient("https://report-cards.invalid");
const read = vi.fn();
const push = vi.fn();
const students = [
  { studentId: "ada", studentName: "Ada Cole", admissionNumber: "001" },
  { studentId: "bola", studentName: "Bola Eze", admissionNumber: "002" },
];
let readinessFails = false;
let canRelease = true;
let reportMode: "graded" | "narrative" = "graded";
let emptyBatch = false;
const watch = vi.spyOn(client, "watchQuery").mockImplementation((...[query, args]) => ({
  localQueryResult: () => read(getFunctionName(query), args),
  onUpdate: () => () => {},
  localQueryLogs: () => undefined,
  journal: () => undefined,
}));

function launcher(schoolId = "a") {
  return <ConvexProvider client={client}><ReportCardLauncher key={schoolId} schoolId={schoolId as Id<"schools">} branchName={`Branch ${schoolId.toUpperCase()}`} /></ConvexProvider>;
}

beforeEach(() => {
  readinessFails = false;
  canRelease = true;
  reportMode = "graded";
  emptyBatch = false;
  push.mockClear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  watch.mockClear();
  window.history.replaceState(null, "", `${path}?schoolId=a&sessionId=session-a&termId=term-a&classId=class-a`);
  read.mockReset().mockImplementation((ref: string, args: { schoolId?: string; sessionId?: string; classId?: string; termId?: string }) => {
    const branch = args.schoolId ?? "a";
    const option = (type: string, id = branch) => ({ id: `${type}-${id}`, name: `${type} ${id}`, isActive: true, isArchived: false });
    const session = option("session"), term = option("term"), klass = option("class");
    if (ref.endsWith(":getAdminSessions")) return [session, option("session", "previous")];
    if (ref.endsWith(":getTermsBySession")) return [term, option("term", "second")];
    if (ref.endsWith(":getAllClasses")) return [klass];
    if (ref.endsWith(":getClassMode")) return reportMode;
    if (ref.endsWith(":getStudentsForReportCardBatch")) return emptyBatch ? [] : students;
    if (ref.endsWith(":getStudentRecordSummary")) return { name: "Ada Cole", admissionNumber: "001", className: klass.name, photoUrl: null, status: "active" };
    if (ref.endsWith(":getReleaseContext")) return { schoolId: branch, schoolName: `Branch ${branch}`, canRelease, canExclude: false, releasesPaused: false };
    if (ref.endsWith(":getReleaseSelection")) return { session, term, klass, released: false };
    if (ref.endsWith(":getClassReadiness")) {
      if (readinessFails) throw new Error("Roster requires review");
      return { eligibleCount: 2, certifiedCount: 1, excludedCount: 1, ready: false, released: null, reviewKey: "review",
        rows: [
          { studentId: "archived", name: "Zara Obi", admissionNumber: "003", status: "excluded", reason: "Archived before this term began.", exclusionSource: "archived_before_term", archivedAt: null, termStartDate: null },
          { studentId: "bola", name: "Bola Eze", admissionNumber: "002", status: "blocked", reason: "Report not certified", reasonCode: "not_certified" },
          { studentId: "ada", name: "Ada Cole", admissionNumber: "001", status: "certified", reason: null, reasonCode: null },
        ] };
    }
  });
});

it("shows the release roster in review order and keeps exclusions out of the eligible count", () => {
  render(launcher());
  const roster = within(screen.getByRole("region", { name: "Student reports" }));
  expect(roster.getAllByRole("link", { name: /Open report/ }).map(link => link.getAttribute("aria-label"))).toEqual(["Open report for Ada Cole", "Open report for Bola Eze"]);
  expect(roster.getByText("Archived before term")).toBeVisible();
  expect(roster.getAllByText("Report not certified").length).toBeGreaterThan(0);
  expect(screen.getByText("Certify the remaining report")).toBeVisible();
  expect(screen.getByRole("link", { name: "Review Bola Eze’s report" })).toHaveAttribute("href", expect.stringContaining("studentId=bola"));
  expect(screen.getByText("Missing certification")).toBeVisible();
  expect(screen.getByRole("button", { name: "Review release" })).toBeDisabled();
  expect(roster.getByRole("link", { name: "Open report for Ada Cole" })).toHaveAttribute("href", `${path}?schoolId=a&sessionId=session-a&termId=term-a&classId=class-a&studentId=ada&releaseKind=full_term`);
});

it.each([false, true])("opens a student in Academics from the class roster (readiness unavailable: %s)", fails => {
  readinessFails = fails;
  render(launcher());
  fireEvent.click(screen.getByRole("button", { name: "Ada Cole" }));
  const drawer = within(screen.getByRole("dialog", { name: "Student profile" }));
  expect(drawer.getByRole("tab", { name: "Academics", selected: true })).toBeVisible();
  expect(drawer.getByRole("link", { name: "Open report" })).toHaveAttribute("href", `${path}?schoolId=a&sessionId=session-a&termId=term-a&classId=class-a&studentId=ada&releaseKind=full_term`);
});

it("keeps the selected report type in readiness and student links", () => {
  const view = render(launcher());
  fireEvent.change(screen.getByLabelText("Report type"), { target: { value: "midterm_ca" } });
  view.rerender(launcher());
  expect(screen.getByLabelText("Report type")).toHaveValue("midterm_ca");
  expect(read).toHaveBeenCalledWith(expect.stringMatching(/:getClassReadiness$/), expect.objectContaining({ releaseKind: "midterm_ca" }));
  expect(screen.getByRole("link", { name: "Open report for Ada Cole" })).toHaveAttribute("href", expect.stringContaining("releaseKind=midterm_ca"));
});

it("keeps a cleared class empty and clears dependent selections when changing session or term", () => {
  const view = render(launcher());
  fireEvent.click(screen.getByRole("button", { name: "Change class or term" }));
  const klass = () => screen.getByRole("combobox", { name: "Class" });
  fireEvent.change(klass(), { target: { value: "" } });
  expect(klass()).toHaveValue("");
  expect(screen.getByRole("button", { name: "View class" })).toBeDisabled();
  expect(screen.queryByText("Ada Cole")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Term" }), { target: { value: "term-second" } });
  expect(klass()).toHaveValue("");
  expect(window.location.search).toContain("termId=term-a");
  fireEvent.change(screen.getByRole("combobox", { name: "Session" }), { target: { value: "session-previous" } });
  expect(screen.getByRole("combobox", { name: "Term" })).toHaveValue("");
  expect(klass()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  view.rerender(launcher());
  expect(screen.getByText("Ada Cole")).toBeVisible();
});

it("does not fetch an old period or roster while showing a different branch's options", () => {
  const view = render(launcher());
  expect(screen.getByText("Ada Cole")).toBeVisible();
  read.mockClear();
  view.rerender(launcher("b"));
  expect(screen.getByText("Branch B")).toBeVisible();
  expect(screen.queryByText("Ada Cole")).not.toBeInTheDocument();
  expect(read).toHaveBeenCalledWith(expect.stringMatching(/:getAdminSessions$/), { schoolId: "b" });
  expect(read).not.toHaveBeenCalledWith(expect.stringMatching(/:(getTermsBySession|getClassMode|getStudentsForReportCardBatch|getClassReadiness)$/), expect.anything());
});

it.each(["sessionId", "termId", "classId"])("does not open a roster when the linked %s is unavailable", field => {
  const params = new URLSearchParams(window.location.search);
  params.set(field, "removed");
  window.history.replaceState(null, "", `${path}?${params}`);
  render(launcher());
  expect(screen.getByText(/Choose a new selection/)).toBeVisible();
  expect(read).not.toHaveBeenCalledWith(expect.stringMatching(/:getStudentsForReportCardBatch$/), expect.anything());
});

it("shows authorized previews when readiness is unavailable and never claims the class is ready", () => {
  readinessFails = true;
  render(launcher());
  expect(screen.getByText(/Class readiness is unavailable/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Open report for Ada Cole" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review release" })).not.toBeInTheDocument();
});

it.each(["narrative", "graded"] as const)("opens the %s print batch with the right roster requirement", mode => {
  reportMode = mode;
  emptyBatch = true;
  const view = render(launcher());
  const base = `${path}?schoolId=a&sessionId=session-a&termId=term-a&classId=class-a`;
  if (mode === "narrative") {
    fireEvent.click(screen.getByRole("button", { name: "Print issued reports" }));
    expect(push).toHaveBeenCalledWith(`${base}&printClass=1`);
  } else {
    expect(screen.getByRole("button", { name: "Print class batch" })).toBeDisabled();
    view.unmount();
    emptyBatch = false;
    render(launcher());
    const print = screen.getByRole("button", { name: "Print class batch" });
    expect(print).toBeEnabled();
    fireEvent.click(print);
    expect(push).toHaveBeenCalledWith(`${base}&studentId=ada&releaseKind=full_term&printClass=1`);
  }
});

it("lets a read-only reviewer open reports without showing release or exclusion controls", () => {
  canRelease = false;
  render(launcher());
  expect(screen.getByRole("link", { name: "Open report for Bola Eze" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Review release|Exclude student/ })).not.toBeInTheDocument();
});
