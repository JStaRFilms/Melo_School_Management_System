// @vitest-environment jsdom
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReportCardSheet, type ReportCardSheetData } from "../../../packages/shared/src/components/ReportCardSheet";

afterEach(() => {
  cleanup();
  document.getElementById("report-card-print-styles")?.remove();
});

function makeManySubjectReport(subjectCount: number): ReportCardSheetData {
  return {
    schoolName: "Example Academy",
    classId: "class-1",
    className: "JSS 2",
    sessionName: "2026/2027",
    termName: "First Term",
    generatedAt: 1750000000000,
    assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
    student: {
      _id: "student-1",
      name: "Ada Lovelace",
      displayName: "Ada Lovelace",
      firstName: "Ada",
      lastName: "Lovelace",
      admissionNumber: "EX/2026/001",
      gender: "Female",
      dateOfBirth: null,
      guardianName: null,
      guardianPhone: null,
      address: null,
      houseName: "Blue",
      nextTermBegins: null,
      photoUrl: null,
    },
    summary: {
      totalSubjects: subjectCount,
      recordedSubjects: subjectCount,
      pendingSubjects: 0,
      averageScore: 84,
      totalScore: subjectCount * 84,
    },
    results: Array.from({ length: subjectCount }, (_, index) => ({
      subjectId: `subj-${index + 1}`,
      subjectName: `Subject ${index + 1}`,
      subjectCode: `SUB${index + 1}`,
      ca1: 16,
      ca2: 17,
      ca3: 17,
      examScore: 34,
      total: 84,
      gradeLetter: "A",
      remark: "Excellent",
      isRecorded: true,
    })),
  };
}

describe("ReportCardSheet multi-page pagination", () => {
  it("renders all subjects and configures graceful multi-page print styles on white paper", () => {
    const { container } = render(<ReportCardSheet reportCard={makeManySubjectReport(24)} backHref="/results" />);
    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(24);
    expect(container.querySelector("table")?.style.breakInside).not.toBe("avoid");

    const css = document.getElementById("report-card-print-styles")?.textContent ?? "";
    expect(css).toContain("margin: 10mm;");
    expect(css).not.toContain("position: fixed");
    expect(css).toContain("position: static !important;");
    expect(css).toContain(".rc-sheet thead { display: table-header-group; }");
    expect(css).toContain(".rc-sheet tr { break-inside: avoid; page-break-inside: avoid; }");
    expect(css).toContain("break-inside: auto;");
    expect(css).toContain("background: white !important;");
    expect(css).toContain("@media print and (monochrome)");
  });
});
