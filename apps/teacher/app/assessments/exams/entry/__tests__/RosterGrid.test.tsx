import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RosterGrid } from "../components/RosterGrid";
import type {
  StudentRosterEntry,
  GradingBandResponse,
  ValidationErrors,
  Id,
} from "@/lib/types";

// Mock data
function createStudent(
  id: string,
  name: string,
  scores?: { ca1: number; ca2: number; ca3: number; examRawScore: number; examScoreEntered?: boolean }
): StudentRosterEntry {
  return {
    studentId: id as Id<"students">,
    studentName: name,
    assessmentRecord: scores
      ? ({
          _id: `rec_${id}` as Id<"assessmentRecords">,
          _creationTime: 0,
          schoolId: "school1" as Id<"schools">,
          sessionId: "session1" as Id<"academicSessions">,
          termId: "term1" as Id<"academicTerms">,
          classId: "class1" as Id<"classes">,
          subjectId: "subj1" as Id<"subjects">,
          studentId: id as Id<"students">,
          ca1: scores.ca1,
          ca2: scores.ca2,
          ca3: scores.ca3,
          examRawScore: scores.examRawScore,
          examScoreEntered: scores.examScoreEntered,
          examScaledScore: scores.examRawScore,
          total: scores.ca1 + scores.ca2 + scores.ca3 + scores.examRawScore,
          gradeLetter: "A",
          remark: "Excellent",
          examInputModeSnapshot: "raw40",
          examRawMaxSnapshot: 40,
          status: "draft" as const,
          enteredBy: "user1" as Id<"users">,
          updatedBy: "user1" as Id<"users">,
          createdAt: 0,
          updatedAt: 0,
        } as never)
      : null,
  };
}

it("renders a stored blank exam differently from entered and legacy zeroes", () => {
  const scores = { ca1: 12, ca2: 10, ca3: 8, examRawScore: 0 };
  render(<RosterGrid roster={[
    createStudent("blank", "Blank Exam", { ...scores, examScoreEntered: false }),
    createStudent("entered", "Entered Zero", { ...scores, examScoreEntered: true }),
    createStudent("legacy", "Legacy Zero", scores),
  ]} examInputMode="raw40" gradingBands={standardBands} draftScores={new Map()} validationErrors={new Map()} onScoreChange={() => {}} />);
  for (const [name, value] of [["Blank Exam", ""], ["Entered Zero", "0"], ["Legacy Zero", "0"]]) {
    for (const input of screen.getAllByRole<HTMLInputElement>("textbox", { name: `${name} exam score out of 40` })) expect(input.value).toBe(value);
  }
});

const standardBands: GradingBandResponse[] = [
  {
    _id: "band1" as Id<"gradingBands">,
    _creationTime: 0,
    schoolId: "school1" as Id<"schools">,
    minScore: 0,
    maxScore: 39,
    gradeLetter: "F",
    remark: "Fail",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1" as Id<"users">,
  },
  {
    _id: "band2" as Id<"gradingBands">,
    _creationTime: 0,
    schoolId: "school1" as Id<"schools">,
    minScore: 40,
    maxScore: 49,
    gradeLetter: "D",
    remark: "Pass",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1" as Id<"users">,
  },
  {
    _id: "band3" as Id<"gradingBands">,
    _creationTime: 0,
    schoolId: "school1" as Id<"schools">,
    minScore: 50,
    maxScore: 59,
    gradeLetter: "C",
    remark: "Good",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1" as Id<"users">,
  },
  {
    _id: "band4" as Id<"gradingBands">,
    _creationTime: 0,
    schoolId: "school1" as Id<"schools">,
    minScore: 60,
    maxScore: 69,
    gradeLetter: "B",
    remark: "Very Good",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1" as Id<"users">,
  },
  {
    _id: "band5" as Id<"gradingBands">,
    _creationTime: 0,
    schoolId: "school1" as Id<"schools">,
    minScore: 70,
    maxScore: 100,
    gradeLetter: "A",
    remark: "Excellent",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1" as Id<"users">,
  },
];

const mockOnScoreChange = () => {};

describe("RosterGrid", () => {
  describe("renders correct number of rows", () => {
    it("shows one row per student in roster", () => {
      const roster = [
        createStudent("s1", "Adebayo Ogunlesi"),
        createStudent("s2", "Chioma Okafor"),
        createStudent("s3", "John Aminu"),
      ];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      expect(screen.getAllByText("Adebayo Ogunlesi").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Chioma Okafor").length).toBeGreaterThan(0);
      expect(screen.getAllByText("John Aminu").length).toBeGreaterThan(0);
    });
  });

  describe("raw40 mode", () => {
    it("renders without Scaled column", () => {
      const roster = [createStudent("s1", "Student One")];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      expect(screen.getByText(/Exam \/40/)).toBeDefined();
      // Scaled column should not exist
      expect(screen.queryByText(/Scaled/)).toBeNull();
    });

    it("shows raw40 mode indicator badge", () => {
      const roster = [createStudent("s1", "Student One")];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      expect(screen.getByText(/ExamRawMode=raw40/)).toBeDefined();
    });
  });

  describe("raw60 mode", () => {
    it("renders Scaled /40 column", () => {
      const roster = [createStudent("s1", "Student One")];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw60_scaled_to_40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      expect(screen.getByText(/Exam \/60/)).toBeDefined();
      expect(screen.getAllByText(/Scaled/).length).toBeGreaterThan(0);
    });

    it("shows raw60 mode indicator badge", () => {
      const roster = [createStudent("s1", "Student One")];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw60_scaled_to_40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      expect(screen.getByText(/raw60_scaled/)).toBeDefined();
    });
  });

  describe("displays existing scores", () => {
    it("pre-filled scores from assessmentRecord appear in grid", () => {
      const roster = [
        createStudent("s1", "Adebayo Ogunlesi", {
          ca1: 18,
          ca2: 15,
          ca3: 19,
          examRawScore: 34,
        }),
      ];

      render(
        <RosterGrid
          roster={roster}
          examInputMode="raw40"
          gradingBands={standardBands}
          draftScores={new Map()}
          validationErrors={new Map()}
          onScoreChange={mockOnScoreChange}
        />
      );

      // Total should be 18+15+19+34 = 86
      expect(screen.getAllByText("86.00").length).toBeGreaterThan(0);
      // Grade A
      expect(screen.getAllByText("A").length).toBeGreaterThan(0);
      // Remark
      expect(screen.getAllByText("Excellent").length).toBeGreaterThan(0);
    });
  });
});

describe("ScoreInput validation", () => {
  it("shows error state for out-of-range values", () => {
    const studentId = "s1" as Id<"students">;
    const validationErrors: ValidationErrors = new Map([
      [
        studentId,
        {
          ca1: "CA1 must be between 0 and 20",
        },
      ],
    ]);

    const roster = [createStudent("s1", "Test Student")];

    render(
      <RosterGrid
        roster={roster}
        examInputMode="raw40"
        gradingBands={standardBands}
        draftScores={new Map()}
        validationErrors={validationErrors}
        onScoreChange={mockOnScoreChange}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent("CA1 must be between 0 and 20");
    expect(screen.getByLabelText("CA 1 /20")).toHaveAccessibleDescription("CA1 must be between 0 and 20");
  });
});

it("uses custom policy ink consistently in mobile and desktop without changing totals", () => {
  render(<RosterGrid roster={[createStudent("custom", "Custom Student", {ca1:20,ca2:20,ca3:20,examRawScore:20})]} examInputMode="raw40" gradingBands={standardBands.map(b => ({...b,gradeLetter:b.gradeLetter === "A" ? "OUT" : b.gradeLetter,colorHex:"#7c2d12"}))} draftScores={new Map()} validationErrors={new Map()} onScoreChange={mockOnScoreChange} />);
  const grades=screen.getAllByText("OUT");
  expect(grades).toHaveLength(2);
  for (const grade of grades) {
    // The policy colour is the badge's opaque fill in either theme.
    expect(grade.style.backgroundColor).toBe("rgb(124, 45, 18)");
    expect(grade.style.color).toBe("rgb(255, 255, 255)");
  }
  expect(screen.getAllByText("80.00")).toHaveLength(2);
});

it("falls back to neutral dark-safe badge fill when a grading band omits colorHex", () => {
  const colorlessBands = standardBands.map(({ colorHex: _colorHex, ...band }) => band);
  render(<RosterGrid roster={[createStudent("colorless", "Colorless Student", {ca1:20,ca2:20,ca3:20,examRawScore:20})]} examInputMode="raw40" gradingBands={colorlessBands} draftScores={new Map()} validationErrors={new Map()} onScoreChange={mockOnScoreChange} />);
  const grades = screen.getAllByText("A");
  expect(grades).toHaveLength(2);
  for (const grade of grades) {
    expect(grade.style.backgroundColor).toBe("rgb(51, 65, 85)");
    expect(grade.style.color).toBe("rgb(255, 255, 255)");
  }
  expect(grades.some((grade) => grade.className.includes("font-black"))).toBe(true);
});
