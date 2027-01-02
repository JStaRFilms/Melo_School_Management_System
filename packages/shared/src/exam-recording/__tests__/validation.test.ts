import { describe, it, expect } from "vitest";
import { validateScoreRanges, validateGradingBands } from "../validation";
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

describe("validateScoreRanges", () => {
  describe("raw40 mode", () => {
    it("should pass for valid scores", () => {
      const errors = validateScoreRanges(15, 18, 12, 35, "raw40");
      expect(errors).toHaveLength(0);
    });

    it("should pass for boundary scores", () => {
      const errors = validateScoreRanges(0, 20, 20, 40, "raw40");
      expect(errors).toHaveLength(0);
    });

    it("should collect multiple errors", () => {
      const errors = validateScoreRanges(25, -5, 21, 45, "raw40");
      expect(errors).toHaveLength(4);
    });
  });

  describe("raw60_scaled_to_40 mode", () => {
    it("should pass for valid scores", () => {
      const errors = validateScoreRanges(20, 20, 20, 60, "raw60_scaled_to_40");
      expect(errors).toHaveLength(0);
    });

    it("should fail for exam score out of range in raw60 mode", () => {
      const errors = validateScoreRanges(10, 10, 10, 65, "raw60_scaled_to_40");
      expect(errors).toContainEqual({
        field: "examRawScore",
        message: "Exam score must be between 0 and 60",
      });
    });
  });
});

describe("validateGradingBands", () => {

  it("should fail when duplicate grade letters/labels exist", () => {
    const bands = [
      createBand(0, 39, "F", "Fail"),
      createBand(40, 69, "C", "Pass"),
      createBand(70, 100, "C", "Credit"), // Duplicate "C"
    ];
    const errors = validateGradingBands(bands);
    expect(errors.some((e) => e.message.includes('Duplicate grade label "C"'))).toBe(true);
  });

  it("should fail when bands don't end at 100", () => {
    const bands = [
      createBand(0, 90, "A", "Excellent"),
    ];
    const errors = validateGradingBands(bands);
    expect(errors).toContainEqual({
      field: "record",
      message: "Grading bands must end at 100",
    });
  });

});
