import { describe, expect, it } from "vitest";
import { isBillableStudent } from "./commercialContract";

const studentUser = { role: "student" };

describe("isBillableStudent", () => {
  it("includes explicit and legacy active enrollments", () => {
    expect(isBillableStudent({ enrollmentStatus: "active" }, studentUser)).toBe(true);
    expect(isBillableStudent({}, studentUser)).toBe(true);
  });

  it.each(["graduated", "withdrawn", "suspended", "transferred_out"])("excludes %s enrollments", (enrollmentStatus) => {
    expect(isBillableStudent({ enrollmentStatus }, studentUser)).toBe(false);
  });

  it("excludes archived students and archived, missing or non-student accounts", () => {
    expect(isBillableStudent({ isArchived: true }, studentUser)).toBe(false);
    expect(isBillableStudent({}, { ...studentUser, isArchived: true })).toBe(false);
    expect(isBillableStudent({}, null)).toBe(false);
    expect(isBillableStudent({}, { role: "parent" })).toBe(false);
  });
});
