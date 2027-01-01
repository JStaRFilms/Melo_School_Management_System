import { describe, expect, it } from "vitest";
import { DEMO_ACCOUNTS, DEMO_RESET_CONFIRMATION, scoreFor } from "../demoData";

describe("full demo-school definitions", () => {

  it("keeps the documented deterministic login compatibility and reset phrase", () => {
    expect(DEMO_ACCOUNTS.admin.email).toBe("admin@demo-academy.school");
    expect(DEMO_ACCOUNTS.teacher.email).toBe("teacher@demo-academy.school");
    expect(DEMO_ACCOUNTS.portal.email).toBe("parent@demo-academy.school");
    expect(DEMO_RESET_CONFIRMATION).toBe("RESET demo-school");
  });

  it("produces bounded, repeatable assessment score components", () => {
    expect(scoreFor(4, 2, 1)).toEqual(scoreFor(4, 2, 1));
    for (const studentIndex of [0, 17, 35]) {
      const score = scoreFor(studentIndex, 6, 2);
      expect(score.ca1).toBeGreaterThanOrEqual(10);
      expect(score.ca2).toBeLessThanOrEqual(19);
      expect(score.ca3).toBeLessThanOrEqual(19);
      expect(score.examRawScore).toBeGreaterThanOrEqual(0);
      expect(score.examRawScore).toBeLessThanOrEqual(40);
      expect(score.total).toBe(score.ca1 + score.ca2 + score.ca3 + score.examRawScore);
    }
  });
});
