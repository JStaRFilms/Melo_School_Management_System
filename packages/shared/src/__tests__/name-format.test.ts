import { describe, expect, it } from "vitest";
import { isValidEmailAddress, normalizeHumanName } from "../name-format";

describe("normalizeHumanName", () => {

  it("preserves short uppercase acronyms and alnum tokens", () => {
    expect(normalizeHumanName("JSS 1A")).toBe("JSS 1A");
    expect(normalizeHumanName("ICT")).toBe("ICT");
    expect(normalizeHumanName("SS1")).toBe("SS1");
  });

  it("uppercases the first letter after a digit boundary", () => {
    expect(normalizeHumanName("class 1a")).toBe("Class 1A");
  });

});

describe("cleanPhoneInput and isValidPhoneNumber", () => {

  it("validates email addresses strictly", () => {
    expect(isValidEmailAddress("")).toBe(true);
    expect(isValidEmailAddress("parent@example.com")).toBe(true);
    expect(isValidEmailAddress("u.danjuma@yahoo.com")).toBe(true);
    expect(isValidEmailAddress("invalid-email")).toBe(false);
    expect(isValidEmailAddress("+2348021234567")).toBe(false);
  });
});
