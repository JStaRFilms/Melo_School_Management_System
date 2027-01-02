import { describe, expect, it } from "vitest";
import { calculateDynamicTermSchedule } from "../academic-timeline";

describe("academic-timeline", () => {

  it("handles custom edited session dates without overflowing bounds", () => {
    // Custom user session: 2026-10-01 to 2027-06-30
    const start = new Date(2026, 9, 1, 12, 0, 0).getTime();
    const end = new Date(2027, 5, 30, 12, 0, 0).getTime();

    const terms = calculateDynamicTermSchedule(start, end);

    expect(terms[0].startDate).toBe(start);
    expect(terms[2].endDate).toBe(end);

    for (const term of terms) {
      expect(term.startDate).toBeGreaterThanOrEqual(start);
      expect(term.endDate).toBeLessThanOrEqual(end);
      expect(term.endDate).toBeGreaterThan(term.startDate);
    }
  });

});
