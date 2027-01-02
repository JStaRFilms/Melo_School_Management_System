import { describe, expect, it } from "vitest";
import { createConvexJwtPayload } from "./betterAuth";

describe("Convex JWT payload", () => {

  it("accepts the serialized session dates returned by the Convex auth adapter", () => {
    const timestamp = Date.parse("2026-09-14T06:00:00.000Z");
    expect(createConvexJwtPayload({ user: {}, session: { createdAt: "2026-09-14T06:00:00.000Z" } })).toEqual({ authenticatedAt: timestamp });
    expect(createConvexJwtPayload({ user: {}, session: { createdAt: timestamp } })).toEqual({ authenticatedAt: timestamp });
  });

});
