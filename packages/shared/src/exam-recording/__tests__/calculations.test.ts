import { describe, it, expect } from "vitest";
import {
  round,
  caTotal,
  examScaledScore,
  total,
  deriveGradeAndRemark,
  deriveAssessmentFields,
} from "../calculations";
import type { GradingBand } from "../types";

// Helper to create a grading band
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

// Standard grading bands for tests
const standardBands: GradingBand[] = [
  createBand(0, 39, "F", "Fail"),
  createBand(40, 49, "D", "Pass"),
  createBand(50, 59, "C", "Good"),
  createBand(60, 69, "B", "Very Good"),
  createBand(70, 100, "A", "Excellent"),
];

describe("round", () => {
  it("should round to 2 decimal places", () => {
    expect(round(33.333, 2)).toBe(33.33);
    expect(round(33.335, 2)).toBe(33.34);
    expect(round(33.334, 2)).toBe(33.33);
  });

});

describe("examScaledScore", () => {
  describe("raw40 mode", () => {
    it("should return raw score as-is", () => {
      expect(examScaledScore(35, "raw40")).toBe(35);
      expect(examScaledScore(40, "raw40")).toBe(40);
      expect(examScaledScore(0, "raw40")).toBe(0);
    });
  });

  describe("raw60_scaled_to_40 mode", () => {
    it("should scale 60-point score to 40-point", () => {
      expect(examScaledScore(30, "raw60_scaled_to_40")).toBe(20.0);
      expect(examScaledScore(45, "raw60_scaled_to_40")).toBe(30.0);
      expect(examScaledScore(60, "raw60_scaled_to_40")).toBe(40.0);
      expect(examScaledScore(0, "raw60_scaled_to_40")).toBe(0);
    });

  });
});

describe("deriveGradeAndRemark", () => {

  it("should handle boundary values", () => {
    // Exact boundary
    expect(deriveGradeAndRemark(40, standardBands)).toEqual({
      gradeLetter: "D",
      remark: "Pass",
    });
    expect(deriveGradeAndRemark(39, standardBands)).toEqual({
      gradeLetter: "F",
      remark: "Fail",
    });
    expect(deriveGradeAndRemark(70, standardBands)).toEqual({
      gradeLetter: "A",
      remark: "Excellent",
    });
  });

});

describe("deriveAssessmentFields", () => {
  it("should derive all fields for raw40 mode", () => {
    const result = deriveAssessmentFields(15, 18, 12, 35, "raw40", standardBands);

    expect(result.caTotal).toBe(45);
    expect(result.examScaledScore).toBe(35);
    expect(result.total).toBe(80);
    expect(result.gradeLetter).toBe("A");
    expect(result.remark).toBe("Excellent");
  });

});
