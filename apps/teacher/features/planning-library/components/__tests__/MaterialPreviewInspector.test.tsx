import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TeacherLibraryMaterial } from "../../types";
import { MaterialPreviewInspector } from "../MaterialPreviewInspector";

const material: TeacherLibraryMaterial = {
  _id: "material-1",
  title: "Algebra worksheet",
  description: null,
  ownerUserId: "teacher-1",
  ownerName: "Teacher",
  ownerRole: "teacher",
  sourceType: "file_upload",
  visibility: "private_owner",
  reviewStatus: "draft",
  processingStatus: "ocr_needed",
  searchStatus: "not_indexed",
  subjectId: "subject-1",
  subjectName: "Mathematics",
  subjectCode: "MTH",
  level: "JSS 1",
  topicLabel: "Algebra",
  topicId: null,
  topicTitle: null,
  labelSuggestions: [],
  chunkCount: 0,
  externalUrl: null,
  indexedAt: null,
  ingestionErrorMessage: "Scanned PDF requires provider OCR.",
  selectedPageRanges: "1",
  selectedPageNumbers: [1],
  pdfPageCount: 2,
  sourceFileMode: "original",
  sourcePdfPageCount: 2,
  createdAt: 0,
  updatedAt: 0,
  isOwnedByMe: true,
  canEdit: true,
  canPublish: false,
  canSelectAsSource: false,
};

it("requires a text-based copy for scans but keeps trimming available for a readable PDF", () => {
  const props = {
    sourceProof: undefined,
    isSourceProofLoading: false,
    isSelectedAsSource: false,
    onToggleSelection: vi.fn(),
    onEdit: vi.fn(),
    onClose: vi.fn(),
    onRetry: vi.fn(),
  };
  const { rerender } = render(<MaterialPreviewInspector {...props} material={material} />);

  expect(screen.getByText(/upload a text-based copy/i)).toBeInTheDocument();
  const unavailable = screen.getByRole("button", { name: "Text reading unavailable" });
  expect(unavailable).toBeDisabled();
  fireEvent.click(unavailable);
  expect(screen.queryByRole("button", { name: "Trim Stored PDF" })).not.toBeInTheDocument();
  expect(props.onRetry).not.toHaveBeenCalled();

  rerender(<MaterialPreviewInspector {...props} material={{ ...material, processingStatus: "ready" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Trim Stored PDF" }));
  expect(props.onRetry).toHaveBeenCalledOnce();
});
