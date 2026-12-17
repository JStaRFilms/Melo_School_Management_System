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

  it("does not flag standalone pending subjects as missing prior-term scores in cumulative mode", () => {
    const markup = renderCard({
      resultCalculationMode: "cumulative_annual",
      results: [{
        ...subject,
        subjectId: "music",
        subjectName: "Music",
        calculationMode: "standalone",
        isRecorded: false,
        ca1: 0,
        ca2: 0,
        ca3: 0,
        examScore: 0,
        total: 0,
        gradeLetter: "-",
        remark: "Pending",
        missingHistoricalTerms: ["current"],
        isCumulativeComplete: false,
      }, {
        ...subject,
        subjectId: "physics",
        subjectName: "Physics",
        calculationMode: "cumulative_annual",
        isRecorded: true,
        ca1: 0,
        ca2: 0,
        ca3: 0,
        examScore: 0,
        currentTermTotal: null,
        firstTermTotal: 78,
        secondTermTotal: 82,
        annualAverage: 80,
        total: 80,
        gradeLetter: "A",
        remark: "Excellent",
        isCumulativeComplete: true,
        missingHistoricalTerms: [],
      }],
    });
    expect(markup).not.toContain("Subjects marked * are missing prior-term scores");
    expect(markup).not.toContain("Pending prior-term scores");
    expect(markup).toContain("Not yet recorded");
    expect(markup).toContain(">78<");
    expect(markup).toContain(">82<");
    // Unrecorded zero placeholders stay dashes; Physics keeps Current Term as — while displaying Annual 80 separately.
    const [desktop, afterTable] = markup.split("</table>");
    const [mobile] = afterTable.split("</ul>");
    expect(desktop).not.toContain(">0<");
    expect(desktop).toMatch(/Physics<\/th>(?:<td[^>]*>—<\/td>){5}<td[^>]*>78<\/td><td[^>]*>82<\/td><td[^>]*>80<\/td>/);
    expect(mobile).toMatch(/Physics.*Current term total<\/dt><dd[^>]*>—<\/dd>.*Annual<\/dt><dd[^>]*>80<\/dd>/);
  });

  it("keeps all subject rows, extra values and comments in the digital report", () => {
    const results = Array.from({ length: 27 }, (_, index) => ({
      ...subject, subjectId: `subject-${index}`, subjectName: `Subject ${index + 1}`,
    }));
    const comment = `First line\n${"Worked carefully on each assignment. ".repeat(30)}\nFinal line`;
    const markup = renderCard({
      results, extras, classTeacherName: "Mrs James", classTeacherComment: comment, headTeacherComment: "Keep up the good work.",
    });
    expect(markup.match(/<th scope="row"/g)).toHaveLength(27);
    expect(markup.match(/>Subject 27</g)).toHaveLength(2);
    expect(markup).toContain("Conduct and skills");
    expect(markup).toContain(extras[0].sections[0].items[0].printValue);
    expect(markup).toContain("Mrs James");
    expect(markup).toContain(comment);
    expect(markup).toContain("Keep up the good work.");
  });

  it("uses a neutral heading for generic or multiple bundles and shows the preview notice only for current grading", () => {
    const generic = { ...extras[0], bundleId: "generic", bundleName: " Report Card Extras " };
    const current = renderCard({ extras: [generic], gradingPolicy: { source: "current", version: 7, bands } });
    const historical = renderCard({ extras: [generic, ...extras], gradingPolicy: { source: "historical_missing", version: 7, bands: [] } });
    expect(current).toContain("Uncertified preview");
    expect(historical).not.toContain("Uncertified preview");
    expect(historical).not.toContain("Grading scale");
    for (const markup of [current, historical]) {
      expect(markup).toContain("Additional Assessment");
      expect(markup).not.toMatch(/Report Card Extras|Current grading policy|Historical grading policy unavailable|v7/);
    }
    expect(historical).toContain("Conduct and skills");
  });
});
