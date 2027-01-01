import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { BulkCertification } from "../app/assessments/report-cards/components/BulkCertification";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), commit: vi.fn() }));
vi.mock("convex/react", () => ({ useQueries: (requests: unknown) => mocks.preview(requests), useMutation: () => mocks.commit }));

const scope = { schoolId: "school" as Id<"schools">, classId: "class" as Id<"classes">,
  sessionId: "session" as Id<"academicSessions">, termId: "term" as Id<"academicTerms"> };
const readyRow = { status: "ready", studentId: "eligible", studentName: "Ada Learner", admissionNumber: "001", reviewedKey: "a".repeat(64) };
const nextPage = { source: "promotions", cursor: null };

function open() {
  render(<BulkCertification scope={scope} context="Primary 4 · Third Term · 2025/2026" />);
  expect(mocks.preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review bulk certification" }));
  return within(screen.getByRole("dialog", { name: "Bulk report-card certification" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.preview.mockReturnValue({ preview: { rows: [readyRow,
    { status: "blocked", studentId: "ineligible", studentName: "Chidi Learner", admissionNumber: "002", blockers: ["missing_scores"], missingScores: [{ subjectName: "Mathematics" }] },
    { status: "already_certified", studentId: "saved", studentName: "Mina Learner", admissionNumber: "003", issuedAt: 123, issuedByName: "QA Admin" },
  ], nextPage, maxBatchSize: 8 } });
});

describe("bulk report-card certification", () => {

  it("retries an unconfirmed save with the same reviewed selection and key", async () => {
    mocks.commit.mockRejectedValueOnce(new Error("request failed"));
    mocks.commit.mockResolvedValueOnce({ replayed: true, outcomes: [{ studentId: readyRow.studentId, status: "certified", issuedAt: 123 }] });
    const modal = open();
    fireEvent.click(modal.getByRole("checkbox", { name: readyRow.studentName }));
    fireEvent.click(modal.getByRole("button", { name: "Review selected (1)" }));
    fireEvent.click(modal.getByRole("button", { name: "Confirm certification" }));
    expect(await modal.findByRole("alert")).toHaveTextContent("Couldn’t confirm the outcome");
    fireEvent.click(modal.getByRole("button", { name: "Retry confirmation" }));
    expect(await modal.findByText("1 of 1 reports certified.")).toBeVisible();
    expect(mocks.commit.mock.calls[0]).toEqual(mocks.commit.mock.calls[1]);
  });

});
