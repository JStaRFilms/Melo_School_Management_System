import { describe, expect, it } from "vitest";
import { parseSelectionParams } from "../examSelection";

describe("exam selection params (consolidation P21)", () => {

  it("round-trips parse and build", () => {
    expect(parseSelectionParams("sessionId=s&termId=t&classId=c&subjectId=j")).toEqual({
      sessionId: "s",
      termId: "t",
      classId: "c",
      subjectId: "j",
    });
    expect(parseSelectionParams("")).toEqual({
      sessionId: null,
      termId: null,
      classId: null,
      subjectId: null,
    });
  });

});
