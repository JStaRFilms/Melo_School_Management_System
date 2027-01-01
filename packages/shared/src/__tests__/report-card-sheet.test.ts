import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ReportCardSheet,
  type ReportCardSheetData,
} from "../components/ReportCardSheet";

function buildCumulativeReportCard(): ReportCardSheetData {
  return {
    schoolName: "Test Academy",
    sessionName: "2025/2026 Academic Session",
    termName: "Third Term",
    classId: "class-1",
    className: "Primary 4",
    generatedAt: 0,
    assessmentConfig: {
      ca1Max: 20,
      ca2Max: 20,
      ca3Max: 20,
      examMax: 40,
    },
    resultCalculationMode: "cumulative_annual",
    student: {
      _id: "student-1",
      name: "Test Student",
      displayName: "Test Student",
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "TEST/001",
      gender: null,
      dateOfBirth: null,
      guardianName: null,
      guardianPhone: null,
      address: null,
      houseName: null,
      nextTermBegins: null,
      photoUrl: null,
    },
    summary: {
      totalSubjects: 1,
      recordedSubjects: 1,
      pendingSubjects: 0,
      averageScore: 80,
      totalScore: 80,
    },
    results: [
      {
        subjectId: "subject-1",
        subjectName: "Basic Science & Technology",
        subjectCode: "BST",
        ca1: 18,
        ca2: 17,
        ca3: 20,
        examScore: 35,
        total: 90,
        gradeLetter: "A",
        remark: "Excellent",
        isRecorded: true,
        calculationMode: "standalone",
        currentTermTotal: 90,
        firstTermTotal: null,
        secondTermTotal: null,
        annualAverage: null,
        isCumulativeComplete: true,
        missingHistoricalTerms: [],
      },
    ],
  };
}

describe("ReportCardSheet cumulative layout", () => {
  it.each([["Principal", "Principal"], [undefined, "Head Teacher"]])("uses the report’s authority title (%s) on paper", (reportAuthorityTitle, expected) => {
    const markup = renderToStaticMarkup(createElement(ReportCardSheet, {
      reportCard: { ...buildCumulativeReportCard(), reportAuthorityTitle, headTeacherComment: "Strong work." },
      backHref: "/report-cards",
    }));
    expect(markup).toContain(`${expected}&#x27;s Comment`);
    expect(markup).toContain("Strong work.");
  });



  it("uses the school bundle name or Additional Assessment instead of Report Card Extras", () => {
    const singleBundle = buildCumulativeReportCard();
    singleBundle.extras = [
      {
        bundleId: "bundle-1",
        bundleName: "Conduct & Skills",
        sections: [
          {
            sectionId: "sec-1",
            sectionLabel: "Affective Domain",
            items: [{ fieldId: "f-1", label: "Punctuality", type: "scale", printValue: "Excellent" }],
          },
        ],
      },
    ];
    const singleMarkup = renderToStaticMarkup(
      createElement(ReportCardSheet, { reportCard: singleBundle, backHref: "/" })
    );
    expect(singleMarkup).toContain("Conduct &amp; Skills");
    expect(singleMarkup).not.toContain("Report Card Extras");

    const genericNamed: ReportCardSheetData = {
      ...singleBundle,
      extras: [{ ...singleBundle.extras[0], bundleName: "Report Card Extras" }],
    };
    const genericMarkup = renderToStaticMarkup(
      createElement(ReportCardSheet, { reportCard: genericNamed, backHref: "/" })
    );
    expect(genericMarkup).toContain("Additional Assessment");
    expect(genericMarkup).not.toContain("Report Card Extras");
  });
});
