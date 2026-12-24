import { describe, it, expect } from "vitest";
import { STANDARD_DEFAULT_GRADING_BANDS, validateBandsClient } from "../lib/exam-helpers";
import type { GradingBandDraft } from "../lib/types";

describe("validateBandsClient", () => {
  it("returns empty error for valid bands covering 0-100", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 39, gradeLetter: "F", remark: "Fail" },
      { minScore: 40, maxScore: 49, gradeLetter: "D", remark: "Pass" },
      { minScore: 50, maxScore: 59, gradeLetter: "C", remark: "Good" },
      { minScore: 60, maxScore: 69, gradeLetter: "B", remark: "Very Good" },
      { minScore: 70, maxScore: 100, gradeLetter: "A", remark: "Excellent" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors).toHaveLength(0);
  });

  it("returns empty error when no bands provided", () => {
    const errors = validateBandsClient([]);
    expect(errors).toHaveLength(1);
    expect(errors[0].type).toBe("empty");
  });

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

  it("detects out of range values", () => {
    const bands: GradingBandDraft[] = [
      { minScore: -10, maxScore: 50, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "out_of_range")).toBe(true);
  });

  it("detects overlapping bands", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 50, gradeLetter: "A", remark: "Test" },
      { minScore: 40, maxScore: 100, gradeLetter: "B", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "overlap")).toBe(true);
  });

  it("detects gap when bands do not start at 0", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 10, maxScore: 100, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "gap")).toBe(true);
  });

  it("detects gap when bands do not end at 100", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 80, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "gap")).toBe(true);
  });

  it("detects gap between bands", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 30, gradeLetter: "F", remark: "Fail" },
      { minScore: 50, maxScore: 100, gradeLetter: "A", remark: "Excellent" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "gap")).toBe(true);
  });

  it("handles null minScore values", () => {
    const bands: GradingBandDraft[] = [
      { minScore: null, maxScore: 50, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "ordering")).toBe(true);
  });

  it("handles null maxScore values", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: null, gradeLetter: "A", remark: "Test" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "ordering")).toBe(true);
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

  it("detects duplicate score ranges across tiers", () => {
    const bands: GradingBandDraft[] = [
      { minScore: 0, maxScore: 39, gradeLetter: "F9", remark: "Unsatisfactory" },
      { minScore: 45, maxScore: 49, gradeLetter: "D7", remark: "Marginal" },
      { minScore: 45, maxScore: 49, gradeLetter: "C6", remark: "Marginal" }, // Duplicate range 45-49
      { minScore: 75, maxScore: 100, gradeLetter: "A1", remark: "Distinction" },
    ];

    const errors = validateBandsClient(bands);
    expect(errors.some((e) => e.type === "duplicate_range" && e.message.includes("45–49"))).toBe(true);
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
