import { describe, expect, it } from "vitest";
import { formatMoneyMajor, formatMoneyMinor } from "../format";

describe("shared format primitives (consolidation P19)", () => {

  it("keeps the minor-unit trap explicit", () => {
    // 50000 kobo is 500 naira: Minor and Major disagree by 100x by design.
    expect(formatMoneyMinor(50000, "NGN")).toContain("500");
    expect(formatMoneyMinor(50000, "NGN")).not.toBe(formatMoneyMajor(50000, "NGN"));
    expect(formatMoneyMinor(0, "NGN")).toContain("0");
  });

});
