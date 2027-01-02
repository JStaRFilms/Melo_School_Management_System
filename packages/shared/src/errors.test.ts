import { describe, expect, it } from "vitest";
import { getUserFacingErrorMessage } from "./errors";

describe("getUserFacingErrorMessage", () => {

  it("extracts custom string or object from error.data on ConvexError", () => {
    const errorWithData = Object.assign(
      new Error("[CONVEX M(functions/academic/studentEnrollment:createStudent)] Server Error"),
      { data: "A student with this admission number already exists" }
    );
    expect(getUserFacingErrorMessage(errorWithData, "Fallback")).toBe(
      "A student with this admission number already exists"
    );

    const errorWithDataObj = Object.assign(
      new Error("[CONVEX M(functions/academic/studentEnrollment:createStudent)] Server Error"),
      { data: { message: "Class is full" } }
    );
    expect(getUserFacingErrorMessage(errorWithDataObj, "Fallback")).toBe("Class is full");
  });

});
