import { ConvexError } from "convex/values";

export function isUnexpectedHttpActionError(error: unknown): boolean {
  // A malformed ID from an HTTP header or body can fail Convex's argument
  // validator before the callee can return or throw its usual domain rejection.
  return !(error instanceof ConvexError) &&
    !(error instanceof Error && error.message.includes("ArgumentValidationError:"));
}
