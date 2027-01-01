import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { InteractiveSheetEditor } from "../app/assessments/setup/report-card-bundles/components/InteractiveSheetEditor";
import {
  STARTER_BUNDLE_PRESETS,
  createBundleDraftFromPreset,
  createEmptyBundleDraft,
  createEmptySection,
  createSectionDraftFromPreset,
  createSectionDraftsFromPreset,
  validateBundleDraft,
} from "../app/assessments/setup/report-card-bundles/utils";
import type { BundleDraft, ScaleTemplateRecord } from "../app/assessments/setup/report-card-bundles/types";

const mockScaleTemplates: ScaleTemplateRecord[] = [
  {
    _id: "scale_1",
    name: "5-Point Scale",
    description: "Standard scale",
    options: [
      { id: "5", label: "Excellent", shortLabel: "5", order: 0 },
      { id: "4", label: "Very Good", shortLabel: "4", order: 1 },
      { id: "3", label: "Good", shortLabel: "3", order: 2 },
      { id: "2", label: "Fair", shortLabel: "2", order: 3 },
      { id: "1", label: "Poor", shortLabel: "1", order: 4 },
    ],
    updatedAt: 1000,
  },
];

describe("Report Card Add-on Multi-Preset Bundles", () => {
  it("shows an unavailable scale instead of preview ratings and lets an admin select the only local scale", () => {
    const preset = STARTER_BUNDLE_PRESETS.find((entry) => entry.name === "Psychomotor & Practical Skills");
    if (!preset) throw new Error("Missing psychomotor preset");
    const initial = createBundleDraftFromPreset(preset, "other_branch_scale");
    const section = initial.sections[0];
    for (const field of section.fields) field.id = field.key;
    const fieldIds = section.fields.map((field) => field.id).join(",");

    function Editor() {
      const [draft, setDraft] = useState(initial);
      return (
        <>
          <InteractiveSheetEditor draft={draft} onChange={setDraft} scaleTemplates={mockScaleTemplates} />
          <output aria-label="Saved field IDs">{draft.sections[0].fields.map((field) => field.id).join(",")}</output>
        </>
      );
    }

    render(<Editor />);
    const picker = screen.getByRole("combobox", { name: `Evaluation scale for ${section.label}` });
    const table = screen.getByRole("table");
    expect(picker).toHaveValue("");
    expect(screen.getByText(/no rating scale available in this branch/)).toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: /Excellent/ })).not.toBeInTheDocument();

    fireEvent.change(picker, { target: { value: "scale_1" } });
    expect(picker).toHaveValue("scale_1");
    expect(within(table).getByRole("columnheader", { name: /Excellent/ })).toBeInTheDocument();
    expect(screen.queryByText(/no rating scale available in this branch/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Saved field IDs")).toHaveTextContent(fieldIds);
  });

  it("creates section drafts with unique keys from presets", () => {
    const preset = STARTER_BUNDLE_PRESETS[0];
    const section1 = createSectionDraftFromPreset(preset, "scale_1");
    const section2 = createSectionDraftFromPreset(preset, "scale_1");

    expect(section1.key).not.toEqual(section2.key);
    expect(section1.label).toBe("Affective Development");
    expect(section1.fields.length).toBeGreaterThan(0);
    expect(section1.fields[0].key).not.toEqual(section2.fields[0].key);
    expect(section1.fields[0].scaleTemplateId).toBe("scale_1");
  });


});
