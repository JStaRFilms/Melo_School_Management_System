import { describe, expect, it } from "vitest";

import { calculateBatchPrintScale } from "../components/ReportCardBatchPrintStackV2";

describe("batch report-card page fitting", () => {

  it("fits a 100-student batch independently without cumulative drift", () => {
    const contentHeights = Array.from(
      { length: 100 },
      (_, index) => 980 + (index % 5) * 70
    );
    const scales = contentHeights.map(calculateBatchPrintScale);

    expect(scales[0]).toBe(scales[5]);
    expect(scales[4]).toBe(scales[99]);
    scales.forEach((scale, index) => {
      expect(scale).toBe(calculateBatchPrintScale(contentHeights[index]));
      expect(scale).toBeGreaterThan(0);
      expect(scale).toBeLessThanOrEqual(1);
    });
  });

});
