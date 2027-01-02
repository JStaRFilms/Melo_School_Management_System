import { describe, expect, it } from "vitest";
import { AUTH_ERROR_MESSAGES, getSignInErrorMessage } from "@school/auth";

describe("sign in error helpers", () => {

  it("normalizes Better Auth credential failures", () => {
    expect(
      getSignInErrorMessage({
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "User not found",
      })
    ).toBe(AUTH_ERROR_MESSAGES.invalidCredentials);

    expect(
      getSignInErrorMessage({
        message: "Invalid password",
      })
    ).toBe(AUTH_ERROR_MESSAGES.invalidCredentials);

    expect(
      getSignInErrorMessage({
        error: {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Invalid email or password",
        },
      })
    ).toBe(AUTH_ERROR_MESSAGES.invalidCredentials);

    expect(
      getSignInErrorMessage({
        status: 403,
        statusText: "Forbidden",
      })
    ).toBe(AUTH_ERROR_MESSAGES.invalidCredentials);

    expect(
      getSignInErrorMessage({
        status: 500,
        statusText: "Internal Server Error",
      })
    ).toBe(AUTH_ERROR_MESSAGES.invalidCredentials);
  });

});
