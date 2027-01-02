import { describe, expect, it } from "vitest";
import { jaroWinkler, computeNameSimilarity, evaluateClash, generateFamilyClusterKey } from "../deduplicationEngine";

describe("deduplicationEngine", () => {
  describe("jaroWinkler", () => {
    it("returns 1.0 for identical strings", () => {
      expect(jaroWinkler("Babatunde", "Babatunde")).toBe(1.0);
    });

  });

  describe("computeNameSimilarity", () => {
    it("handles nickname / prefix variations like 'Tunde Adeyemi' and 'Babatunde Adeyemi'", () => {
      const score = computeNameSimilarity(
        { firstName: "Tunde", lastName: "Adeyemi" },
        { firstName: "Babatunde", lastName: "Adeyemi" }
      );
      expect(score).toBeGreaterThan(0.8);
    });

  });

  describe("evaluateClash", () => {

    it.each([
      { name: "Zainab Adeyemi", firstName: "", lastName: "" },
      { firstName: "Zainab", lastName: "Adeyemi" },
      { name: "", firstName: "", lastName: "" },
      { name: "Amina", firstName: "", lastName: "" },
      { firstName: "Amina Adeyemi", lastName: "" },
    ])("rejects full-name sibling, nameless and incomplete evidence against $name $firstName", (other) => {
      const common = { className: "JSS 1A", guardianPhone: "08031234567", gender: "Female" };
      expect(evaluateClash(
        { ...common, name: "Amina Adeyemi", firstName: "", lastName: "" },
        { ...common, ...other },
      )).toMatchObject({ isWarning: false, isClash: false });
    });

    it("preserves exact admission collisions for nameless records", () => {
      const record = { name: "", firstName: "", lastName: "", admissionNumber: "SCH/2026/001" };
      expect(evaluateClash(record, record)).toMatchObject({ isClash: true, isWarning: true, confidence: 100 });
    });

  });

  describe("generateFamilyClusterKey", () => {
    it("generates deterministic key for identical normalized phones", () => {
      const key1 = generateFamilyClusterKey("08031234567");
      const key2 = generateFamilyClusterKey("+234 803 123 4567");
      expect(key1).toBe("fam_2348031234567");
      expect(key1).toBe(key2);
    });

  });
});
