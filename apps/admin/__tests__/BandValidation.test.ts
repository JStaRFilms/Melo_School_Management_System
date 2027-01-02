import { describe, it, expect } from "vitest";
import { STANDARD_DEFAULT_GRADING_BANDS, validateBandsClient } from "../lib/exam-helpers";
import type { GradingBandDraft } from "../lib/types";

describe("validateBandsClient", () => {


  it("requires each band to have a grade letter", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 39, gradeLetter: "", remark: "Fail" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.message.includes("grade letter"))).toBe(true);
  });

  it("detects ordering violation when min > max", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 50, maxScore: 30, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "ordering")).toBe(true);
  });




  it("detects gap when bands do not end at 100", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 80, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "gap")).toBe(true);
  });




  it("detects duplicate grade letters/labels", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 39, gradeLetter: "F", remark: "Fail" },
      { minScore: 40, maxScore: 69, gradeLetter: "C", remark: "Pass" },
      { minScore: 70, maxScore: 100, gradeLetter: "C", remark: "Credit" }, // Duplicate "C"
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "duplicate_name" && e.message.includes('Duplicate grade label "C"'))).toBe(true);
    expect(errors.find((e) => e.type === "duplicate_name")?.bandIndices).toEqual([1, 2]);
  });

});

it("validates the standard bands and rejects an invalid custom hex", () => {
  expect(validateBandsClient(STANDARD_DEFAULT_GRADING_BANDS)).toEqual([]);
  expect(
    validateBandsClient(
      STANDARD_DEFAULT_GRADING_BANDS.map((b, i) =>
        i ? b : { ...b, colorHex: "blue" },
      ),
    ),
  ).not.toEqual([]);
});
