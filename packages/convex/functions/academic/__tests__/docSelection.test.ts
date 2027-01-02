import { describe, expect, it } from "vitest";
import { pickMostRecentDoc } from "../docSelection";

describe("pickMostRecentDoc", () => {

  it("prefers updatedAt over createdAt", () => {
    const older = { updatedAt: 100, createdAt: 500 };
    const newer = { updatedAt: 200, createdAt: 1 };
    expect(pickMostRecentDoc([older, newer])).toBe(newer);
    expect(pickMostRecentDoc([newer, older])).toBe(newer);
  });

  it("picks the latest across an unordered list", () => {
    const docs = [
      { updatedAt: 30 },
      { updatedAt: 10 },
      { updatedAt: 50 },
      { updatedAt: 40 },
    ];
    expect(pickMostRecentDoc(docs)).toBe(docs[2]);
  });
});
