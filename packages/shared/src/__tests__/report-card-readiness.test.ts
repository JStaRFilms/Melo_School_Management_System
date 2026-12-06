// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportCardBatchPreflight } from "../components/ReportCardBatchPreflight";
import { ReportCardPdfPrintView } from "../components/ReportCardPdfPrintView";
import type { ReportCardSheetData } from "../components/ReportCardSheet";
import { evaluateReportCardReadiness } from "../report-card-readiness";

const ready: ReportCardSheetData = {
  schoolName: "Example School", sessionName: "2026/27", termName: "Third Term",
  classId: "class-1", className: "Primary 4", generatedAt: 0, certifiedAt: 10,
  assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
  student: {
    _id: "ada", name: "Ada", displayName: "Ada", admissionNumber: "S01",
    firstName: null, lastName: null, gender: null, dateOfBirth: null, guardianName: null,
    guardianPhone: null, address: null, houseName: null, nextTermBegins: null, photoUrl: null,
  },
  summary: { totalSubjects: 1, recordedSubjects: 1, pendingSubjects: 0, averageScore: 90, totalScore: 90 },
  results: [{ subjectId: "math", subjectName: "Mathematics", subjectCode: "MATH", ca1: 20, ca2: 20, ca3: 20,
    examScore: 30, total: 90, gradeLetter: "A", remark: "Excellent", isRecorded: true }],
};
const incomplete: ReportCardSheetData = {
  ...ready, certifiedAt: undefined,
  student: { ...ready.student, _id: "bisi", name: "Bisi", admissionNumber: "S02" },
  resultCalculationMode: "cumulative_annual",
  results: [{ ...ready.results[0], calculationMode: "cumulative_annual", isCumulativeComplete: false, missingHistoricalTerms: ["first"] }],
};
const priorReason = "Missing prior-term scores in Mathematics";

afterEach(cleanup);

describe("report readiness", () => {
  it("distinguishes certification from readiness and leaves issued warnings to the export confirmation", () => {
    expect(evaluateReportCardReadiness(ready)).toEqual({ status: "ready", isCertified: true,
      isCumulativeBlocked: false, hasPendingScores: false, hasScoringPolicyWarning: false, reasons: [] });
    expect(evaluateReportCardReadiness({ ...ready, certifiedAt: undefined })).toMatchObject({ status: "ready", isCertified: false });
    expect(evaluateReportCardReadiness({ ...ready, scoringPolicyWarning: "Issued before regrade" })).toMatchObject({ status: "ready", hasScoringPolicyWarning: true });
  });

  it("names missing prior-term subjects and distinguishes unrecorded current scores", () => {
    const report: ReportCardSheetData = {
      ...incomplete,
      summary: { ...ready.summary, pendingSubjects: 2 },
      results: [...["Mathematics", "Science", "English", "History"].map((subjectName) => ({ ...incomplete.results[0], subjectName })), {
        ...incomplete.results[0], subjectName: "Art", isRecorded: false, missingHistoricalTerms: ["current"],
      }],
    };
    expect(evaluateReportCardReadiness(report)).toMatchObject({
      status: "needs_attention", hasPendingScores: true, isCumulativeBlocked: true,
      reasons: ["Missing prior-term scores in Mathematics, Science, English and 1 more", "Incomplete cumulative results in Art", "2 subjects not yet recorded"],
    });
    const unrecorded = { ...ready, results: [{ ...ready.results[0], isRecorded: false }] };
    expect(evaluateReportCardReadiness(unrecorded).reasons).toEqual(["1 subject not yet recorded"]);
  });

  it.each([
    { version: 0, bands: [{ gradeLetter: "A", minScore: 0, maxScore: 100, remark: "Pass" }] },
    { version: 1, bands: [] },
  ])("flags invalid current policy and uncertified historical_missing policy", (policy) => {
    expect(evaluateReportCardReadiness({ ...ready, gradingPolicy: { ...policy, source: "current" } })).toMatchObject({
      status: "needs_attention", hasScoringPolicyWarning: true,
      reasons: ["Current grading policy has no saved version or grading bands"],
    });
    expect(evaluateReportCardReadiness({
      ...ready, certifiedAt: undefined, gradingPolicy: { ...policy, source: "historical_missing" },
    })).toMatchObject({
      status: "needs_attention", hasScoringPolicyWarning: true,
      reasons: ["Historical term has no saved grading policy"],
    });
    expect(evaluateReportCardReadiness({
      ...ready, certifiedAt: 123, gradingPolicy: { ...policy, source: "snapshot" },
    }).status).toBe("ready");
  });
});

describe("batch print preflight", () => {
  const batch = [ready, incomplete];
  const selection = vi.fn(() => createElement("p", null, "PDF preview"));
  const openStudent = vi.fn();
  const preflight = (reportCards = batch) => createElement(ReportCardBatchPreflight, {
    reportCards, className: "Primary 4", backfillHref: "/backfill", onOpenStudent: openStudent, children: selection,
  });

  it("defaults to ready reports, then explicitly opts incomplete reports in with their exact reasons", () => {
    render(preflight());
    expect(screen.getByText("Certified")).toBeDefined();
    expect(screen.getByText(priorReason)).toBeDefined();
    expect(screen.getByRole("link", { name: "Open historical backfill" }).getAttribute("href")).toBe("/backfill");
    fireEvent.click(screen.getByRole("button", { name: "Review student" }));
    expect(openStudent).toHaveBeenCalledWith("bisi");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Ada/ }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Bisi/ }).checked).toBe(false);
    expect(selection).toHaveBeenLastCalledWith({ selectedReportCards: [ready], draftNoticesByStudentId: {} });
    fireEvent.click(screen.getByRole("button", { name: "Include incomplete as marked drafts" }));
    expect(selection).toHaveBeenLastCalledWith({ selectedReportCards: batch, draftNoticesByStudentId: { bisi: [priorReason] } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Bisi/ }));
    expect(selection).toHaveBeenLastCalledWith({ selectedReportCards: [ready], draftNoticesByStudentId: {} });
  });

  it("does not build an empty PDF and resets selection when the period changes", () => {
    const view = render(preflight());
    selection.mockClear();
    fireEvent.click(screen.getByRole("checkbox", { name: /Ada/ }));
    expect(screen.getByText(/No reports selected/)).toBeDefined();
    expect(selection).toHaveBeenLastCalledWith({ selectedReportCards: [], draftNoticesByStudentId: {} });
    fireEvent.click(screen.getByRole("button", { name: "Select all ready" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Bisi/ }));
    view.rerender(preflight(batch.map((card) => ({ ...card, termName: "Second Term" }))));
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Ada/ }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Bisi/ }).checked).toBe(false);
  });

  it("does not carry default selection into an incomplete report after a live update", () => {
    const view = render(preflight());
    view.rerender(preflight([{ ...incomplete, student: ready.student }, incomplete]));
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Ada/ }).checked).toBe(false);
    expect(selection).toHaveBeenLastCalledWith({ selectedReportCards: [], draftNoticesByStudentId: {} });
  });

  it("keeps batch print controls intact across empty selection or first-report removal and respects explicit saved-template selection", async () => {
    const classicCard: ReportCardSheetData = { ...ready, templateId: "classic" };
    const modernCard: ReportCardSheetData = {
      ...ready,
      classId: "class-historic-other",
      student: { ...ready.student, _id: "chidi", name: "Chidi Okeke", displayName: "Chidi Okeke", admissionNumber: "REG/2" },
      templateId: "modern",
    };
    const renderBatch = (cards: ReportCardSheetData[], initialTemplateId?: "classic" | "modern") => createElement(ReportCardPdfPrintView, {
      sessionKey: "session-1:term-1:class-1",
      reportCards: cards,
      mode: "batch",
      allowLayoutControls: true,
      initialTemplateId,
    });
    const view = render(renderBatch([classicCard, modernCard], "modern"));
    const templateSelect = screen.getByLabelText<HTMLSelectElement>("Template");
    const layoutSelect = screen.getByLabelText<HTMLSelectElement>("Layout");
    const duplexCheckbox = screen.getByRole<HTMLInputElement>("checkbox", { name: /duplex/i });

    expect(templateSelect.value).toBe("modern");
    expect(screen.getByRole("option", { name: "Use each report's saved template" })).toBeDefined();

    // Choosing "Use each report's saved template" explicitly clears an initialTemplateId override.
    fireEvent.change(templateSelect, { target: { value: "saved" } });
    expect(templateSelect.value).toBe("saved");

    fireEvent.change(layoutSelect, { target: { value: "compact" } });
    fireEvent.click(duplexCheckbox);

    await waitFor(() => expect(screen.getByText(/3 pages \(2 students · includes 1 duplex blank back\)/)).toBeDefined());

    // Clearing all selected reports must keep settings mounted and disable export without building a PDF.
    view.rerender(renderBatch([], "modern"));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Download PDF" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Print" }).disabled).toBe(true);
    expect(screen.getByLabelText<HTMLSelectElement>("Template").value).toBe("saved");
    expect(screen.getByLabelText<HTMLSelectElement>("Layout").value).toBe("compact");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /duplex/i }).checked).toBe(true);

    // Re-selecting only the second report (with a different historical classId) still keeps settings intact.
    view.rerender(renderBatch([modernCard], "modern"));
    expect(screen.getByLabelText<HTMLSelectElement>("Template").value).toBe("saved");
    expect(screen.getByLabelText<HTMLSelectElement>("Layout").value).toBe("compact");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /duplex/i }).checked).toBe(true);
    await waitFor(() => expect(screen.getByText(/1 page \(1 student\)/)).toBeDefined());
  });
});
