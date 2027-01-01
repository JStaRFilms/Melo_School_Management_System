import { describe, expect, it } from "vitest";
import { SESSION_SCORING_PRESETS, validateScoresForPolicy, validateSessionScoringPolicy } from "../index";

describe("session scoring policies", () => {
  it("rejects invalid settings and nonfinite or over-limit scores", () => {
    const policy = SESSION_SCORING_PRESETS[2];
    expect(validateSessionScoringPolicy({ ...policy, examRawMax: 0 })).not.toEqual([]);
    expect(validateSessionScoringPolicy({ ...policy, ca3Max: 11 })).not.toEqual([]);
    expect(validateScoresForPolicy({ ca1: 0, ca2: NaN, ca3: 11, examRawScore: 51 }, policy)
      .map(e => e.field)).toEqual(["ca2", "ca3", "examRawScore"]);
  });
});
