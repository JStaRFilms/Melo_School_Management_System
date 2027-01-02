import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClashResolutionModal, type StagedRecordItem } from "../Modals/ClashResolutionModal";
import { buildMigrationPrompt } from "../DataMigrationWorkbench";

describe("buildMigrationPrompt", () => {
  it("uses the live school catalogue and forbids invented records", () => {
    const prompt = buildMigrationPrompt({
      schoolName: "Greenwood Academy",
      classes: [{ name: "JSS 1A", level: "JSS 1" }],
      subjects: ["Mathematics"],
      sessions: [{ name: "2026/2027", terms: ["First Term"] }],
    });

    expect(prompt).toContain("Do not generate sample or random data");
    expect(prompt).toContain("JSS 1A (level: JSS 1)");
    expect(prompt).toContain("underlying class name exactly");
    expect(prompt).toContain("never invent an admission ID");
    expect(prompt).toContain("Mathematics");
    expect(prompt).toContain("2026/2027: First Term");
  });
});

const importedRecord: StagedRecordItem = {
  _id: "imported",
  rowNumber: 7,
  parsedData: {
    firstName: "Hauwa",
    middleName: "Ayo",
    lastName: "Ibrahim",
    gender: "Female",
    className: "Secondary 3",
    guardianPhone: "+234800000105",
  },
  clashConfidence: 59,
  clashReason: 'Staged duplicate (Row #4): Same class: "Secondary 3"',
  isResolved: false,
};

describe("ClashResolutionModal", () => {
  it("shows the actual staged candidate and does not offer an existing-student merge", () => {
    const candidateRecord: StagedRecordItem = {
      _id: "candidate",
      rowNumber: 4,
      parsedData: {
        firstName: "Damilola",
        middleName: "Chukwu",
        lastName: "Bello",
        gender: "Male",
        className: "Secondary 3",
        guardianPhone: "+234800000102",
      },
      isResolved: false,
    };

    const html = renderToStaticMarkup(
      <ClashResolutionModal
        record={importedRecord}
        candidateRecord={candidateRecord}
        onClose={vi.fn()}
        onResolve={vi.fn()}
      />,
    );

    expect(html).toContain("Matched Row #4");
    expect(html).toContain("Damilola Chukwu Bello");
    expect(html).toContain("+234800000102");
    expect(html).not.toContain("Database Match");
    expect(html).not.toContain("Merge with Existing");
  });

});
