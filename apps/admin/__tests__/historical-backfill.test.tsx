import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import HistoricalBackfillRoute from "../app/assessments/report-cards/backfill/page";
import { DepartureGuardProvider, useDepartureGuard } from "@school/shared/drafts";
import type { HistoricalBackfillSnapshot } from "../app/assessments/report-cards/backfill/components/HistoricalBackfillWorkspace";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(), schoolId: "school", query: vi.fn(), save: vi.fn(), replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => "/assessments/report-cards/backfill",
  useSearchParams: () => mocks.params,
}));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => mocks.save }));
vi.mock("@/useActiveBranch", () => ({ useActiveBranch: () => ({ activeBranchId: mocks.schoolId }) }));

function HistoricalBackfillPage() {
  return <DepartureGuardProvider><HistoricalBackfillRoute /></DepartureGuardProvider>;
}

const savedTotal: HistoricalBackfillSnapshot = {
  _id: "total", _creationTime: 0, schoolId: "school", sessionId: "s1", termId: "t1", classId: "c1",
  subjectId: "math", studentId: "ada", total: 72, source: "migration_snapshot", createdAt: 0, updatedAt: 0, updatedBy: "user",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.schoolId = "school";
  mocks.params = new URLSearchParams("sessionId=s1&termId=t1&classId=c1");
  mocks.query.mockImplementation((name: string, args: unknown) => {
    if (args === "skip") return undefined;
    if (name.endsWith(":getAdminSessions")) return [{ id: "s1", name: "2025/26" }, { id: "s2", name: "2026/27" }];
    if (name.endsWith(":getTermsBySession")) return [{ id: "t1", name: "First Term" }];
    if (name.endsWith(":getAllClasses")) return [{ id: "c1", name: "Primary 4" }];
    if (name.endsWith(":getStudentsForReportCardBatch")) return [
      { studentId: "ada", studentName: "Ada Obi", admissionNumber: "001" },
      { studentId: "bola", studentName: "Bola Eze", admissionNumber: "002" },
      { studentId: "lami", studentName: "Lami Cole", admissionNumber: "003" },
    ];
    if (name.endsWith(":getSubjectsByClass")) return [{ id: "math", name: "Mathematics" }];
    if (name.endsWith(":listHistoricalTermTotalsForClassTerm")) return [savedTotal];
  });
});

it("clears dependent choices when changing session and does not load an invalid class", async () => {
  const view = render(<HistoricalBackfillPage />);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByText("Primary 4 · First Term · 2025/26")).toBeVisible();
  const scope = within(screen.getByRole("group", { name: /choose a class and period/i }));
  fireEvent.change(scope.getByLabelText("Session"), { target: { value: "s2" } });
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/assessments/report-cards/backfill?sessionId=s2&schoolId=school", { scroll: false }));
  mocks.params = new URLSearchParams("sessionId=s1&termId=t1&classId=different-class");
  view.rerender(<HistoricalBackfillPage />);
  expect(screen.getByRole("status")).toHaveTextContent("This class or period is not available");
  expect(mocks.query).toHaveBeenLastCalledWith("functions/academic/historicalTermTotals:listHistoricalTermTotalsForClassTerm", "skip");
  expect(screen.queryByRole("button", { name: "Save totals" })).not.toBeInTheDocument();
});

it("keeps missing scores blank and saves recorded zero only after confirmation", async () => {
  let confirmSave: (result: { created: number; updated: number }) => void = () => {};
  mocks.save.mockReturnValue(new Promise((resolve) => { confirmSave = resolve; }));
  render(<HistoricalBackfillPage />);
  const save = screen.getByRole("button", { name: "Save totals" });
  const recorded = screen.getByLabelText("Recorded total for Ada Obi, Mathematics");
  const zero = screen.getByLabelText("Recorded total for Bola Eze, Mathematics");
  expect(save).toBeDisabled();
  fireEvent.change(recorded, { target: { value: "" } });
  expect(recorded).toHaveAccessibleDescription(/cannot be cleared/);
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(recorded).toHaveValue(72);
  fireEvent.change(zero, { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Audit note for Bola Eze, Mathematics"), { target: { value: "Checked mark book" } });
  fireEvent.click(save);
  expect(mocks.save).toHaveBeenCalledWith({ schoolId: "school", sessionId: "s1", termId: "t1", classId: "c1", entries: [
    { studentId: "ada", subjectId: "math", total: 72, notes: null },
    { studentId: "bola", subjectId: "math", total: 0, notes: "Checked mark book" },
  ] });
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.queryByText(/^Saved 1 new/)).not.toBeInTheDocument();
  await act(async () => { confirmSave({ created: 1, updated: 1 }); });
  expect(screen.getByRole("status")).toHaveTextContent("Saved 1 new and 1 updated historical totals.");
});

it("protects the old branch's draft and skips stale deep-link records after switching", async () => {
  function SwitchProbe() {
    const { requestDeparture } = useDepartureGuard();
    return <button onClick={async () => {
      if (await requestDeparture({ kind: "branch", schoolId: "school-b" })) {
        mocks.schoolId = "school-b";
        mocks.query.mockImplementation((name: string) => name.endsWith(":getAdminSessions") || name.endsWith(":getAllClasses") ? [] : undefined);
      }
    }}>Switch branch</button>;
  }
  const route = () => <DepartureGuardProvider><SwitchProbe /><HistoricalBackfillRoute /></DepartureGuardProvider>;
  mocks.params.set("schoolId", "school");
  const view = render(route());
  const draft = screen.getByLabelText("Recorded total for Ada Obi, Mathematics");
  fireEvent.change(draft, { target: { value: "81" } });
  fireEvent.click(screen.getByRole("button", { name: "Switch branch" }));
  fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
  expect(draft).toHaveValue(81);

  fireEvent.click(screen.getByRole("button", { name: "Switch branch" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard and leave" }));
  await waitFor(() => expect(mocks.schoolId).toBe("school-b"));
  mocks.query.mockClear();
  view.rerender(route());
  expect(screen.queryByLabelText("Recorded total for Ada Obi, Mathematics")).not.toBeInTheDocument();
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/adminSelectors:getAdminSessions", { schoolId: "school-b" });
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/historicalTermTotals:listHistoricalTermTotalsForClassTerm", "skip");
  expect(mocks.save).not.toHaveBeenCalled();
});
