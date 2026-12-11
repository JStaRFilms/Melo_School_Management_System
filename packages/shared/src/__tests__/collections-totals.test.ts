import { expect, test } from "vitest";
import { summarizeCollections } from "../collections-totals";

test("distinguishes a fully reduced balance from a balance cleared by payment", () => {
  const base = {
    classId: "class", className: "Primary 1", student: null, subtotalMinor: 10_000,
    unpaidMinor: 0, discountMinor: 0,
    fundingMinor: { family: 0, sponsor: 0, grant: 0, loan: 0, waiver: 0, legacyUnattributed: 0 },
  };
  const waived = { ...base, invoiceId: "waiver", studentId: "reduced", expectedMinor: 0, collectedMinor: 0,
    fundingMinor: { ...base.fundingMinor, waiver: 10_000 } };
  const discount = { ...base, invoiceId: "discount", studentId: "reduced", expectedMinor: 0, collectedMinor: 0, discountMinor: 10_000 };
  const paid = { ...base, invoiceId: "payment", studentId: "paid", expectedMinor: 5_000, collectedMinor: 5_000, discountMinor: 5_000,
    fundingMinor: { ...base.fundingMinor, family: 5_000 } };
  const summary = summarizeCollections([waived, paid, discount], "Exhausted", "class");
  expect(summary?.students).toMatchObject([
    { studentId: "reduced", status: "waived", collectedMinor: 0 },
    { studentId: "paid", status: "paid", collectedMinor: 5_000 },
  ]);
});
