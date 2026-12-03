import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AdminRosterGridRow } from "../app/assessments/results/entry/components/AdminRosterGridRow";
import type {
  DraftScores,
  Id,
  StudentRosterEntry,
  ValidationErrors,
} from "../lib/types";

const studentId = "students-precision-fixture" as Id<"students">;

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
  it("prints the total at two decimal places", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 10.5, ca2: 10, ca3: 10, examRawScore: 30 }],
    ]);

    renderRow("raw40", draftScores);

    expect(screen.getByText("60.50")).toBeInTheDocument();
  });

  it("prints the scaled exam score at two decimal places", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 10.5, ca2: 10, ca3: 10, examRawScore: 50 }],
    ]);

    renderRow("raw60_scaled_to_40", draftScores);

    expect(screen.getByText("33.33")).toBeInTheDocument();
    expect(screen.getByText("63.83")).toBeInTheDocument();
  });

  it("highlights invalid desktop rows and exam inputs with matching CSS rules", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 20, ca2: 20, ca3: 20, examRawScore: 1818 }],
    ]);
    const validationErrors: ValidationErrors = new Map([
      [studentId, { examRawScore: "Exam score must be between 0 and 40" }],
    ]);

    const { container } = renderRow("raw40", draftScores, validationErrors);
    const row = container.querySelector("tr");
    expect(row).toHaveAttribute("data-row-error", "true");
    expect(row?.className).toContain("score-row-error");
    expect(screen.getByRole("alert")).toHaveTextContent("Exam score must be between 0 and 40");

    const examInput = screen.getByLabelText("Ada Nwosu exam score out of 40");
    expect(examInput).toHaveAttribute("aria-invalid", "true");
    expect(examInput.className).toContain("score-input");
    expect(examInput.className).toContain("score-input-exam");
    expect(examInput.className).toContain("error");

    const globalsCss = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
    expect(globalsCss).toContain(".score-input.error");
    expect(globalsCss).toContain(".score-input.score-input-exam.error");
    expect(globalsCss).toContain(".score-row-error");
  });

  it("highlights the row for record-level errors without marking individual inputs invalid", () => {
    const draftScores: DraftScores = new Map([
      [studentId, { ca1: 15, ca2: 15, ca3: 15, examRawScore: 30 }],
    ]);

    const { container } = renderRow(
      "raw40",
      draftScores,
      new Map(),
      "Record changed concurrently. Reload and try again."
    );
    const row = container.querySelector("tr");
    expect(row).toHaveAttribute("data-row-error", "true");
    expect(row?.className).toContain("score-row-error");
    expect(screen.getByRole("alert")).toHaveTextContent("Record changed concurrently");
    expect(screen.getByLabelText("Ada Nwosu exam score out of 40")).toHaveAttribute("aria-invalid", "false");
  });
});
