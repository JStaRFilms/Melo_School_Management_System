import { describe, expect, it } from "vitest";

import { deriveCumulativeAnnualResult } from "../cumulative-results";
import type { GradingBand } from "../exam-recording";

const gradingBands: GradingBand[] = [
  {
    schoolId: "school-1",
    minScore: 0,
    maxScore: 39,
    gradeLetter: "F",
    remark: "Fail",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user-1",
  },
  {
    schoolId: "school-1",
    minScore: 40,
    maxScore: 59,
    gradeLetter: "C",
    remark: "Credit",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user-1",
  },
  {
    schoolId: "school-1",
    minScore: 60,
    maxScore: 69,
    gradeLetter: "B",
    remark: "Very Good",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user-1",
  },
  {
    schoolId: "school-1",
    minScore: 70,
    maxScore: 100,
    gradeLetter: "A",
    remark: "Excellent",
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: "user-1",
  },
];

describe("cumulative results helpers", () => {

  it("rejects non-finite final total overrides", () => {
    expect(() =>
      deriveCumulativeAnnualResult({
        totals: { first: 70, second: 70, current: 70 },
        finalTotalOverride: Number.NaN,
        gradingBands,
      })
    ).toThrow("Final total override must be finite");
  });

  it("uses an explicit final total while preserving the computed average", () => {
    const result = deriveCumulativeAnnualResult({
      totals: {
        first: null,
        second: 68,
        current: 74.3,
      },
      includedTerms: ["second", "current"],
      finalTotalOverride: 70,
      gradingBands,
    });

    expect(result).toMatchObject({
      annualAverage: 70,
      computedAverage: 71.15,
      divisor: 2,
      gradeLetter: "A",
      isComplete: true,
    });
  });
});
