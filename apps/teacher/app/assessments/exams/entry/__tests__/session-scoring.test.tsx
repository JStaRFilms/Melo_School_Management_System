import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { validateField } from "@/lib/exam-helpers";
import { RosterGrid } from "../components/RosterGrid";
import { scoreRowPolicy } from "@school/shared/exam-recording";

const policy = { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 };
describe("session score entry", () => {
  it("uses each legacy row's recorded raw maximum instead of today's school mode", () => {
    const roster = [{ studentId: "student1", studentName: "Ada Doe", assessmentRecord: { examRawMaxSnapshot: 60, ca1: 20, ca2: 20, ca3: 20, examRawScore: 60 } } as never];
    const { container } = render(<RosterGrid roster={roster} examInputMode="raw40" gradingBands={[]} draftScores={new Map()} validationErrors={new Map()} onScoreChange={() => {}} />);
    expect(container.querySelector<HTMLInputElement>("#mobile-student1-exam")?.max).toBe("60");
    expect(screen.getAllByText("40.00").length).toBeGreaterThan(0);
    expect(validateField("examRawScore", 59, "raw60_scaled_to_40")).toBeNull();
  });
  it("uses the current policy for a versioned saved row", () => {
    const record = { examRawMaxSnapshot: 40, sessionScoringPolicyVersion: 1, ca1: 20, ca2: 20, ca3: 10, examRawScore: 40 };
    const roster = [{ studentId: "student1", studentName: "Ada Doe", assessmentRecord: record }] as never;
    const { container } = render(<RosterGrid roster={roster} examInputMode="raw40" policy={policy} gradingBands={[]} draftScores={new Map()} validationErrors={new Map()} onScoreChange={() => {}} />);
    expect(container.querySelector<HTMLInputElement>("#mobile-student1-exam")?.max).toBe("80");
    expect(container.querySelector("thead th:nth-child(5)")?.textContent).toBe("Exam /80");
    expect(validateField("examRawScore", 80, "raw40", scoreRowPolicy("raw40", policy, record))).toBeNull();
  });
});
