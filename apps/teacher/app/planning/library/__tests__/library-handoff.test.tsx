import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeacherLibraryMaterial, TeacherLibraryResponse } from "@/features/planning-library/types";
import TeacherLibraryPage from "../page";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));
vi.mock("@/lib/AuthProvider", () => ({ useAuth: () => ({ session: null, workspaceAccess: null }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/planning/library",
  useSearchParams: () => mocks.searchParams,
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({}),
  useMutation: (name: string) => name.endsWith(":updateTeacherKnowledgeMaterialDetails") ? mocks.save : vi.fn(),
  useQuery: (name: string, args: { materialId?: string } | "skip") => {
    if (name.endsWith(":listTeacherKnowledgeLibraryMaterials")) return catalogue;
    if (name.endsWith(":getTeacherAssignableClasses")) return [{ _id: "class1", name: "JSS 1" }];
    if (name.endsWith(":getTeacherKnowledgeMaterialSourceProof") && args !== "skip") return {
      materialId: args.materialId,
      sourceProof: {
        originalFileState: "available",
        originalFileUrl: "https://example.test/worksheet.pdf",
        originalFileContentType: "application/pdf",
        extractedTextPreview: "Find the missing number.",
        extractedTextChunkCount: 1,
      },
    };
    return undefined;
  },
}));

const material: TeacherLibraryMaterial = {
  _id: "material-1", title: "Algebra worksheet", description: "Practice solving equations",
  ownerUserId: "teacher-1", ownerName: "Example Teacher", ownerRole: "teacher", sourceType: "file_upload",
  visibility: "private_owner", reviewStatus: "draft", processingStatus: "ready", searchStatus: "indexed",
  subjectId: "math", subjectName: "Mathematics", subjectCode: "MTH", level: "JSS 1",
  topicLabel: "Algebra", topicId: null, topicTitle: null, labelSuggestions: [], chunkCount: 1,
  externalUrl: null, indexedAt: 0, ingestionErrorMessage: null, selectedPageRanges: null,
  selectedPageNumbers: null, pdfPageCount: 1, sourceFileMode: "original", sourcePdfPageCount: 1,
  createdAt: 0, updatedAt: 0, isOwnedByMe: true, canEdit: true, canPublish: false, canSelectAsSource: true,
};
let catalogue: TeacherLibraryResponse;
let desktop: boolean;
const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);

beforeEach(() => {
  desktop = false;
  mocks.save.mockReset();
  mocks.replace.mockReset();
  mocks.searchParams = new URLSearchParams();
  catalogue = {
    materials: [material, { ...material, _id: "material-2", title: "Staff handout", canEdit: false }],
    summary: { loaded: 2, privateOwner: 1, staffVisible: 1, readyToSelect: 2, publishable: 0, needsAttention: 0 },
  };
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: desktop })));
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  Object.defineProperties(HTMLDialogElement.prototype, dialogMethods);
  vi.unstubAllGlobals();
});

describe("teacher library material handoff", () => {
  it("keeps Preview, Edit and Back in one dialog, keeps the list filter and returns focus to the same selection control", () => {
    mocks.searchParams.set("returnTo", "/planning/lesson-plans");
    render(<TeacherLibraryPage />);
    const filter = screen.getByRole("searchbox", { name: "Filter catalogue" });
    fireEvent.change(filter, { target: { value: "worksheet" } });
    expect(screen.queryByRole("button", { name: "Preview Staff handout" })).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: "Preview Algebra worksheet" });
    fireEvent.click(trigger);
    expect(mocks.replace).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Preview material" });
    const view = within(dialog);
    expect(view.getByText("Find the missing number.")).toBeInTheDocument();
    expect(view.getByRole("link", { name: "Open original file" })).toHaveAttribute("href", "https://example.test/worksheet.pdf");
    expect(dialog.querySelector("iframe")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Edit material" }));
    expect(screen.getAllByRole("dialog")).toEqual([dialog]);
    expect(dialog).toHaveAccessibleName("Edit material");
    const title = view.getByRole("textbox", { name: "Material title" });
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: "Unsaved change" } });
    fireEvent.click(view.getByRole("button", { name: "Back to preview" }));
    expect(dialog).toHaveAccessibleName("Preview material");
    expect(view.getByRole("button", { name: "Edit material" })).toHaveFocus();
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Edit material" }));
    expect(view.getByRole("textbox", { name: "Material title" })).toHaveValue("Algebra worksheet");

    fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(filter).toHaveValue("worksheet");
    expect(screen.queryByRole("button", { name: "Preview Staff handout" })).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview Staff handout" }));
    const staffPreview = within(screen.getByRole("dialog"));
    expect(staffPreview.getByText("Staff handout")).toBeInTheDocument();
    expect(staffPreview.getByRole("button", { name: "Edit material" })).toBeDisabled();
  });

  it("keeps edits on save failure and returns to the same preview only after a retry succeeds", async () => {
    mocks.save.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({});
    render(<TeacherLibraryPage />);
    fireEvent.click(screen.getByRole("button", { name: "Preview Algebra worksheet" }));
    const dialog = screen.getByRole("dialog");
    const view = within(dialog);
    fireEvent.click(view.getByRole("button", { name: "Edit material" }));
    fireEvent.change(view.getByRole("textbox", { name: "Description" }), { target: { value: "Revised description" } });
    fireEvent.click(view.getByRole("button", { name: "Save changes" }));
    expect(await view.findByRole("alert")).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName("Edit material");
    expect(view.getByRole("textbox", { name: "Description" })).toHaveValue("Revised description");
    fireEvent.click(view.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(dialog).toHaveAccessibleName("Preview material"));
    expect(view.getByRole("button", { name: "Edit material" })).toHaveFocus();
    expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ materialId: "material-1", description: "Revised description" }));
  });

  it("keeps the PDF in the desktop inspector and returns from desktop editing to that inspector", () => {
    desktop = true;
    render(<TeacherLibraryPage />);
    fireEvent.click(screen.getByRole("button", { name: "Preview Algebra worksheet" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTitle("Preview of Algebra worksheet")).toBeInTheDocument();
    const manage = screen.getByRole("button", { name: "Edit material" });
    fireEvent.click(manage);
    const editor = within(screen.getByRole("dialog", { name: "Edit material" }));
    expect(editor.queryByRole("button", { name: "Back to preview" })).not.toBeInTheDocument();
    fireEvent.click(editor.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(manage).toHaveFocus();
    expect(screen.getByTitle("Preview of Algebra worksheet")).toBeInTheDocument();
  });
});
