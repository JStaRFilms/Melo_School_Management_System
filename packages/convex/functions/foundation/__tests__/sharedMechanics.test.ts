import { describe, expect, it } from "vitest";
import { assertBoundedRows } from "../boundedRead";

describe("foundation shared mechanics (consolidation P13)", () => {

  it("bounds row lists or throws the caller error", () => {
    expect(assertBoundedRows([1, 2], 100, () => {
      throw new Error("over");
    })).toEqual([1, 2]);
    expect(() =>
      assertBoundedRows(new Array(101).fill(0), 100, () => {
        throw new Error("over limit");
      }),
    ).toThrow("over limit");
  });
});
