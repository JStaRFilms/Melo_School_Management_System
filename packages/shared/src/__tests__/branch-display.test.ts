import { expect, it } from "vitest";
import { formatBranchName } from "../branch-display";

it("uses a branch label first and a slug only for exact duplicate names", () => {
  const hq = { name: "Olive Crest Academy", slug: "olive-hq", branchLabel: " Main campus " };
  const second = { name: hq.name, slug: "olive-lekki", branchLabel: " " };
  const independent = { name: "Olive Crest Academy Annex", slug: "olive-annex" };
  const branches = [hq, second, independent];
  expect(formatBranchName(hq, branches)).toBe("Olive Crest Academy — Main campus");
  expect(formatBranchName(second, branches)).toBe("Olive Crest Academy (olive-lekki)");
  expect(formatBranchName(independent, branches)).toBe(independent.name);
  expect(formatBranchName(second, [second, independent])).toBe(second.name);
});
