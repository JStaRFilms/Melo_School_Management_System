import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportCardDigitalView } from "../components/ReportCardDigitalView";
import type { ReportCardSheetData } from "../components/ReportCardSheet";
import { resolveGradeColor } from "../exam-recording/grade-policy";

const subject: ReportCardSheetData["results"][number] = {
  subjectId: "math", subjectName: "Mathematics", subjectCode: "MAT",
  ca1: 0, ca2: 20, ca3: 20, examScore: 40,
  total: 80, gradeLetter: "A", remark: "Excellent", isRecorded: true,
};
const bands = [{ gradeLetter: "A", minScore: 75, maxScore: 100, remark: "Excellent", colorHex: "#007733" }];

function renderCard(overrides: Partial<ReportCardSheetData> = {}) {
  const reportCard: ReportCardSheetData = {
    schoolName: "Example Academy", schoolAddress: "12 Grove Road", schoolContact: "office@example.test", schoolMotto: "Keep learning",
    theme: { primaryColor: "#fff200", accentColor: "#142078" },
    sessionName: "2025/2026", termName: "Third Term", classId: "class", className: "Primary 4", generatedAt: 0,
    assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
    student: {
      _id: "student", name: "Ada James", displayName: "Ada James", admissionNumber: "AJ/001",
      firstName: "Ada", lastName: "James", houseName: "Maple", nextTermBegins: new Date(2026, 8, 15, 12).getTime(),
      photoUrl: null, gender: null, dateOfBirth: null, guardianName: null, guardianPhone: null, address: null,
    },
    summary: { totalSubjects: 3, recordedSubjects: 2, pendingSubjects: 1, averageScore: 80, totalScore: 160 },
    results: [subject, { ...subject, subjectId: "art", subjectName: "Art" }, {
      ...subject, subjectId: "science", subjectName: "Science", ca1: null, ca2: null, ca3: null,
      examScore: null, total: 0, gradeLetter: "", remark: "", isRecorded: false,
    }],
    gradingPolicy: { source: "snapshot", version: 7, bands },
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ReportCardDigitalView, { reportCard }));
}

const extras = [{
  bundleId: "conduct", bundleName: "Conduct and skills", sections: [{
    sectionId: "conduct-section", sectionLabel: "Conduct", items: [{
      fieldId: "teamwork", type: "text" as const, label: "Teamwork", printValue: "Listens carefully.\nShares ideas with the group.",
    }],
  }],
}];

describe("ReportCardDigitalView", () => {
  it("shows the supplied class teacher signature and does not invent one for older reports", () => {
    const url = "https://example.test/teacher.png";
    const markup = renderCard({ classTeacherSignatureUrl: url, certifiedAt: Date.UTC(2026, 6, 18) });
    expect(markup).toContain(`src="${url}" alt="Class teacher signature"`);
    expect(markup).toContain("Issued: 18 Jul 2026");
    expect(renderCard({ classTeacherSignatureUrl: null })).not.toContain('alt="Class teacher signature"');
  });

  it("shows standalone scores and pending subjects in both layouts, with independent grade and school colors", () => {
    const markup = renderCard({ resultCalculationMode: "standalone" });
    for (const text of ["Example Academy", "12 Grove Road", "office@example.test", "Keep learning", "AJ/001", "Maple", "15 September 2026", "2 / 3", "1 pending", "80.00", "160.00"]) {
      expect(markup).toContain(text);
    }
    expect(markup).toContain("--school-primary:#fff200");
    expect(markup).toContain("text-brand-primary-contrast");
    expect(markup).toContain("Grading scale");
    const [desktop, afterTable] = markup.split("</table>");
    const [mobile] = afterTable.split("</ul>");
    expect(desktop).toMatch(/>Subject<.*>CA1.*\(20%\).*CA2.*\(20%\).*CA3.*\(20%\).*Exam.*\(40%\).*>Total<.*>Grade<.*>Remark</);
    for (const layout of [desktop, mobile]) {
      expect(layout).toContain("Mathematics");
      expect(layout).toContain(">0<");
      expect(layout).toContain("Not yet recorded");
      expect(layout).toContain(`color:${resolveGradeColor("A", bands)}`);
    }
    expect(markup).not.toMatch(/Standalone|1st Term|2nd Term|Uncertified preview|v7/);
  });

  it("marks rows with missing prior-term scores and hides their incomplete annual grade", () => {
    const markup = renderCard({ resultCalculationMode: "cumulative_annual", results: [{
      ...subject, calculationMode: "cumulative_annual", currentTermTotal: 81,
      firstTermTotal: 74, secondTermTotal: null, missingHistoricalTerms: ["second"], isCumulativeComplete: false,
    }] });
    const [desktop, afterTable] = markup.split("</table>");
    const [mobile] = afterTable.split("</ul>");
    expect(desktop).toMatch(/role="alert"[^>]*>Subjects marked \* are missing prior-term scores/);
    expect(desktop).toMatch(/>Current Term<.*>1st Term<.*>2nd Term<.*>Annual<.*>Grade</);
    for (const layout of [desktop, mobile]) {
      expect(layout).toMatch(/Mathematics<span[^>]*>\*<\/span>/);
      expect(layout).toContain(">81<");
      expect(layout).toContain(">74<");
      expect(layout).toContain("Pending prior-term scores");
    }
    expect(mobile).not.toContain(">A</span>");
  });



});
