import { describe, expect, it } from "vitest";
import { normalizePhoneNumber } from "../phoneNormalizer";

describe("phoneNormalizer", () => {
  it("normalizes standard Nigerian 11-digit local phone starting with 0", () => {
    expect(normalizePhoneNumber("08031234567")).toBe("+2348031234567");
    expect(normalizePhoneNumber("07012345678")).toBe("+2347012345678");
    expect(normalizePhoneNumber("09087654321")).toBe("+2349087654321");
  });

  it("normalizes Nigerian phone with spaces, dashes, or +234", () => {
    expect(normalizePhoneNumber("+234 803 123 4567")).toBe("+2348031234567");
    expect(normalizePhoneNumber("2348031234567")).toBe("+2348031234567");
    expect(normalizePhoneNumber("080-3123-4567")).toBe("+2348031234567");
  });

});
