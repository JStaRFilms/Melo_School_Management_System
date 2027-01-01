import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, expect, it, vi } from "vitest";
import type { TemplateImportProposal } from "@school/convex/functions/academic/instructionTemplateImportContract";
import InstructionTemplateStudioPage from "../app/academic/knowledge/templates/page";

const mocks = vi.hoisted(() => ({ analyze: vi.fn(), save: vi.fn(), schoolId: "school-b" }));
vi.mock("@/useActiveBranch", () => ({ useActiveBranch: () => ({ activeBranchId: mocks.schoolId }) }));
vi.mock("@school/shared/drafts", () => ({ useDirtyForm: vi.fn() }));
vi.mock("convex/react", () => ({
  useAction: (reference: Parameters<typeof getFunctionName>[0]) => {
    expect(getFunctionName(reference)).toBe("functions/academic/instructionTemplateImportActions:analyze");
    return mocks.analyze;
  },
  useMutation: (name: string) => {
    expect(name).toBe("functions/academic/lessonKnowledgeTemplates:saveInstructionTemplate");
    return mocks.save;
  },
  useQuery: (name: string) => catalog[name],
}));
const catalog: Record<string, unknown> = {
  "functions/academic/academicSetup:listSubjects": [{ _id: "math", name: "Mathematics", code: "MTH" }],
  "functions/academic/academicSetup:listClassOptions": [{ _id: "class", name: "JSS 2 A", gradeName: "JSS 2" }],
  "functions/academic/lessonKnowledgeTemplates:listInstructionTemplates": { templates: [], summary: { total: 0, active: 0, defaultCount: 0, inactive: 0 } },
};
const proposal: TemplateImportProposal = {
  suggestedTitle: "School lesson format", outputType: "lesson_plan", suggestedApplicability: { subject: "MTH", level: "JSS 2" },
  objectiveMinimums: { minimumObjectives: 2, minimumSourceMaterials: 0, minimumSections: 1 },
  sections: [{ id: "intro", label: "Introduction", required: true, minimumWordCount: 20, guidance: "Review prior learning", formatHint: "paragraph" }],
  confidence: 0.6, warnings: ["Check whether the introduction should be required."], unmappedNotes: ["The format includes a signature box."],
};

beforeEach(() => {
  mocks.schoolId = "school-b";
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.analyze.mockReset().mockResolvedValue(proposal);
  mocks.save.mockReset().mockResolvedValue("saved-template");
});

function openImport() {
  const options = within(screen.getByRole("group", { name: "Template options" }));
  expect(options.getByRole("button", { name: "Use Melo Template" })).toBeVisible();
  expect(options.getByRole("button", { name: "Start From Scratch" })).toBeVisible();
  fireEvent.click(options.getByRole("button", { name: "Import Existing Format" }));
  return within(screen.getByRole("dialog", { name: "Import Existing Format" }));
}

function choosePdf(dialog: ReturnType<typeof within>) {
  const file = new File(["%PDF-"], "format.PDF", { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d).buffer });
  fireEvent.change(dialog.getByLabelText("Template file"), { target: { files: [file] } });
  fireEvent.click(dialog.getByRole("button", { name: "Read document" }));
}

it("opens an inactive review draft and saves only the administrator’s edited version through the existing mutation", async () => {
  render(<InstructionTemplateStudioPage />);
  choosePdf(openImport());
  await waitFor(() => expect(screen.getAllByRole("heading", { name: "Review imported draft" }).length).toBeGreaterThan(0));
  expect(mocks.analyze).toHaveBeenCalledWith({ schoolId: "school-b", extension: "pdf", mime: "application/pdf", bytes: expect.any(ArrayBuffer) });
  expect(mocks.save).not.toHaveBeenCalled();
  expect(screen.getAllByText(/Nothing has been saved yet/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(proposal.warnings[0]).length).toBeGreaterThan(0);
  expect(screen.getAllByText(proposal.unmappedNotes[0]).length).toBeGreaterThan(0);
  expect(screen.getAllByDisplayValue("Introduction").length).toBeGreaterThan(0);
  fireEvent.change(screen.getAllByRole("combobox", { name: "Template type" })[0], { target: { value: "student_note" } });
  fireEvent.change(screen.getAllByDisplayValue(proposal.suggestedTitle)[0], { target: { value: "Reviewed format" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save template" })[0]);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    schoolId: "school-b", title: "Reviewed format", templateId: null, isActive: false, outputType: "student_note", subjectId: "math", level: "JSS 2",
    templateScope: "subject_and_level", sourcePresetId: null, objectiveMinimums: proposal.objectiveMinimums,
    sectionDefinitions: proposal.sections,
  })));
  expect(mocks.save).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Review imported draft" })).not.toBeInTheDocument());
});

it("discards a proposed draft without saving and ignores a result after the dialog is closed", async () => {
  render(<InstructionTemplateStudioPage />);
  choosePdf(openImport());
  await waitFor(() => expect(screen.getAllByDisplayValue(proposal.suggestedTitle).length).toBeGreaterThan(0));
  fireEvent.click(screen.getAllByRole("button", { name: "Discard" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Discard and continue" }));
  expect(screen.queryByDisplayValue(proposal.suggestedTitle)).not.toBeInTheDocument();

  const pending = Promise.withResolvers<TemplateImportProposal>();
  mocks.analyze.mockReturnValueOnce(pending.promise);
  const dialog = openImport();
  choosePdf(dialog);
  await waitFor(() => expect(dialog.getByRole("status")).toHaveTextContent("Sending and reading document structure"));
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await act(async () => { pending.resolve(proposal); });
  expect(screen.queryByDisplayValue(proposal.suggestedTitle)).not.toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("explains why a scan cannot be imported and still offers a blank draft", async () => {
  mocks.analyze.mockRejectedValueOnce(new ConvexError({ code: "unreadable_pdf", message: "Internal parser details" }));
  render(<InstructionTemplateStudioPage />);
  const dialog = openImport();
  choosePdf(dialog);
  expect(await dialog.findByRole("alert")).toHaveTextContent(/scan.*selectable text/);
  expect(dialog.queryByText(/Internal parser details/)).not.toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Try again" })).toBeEnabled();
  fireEvent.click(dialog.getByRole("button", { name: "Start From Scratch" }));
  expect(screen.queryByRole("dialog", { name: "Import Existing Format" })).not.toBeInTheDocument();
  expect(screen.getAllByPlaceholderText("e.g. Term 2 Math Lesson Plan")[0]).toHaveValue("");
  expect(mocks.save).not.toHaveBeenCalled();
});
