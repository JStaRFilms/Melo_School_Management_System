import { describe, expect, it } from "vitest";
import {
  resolveAssessmentEditingState,
  type AssessmentEditingPolicy,
} from "..";

const basePolicy: AssessmentEditingPolicy = {
  schoolId: "school_1",
  sessionId: "session_1",
  termId: "term_1",
  editingWindowEnabled: true,
  editingWindowStartsAt: 1_000,
  editingWindowEndsAt: 2_000,
  finalizationEnabled: true,
  finalizeAt: 2_500,
  createdAt: 500,
  updatedAt: 500,
  updatedBy: "user_1",
};

describe("resolveAssessmentEditingState", () => {

  it("reports window_closed when the editing window ends without finalization", () => {
    const state = resolveAssessmentEditingState(
      { ...basePolicy, finalizationEnabled: false, finalizeAt: null },
      2_100
    );

    expect(state.canEdit).toBe(false);
    expect(state.lockReason).toBe("window_closed");
    expect(state.isFinalized).toBe(false);
  });

  it("prioritizes finalization over window status", () => {
    const state = resolveAssessmentEditingState(basePolicy, 2_700);

    expect(state.canEdit).toBe(false);
    expect(state.lockReason).toBe("finalized");
    expect(state.isFinalized).toBe(true);
  });
});
