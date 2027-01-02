import { describe, expect, it } from "vitest";
import { buildApplicationLinkV1 } from "../admissions-foundation";

describe("ApplicationLinkV1", () => {

  it("rejects origins and route identifiers that could create an unsafe link", () => {
    expect(() =>
      buildApplicationLinkV1({
        applicationOrigin: "https://user:secret@apply.example.test",
        schoolSlug: "north-star-school",
        availability: "open",
      })
    ).toThrow("bare origin");
    expect(() =>
      buildApplicationLinkV1({
        applicationOrigin: "https://apply.example.test",
        schoolSlug: "../../private",
        availability: "open",
      })
    ).toThrow("URL-safe slug");
  });
});
