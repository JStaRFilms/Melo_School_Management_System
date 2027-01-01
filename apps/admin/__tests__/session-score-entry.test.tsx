import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AdminRosterGrid } from "../app/assessments/results/entry/components/AdminRosterGrid";
import { computeDerivedValues, validateField } from "../lib/exam-helpers";
import { scoreRowPolicy } from "@school/shared/exam-recording";

import { AdminRosterGridRow } from "../app/assessments/results/entry/components/AdminRosterGridRow";
import type {
  DraftScores,
  GradingBandResponse,
  Id,
  StudentRosterEntry,
  ValidationErrors,
} from "../lib/types";

import { ScoreNumberInput } from "@school/shared/drafts";

const studentId = "students-precision-fixture" as Id<"students">;

const policy = { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 };
describe("admin session scoring", () => {
  it("validates raw /80, CA3 /10 and scales /80 to /50", () => {
    expect(validateField("examRawScore", 80, "raw40", policy)).toBeNull();
    expect(validateField("ca3", 11, "raw40", policy)).toMatch(/10/);
    expect(validateField("examRawScore", 81, "raw40", policy)).toMatch(/80/);
    expect(computeDerivedValues(20, 20, 10, 80, "raw40", [], policy)).toMatchObject({ examScaledScore: 50, total: 100 });
  });
  it("keeps every desktop row aligned for mixed legacy modes and custom snapshots", () => {
    const roster = [
      { studentId: "a", studentName: "Ada Doe", assessmentRecord: { examRawMaxSnapshot: 40, ca1: 20, ca2: 20, ca3: 20, examRawScore: 40 } },
      { studentId: "b", studentName: "Bea Doe", assessmentRecord: { examRawMaxSnapshot: 60, ca1: 20, ca2: 20, ca3: 20, examRawScore: 60 } },
      { studentId: "c", studentName: "Cal Doe", assessmentRecord: { examRawMaxSnapshot: 50, assessmentPolicySnapshot: { ca3Max: 10, examContributionMax: 50 }, ca1: 20, ca2: 20, ca3: 10, examRawScore: 50 } },
    ] as never;
    const { container } = render(<AdminRosterGrid roster={roster} examInputMode="raw40" policy={{ ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 40, examContributionMax: 40 }} gradingBands={[]} draftScores={new Map()} validationErrors={new Map()} sheetLabel="Scores" sessionId="s" termId="t" classId="c" onScoreChange={() => {}} />);
    expect(screen.getByRole("columnheader", { name: /^exam row limit$/i })).toBeTruthy();
    const headers = container.querySelectorAll("thead th").length;
    for (const row of container.querySelectorAll("tbody tr")) expect(row.querySelectorAll("td")).toHaveLength(headers);
    const legacy = container.querySelector('tbody input[aria-label="Bea Doe exam score out of 60"]');
    expect(legacy).toHaveProperty("max", "60");
    expect(legacy?.closest("tr")).toHaveTextContent("40.00");
    expect(container.querySelector('tbody input[aria-label="Cal Doe exam score out of 50"]')).toHaveProperty("max", "50");
    expect(container.querySelector('tbody input[aria-label="Cal Doe CA3 score out of 10"]')).toHaveProperty("max", "10");
    expect(screen.getAllByText("100.00").length).toBeGreaterThan(0);
    const weights = scoreRowPolicy("raw40", { ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 40, examContributionMax: 40 }, { examRawMaxSnapshot: 50, assessmentPolicySnapshot: { ca3Max: 10, examContributionMax: 50 } });
    expect(validateField("examRawScore", 51, "raw40", weights)).toMatch(/50/);
    expect(validateField("ca3", 11, "raw40", weights)).toMatch(/10/);
    expect(validateField("examRawScore", 50, "raw40", weights)).toBeNull();
  });
  it("uses the school grade colour as an opaque, readable badge in both roster layouts", () => {
    const roster: StudentRosterEntry[] = [{ studentId, studentName: "Ada Doe", assessmentRecord: null }];
    const gradingBands: GradingBandResponse[] = [{
      _id: "gradingBands-custom" as Id<"gradingBands">, _creationTime: 1, schoolId: "schools-fixture" as Id<"schools">,
      minScore: 0, maxScore: 100, gradeLetter: "OUT", remark: "Outstanding", colorHex: "#ca8a04", isActive: true,
      createdAt: 1, updatedAt: 1, updatedBy: "users-fixture" as Id<"users">,
    }];
    render(<AdminRosterGrid roster={roster} examInputMode="raw40" gradingBands={gradingBands}
      draftScores={new Map([[studentId, { ca1: 20, ca2: 20, ca3: 20, examRawScore: 40 }]])} validationErrors={new Map()}
      sheetLabel="Scores" sessionId="s" termId="t" classId="c" onScoreChange={vi.fn()} />);
    const grades = screen.getAllByText("OUT");
    expect(grades).toHaveLength(2);
    for (const grade of grades) {
      expect(grade.style.backgroundColor).toBe("rgb(202, 138, 4)");
      expect(grade.style.color).toBe("rgb(0, 0, 0)");
    }
  });

  it("uses the current policy for a versioned saved row", () => {
    const record = { examRawMaxSnapshot: 40, sessionScoringPolicyVersion: 1, ca1: 20, ca2: 20, ca3: 10, examRawScore: 40 };
    const roster = [{ studentId: "student1", studentName: "Ada Doe", assessmentRecord: record }] as never;
    const { container } = render(<AdminRosterGrid roster={roster} examInputMode="raw40" policy={policy} gradingBands={[]} draftScores={new Map()} validationErrors={new Map()} sheetLabel="Scores" sessionId="s" termId="t" classId="c" onScoreChange={() => {}} />);
    expect(container.querySelector('tbody input[aria-label="Ada Doe exam score out of 80"]')).toHaveProperty("max", "80");
    expect(screen.getByRole("columnheader", { name: /CA 3 \/10/i })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /exam \/80/i })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /scaled exam \/50/i })).toBeTruthy();
    expect(validateField("examRawScore", 80, "raw40", scoreRowPolicy("raw40", policy, record))).toBeNull();
  });
});

function renderRow(
  examInputMode: "raw40" | "raw60_scaled_to_40",
  draftScores: DraftScores,
  validationErrors: ValidationErrors = new Map(),
  recordError?: string
) {
  const student: StudentRosterEntry = {
    studentId,
    studentName: "Ada Nwosu",
    assessmentRecord: null,
  };

  return render(
    <table>
      <tbody>
        <AdminRosterGridRow
          student={student}
          examInputMode={examInputMode}
          gradingBands={[]}
          draftScores={draftScores}
          validationErrors={validationErrors}
          recordError={recordError}
          sessionId={"sessions-precision" as Id<"academicSessions">}
          termId={"terms-precision" as Id<"academicTerms">}
          classId={"classes-precision" as Id<"classes">}
          isEditable={true}
          onScoreChange={vi.fn()}
        />
      </tbody>
    </table>
  );
}

describe("AdminRosterGridRow score precision", () => {

  it("prints the scaled exam score at two decimal places", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 10.5, ca2: 10, ca3: 10, examRawScore: 50 }],
    ]);

    renderRow("raw60_scaled_to_40", draftScores);

    expect(screen.getByText("33.33")).toBeInTheDocument();
    expect(screen.getByText("63.83")).toBeInTheDocument();
  });

  it("announces an invalid exam score and marks the affected input", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 20, ca2: 20, ca3: 20, examRawScore: 1818 }],
    ]);
    const validationErrors: ValidationErrors = new Map([
      [studentId, { examRawScore: "Exam score must be between 0 and 40" }],
    ]);

    renderRow("raw40", draftScores, validationErrors);
    expect(screen.getByRole("alert")).toHaveTextContent("Exam score must be between 0 and 40");
    expect(screen.getByLabelText("Ada Nwosu exam score out of 40")).toHaveAttribute("aria-invalid", "true");
  });

  it("announces record-level errors without marking individual inputs invalid", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 15, ca2: 15, ca3: 15, examRawScore: 30 }],
    ]);

    renderRow("raw40", draftScores, new Map(), "Record changed concurrently. Reload and try again.");
    expect(screen.getByRole("alert")).toHaveTextContent("Record changed concurrently");
    expect(screen.getByLabelText("Ada Nwosu exam score out of 40")).toHaveAttribute("aria-invalid", "false");
  });
});

it.each([["desktop", true, "student"], ["mobile", false, "mobile-student"]] as const)(
  "scrolls to the deep-linked %s roster row only once", (_viewport, matches, prefix) => {
    const scroll = vi.fn(function (this: HTMLElement) { expect(this.id).toBe(`${prefix}-student2`); });
    const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const previousMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches }) as MediaQueryList);
    const roster: StudentRosterEntry[] = ["student1", "student2"].map(id => ({ studentId: id as Id<"students">, studentName: id, assessmentRecord: null }));
    try {
      const props = { roster, examInputMode: "raw40" as const, gradingBands: [], draftScores: new Map(), validationErrors: new Map(), sheetLabel: "Scores", sessionId: "s", termId: "t", classId: "c", onScoreChange: vi.fn(), highlightedStudentId: "student2" };
      const view = render(<AdminRosterGrid {...props} />);
      expect(scroll).toHaveBeenCalledTimes(1);
      view.rerender(<AdminRosterGrid {...props} roster={[...roster]} />);
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      window.matchMedia = previousMatchMedia;
      if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  },
);

it("keeps mobile roster decimals out of the cleared-score draft", () => {
  const onScoreChange = vi.fn();
  const { container } = render(<AdminRosterGrid roster={[{ studentId: "student1", studentName: "Ada Doe", assessmentRecord: { ca1: 12, ca2: 10, ca3: 10, examRawScore: 30 } } as never]} examInputMode="raw40" gradingBands={[]} draftScores={new Map()} validationErrors={new Map()} sheetLabel="Scores" sessionId="s" termId="t" classId="c" onScoreChange={onScoreChange} />);
  const mobile = container.querySelector<HTMLInputElement>('#mobile-student-student1 input[aria-label="Ada Doe CA1 score out of 20"]')!;
  fireEvent.focus(mobile);
  fireEvent.change(mobile, { target: { value: "" } });
  fireEvent.change(mobile, { target: { value: "12." } });
  expect(onScoreChange).not.toHaveBeenCalled();
  fireEvent.change(mobile, { target: { value: "12.5" } });
  expect(onScoreChange).toHaveBeenCalledWith("student1", "ca1", 12.5);
});

it("keeps empty and trailing decimal as text until a score or intentional blur clear", () => {
  const onScoreChange = vi.fn();
  const view = render(<ScoreNumberInput aria-label="Score" value={12} onScoreChange={onScoreChange} />);
  const input = screen.getByRole("textbox", { name: "Score" }) as HTMLInputElement;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "" } });
  expect(onScoreChange).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "12." } });
  expect(input.value).toBe("12.");
  expect(onScoreChange).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "12.25" } });
  expect(onScoreChange).toHaveBeenCalledWith(12.25);
  view.rerender(<ScoreNumberInput aria-label="Score" value={12.25} onScoreChange={onScoreChange} />);
  fireEvent.change(input, { target: { value: "" } });
  expect(onScoreChange).toHaveBeenCalledTimes(1);
  fireEvent.blur(input);
  expect(onScoreChange).toHaveBeenLastCalledWith(null);
});
