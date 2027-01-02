import { describe, expect, it } from "vitest";
import type { GradingBand } from "../exam-recording";
import { deriveAggregatedSubjectResult } from "../subject-aggregation";

function createBand(
  minScore: number,
  maxScore: number,
  gradeLetter: string,
  remark: string
): GradingBand {
  return {
    schoolId: "school1",
    minScore,
    maxScore,
    gradeLetter,
    remark,
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user1",
  };
}

const standardBands: GradingBand[] = [
  createBand(0, 39, "F", "Fail"),
  createBand(40, 49, "D", "Pass"),
  createBand(50, 59, "C", "Good"),
  createBand(60, 69, "B", "Very Good"),
  createBand(70, 100, "A", "Excellent"),
];

describe("deriveAggregatedSubjectResult", () => {

  it("returns a pending aggregate when any component is missing", () => {
    const result = deriveAggregatedSubjectResult({
      strategy: "raw_combined_normalized",
      gradingBands: standardBands,
      components: [
        { subjectId: "home-econ", ca1: 20, ca2: 20, ca3: 10, examScore: 30, total: 80 },
        { subjectId: "agric", ca1: null, ca2: null, ca3: null, examScore: null, total: null },
      ],
    });

    expect(result.isRecorded).toBe(false);
    expect(result.ca1).toBe(0);
    expect(result.ca2).toBe(0);
    expect(result.ca3).toBe(0);
    expect(result.examScore).toBe(0);
    expect(result.total).toBe(0);
    expect(result.gradeLetter).toBe("-");
    expect(result.remark).toBe("Pending");
  });
});
