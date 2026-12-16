import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";
import type { ReportCardSheetData } from "../components/ReportCardSheet";
import { getReportCardPdfTemplate, listReportCardPdfTemplates, renderReportCardPdf } from "../report-card-pdf";
import { A4, MARGIN } from "../report-card-pdf/layout";
import { sanitizePdfText, wrapPdfText } from "../report-card-pdf/text";

function card(subjects = 4, id = "ada"): ReportCardSheetData {
  return {
    schoolName: "Example Academy", schoolAddress: "12 Grove Road", schoolContact: "office@example.test", schoolMotto: "Keep learning",
    sessionName: "2025/2026", termName: "Third Term", classId: "class", className: "Primary 4", generatedAt: 0,
    assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
    student: {
      _id: id, name: `Student ${id}`, displayName: `Student ${id}`, admissionNumber: `REG/${id}`,
      firstName: null, lastName: null, houseName: "Maple", nextTermBegins: null,
      photoUrl: null, gender: null, dateOfBirth: null, guardianName: null, guardianPhone: null, address: null,
    },
    summary: { totalSubjects: subjects, recordedSubjects: subjects, pendingSubjects: 0, averageScore: 80, totalScore: 80 * subjects },
    results: Array.from({ length: subjects }, (_, i) => ({
      subjectId: String(i), subjectName: `Course-${i + 1}-end`, subjectCode: `C${i + 1}`,
      ca1: 20, ca2: 20, ca3: 20, examScore: 20, total: 80, gradeLetter: "A", remark: "Excellent", isRecorded: true,
    })),
  };
}

function bundle(name: string, count: number) {
  return {
    bundleId: name, bundleName: name,
    sections: [{
      sectionId: "skills", sectionLabel: `${name} skills`,
      items: Array.from({ length: count }, (_, i) => ({
        fieldId: `${i}`, label: `${name} field-${i}-end`, type: "text" as const, printValue: `${name} value-${i}-end`,
      })),
    }],
  };
}

async function readPages(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getTitle()).toBe("Student Report Cards");
  doc.getPages().forEach((page) => {
    expect(page.getWidth()).toBeCloseTo(A4[0]);
    expect(page.getHeight()).toBeCloseTo(A4[1]);
  });
  const reader = getDocument({ data: bytes.slice(), useSystemFonts: true });
  try {
    const pdf = await reader.promise;
    expect(pdf.numPages).toBe(doc.getPageCount());
    return await Promise.all(doc.getPages().map(async (_, i) => {
      const page = await pdf.getPage(i + 1);
      const { items } = await page.getTextContent();
      for (const item of items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [size, , , , x, y] = item.transform;
        expect(size).toBeGreaterThanOrEqual(8);
        expect(x).toBeGreaterThanOrEqual(MARGIN - 0.1);
        expect(x + item.width).toBeLessThanOrEqual(A4[0] - MARGIN + 0.1);
        expect(y).toBeGreaterThan(19);
        expect(y + size).toBeLessThan(A4[1] - MARGIN + 0.1);
      }
      return items.flatMap((item) => "str" in item ? [item.str] : []).join(" ").replace(/\s+/g, " ");
    }));
  } finally {
    await reader.destroy();
  }
}

const templates = ["classic", "modern"] as const;

const paragraphs = (label: string, count: number) => Array.from({ length: count }, (_, i) => (
  `${label}-${i}-end. ` + "The student considered new approaches and explained the reasons for their choices. ".repeat(3)
)).join("\n\n");

describe("deterministic report card PDF", () => {
  it.each(templates)("embeds the class teacher image only when present in the %s template", async templateId => {
    const source = { ...card(), templateId };
    const classTeacherSignatureUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0XQAAAAASUVORK5CYII=";
    const render = async (url: string | null) => {
      vi.stubGlobal("window", {});
      try {
        return await renderReportCardPdf([{ ...source, classTeacherSignatureUrl: url }]);
      } finally {
        vi.unstubAllGlobals();
      }
    };
    for (const url of [classTeacherSignatureUrl, null]) {
      const { bytes } = await render(url);
      const pdf = await PDFDocument.load(bytes);
      const xObjects = pdf.getPage(0).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
      expect(xObjects?.keys().length ?? 0).toBe(url ? 1 : 0);
      expect((await readPages(bytes))[0]).toContain("Class Teacher Signature / Date");
    }
  });

  it.each(templates)("prints the frozen authority title and the legacy fallback in the %s template", async (templateId) => {
    const reportAuthorityTitle = "Executive Director for Learning and School Administration";
    const source = { ...card(), templateId, headTeacherComment: "Strong work.", headTeacherName: "Ada Okoro" };
    const custom = await renderReportCardPdf([{ ...source, reportAuthorityTitle }]);
    const legacy = await renderReportCardPdf([source]);
    const [page] = await readPages(custom.bytes);
    expect(page).toContain(`${reportAuthorityTitle} Comment`);
    expect(page).toContain(`${reportAuthorityTitle} Signature`);
    expect(page).toContain("Ada Okoro");
    expect(page).not.toContain("Head Teacher");
    expect((await readPages(legacy.bytes))[0]).toContain("Head Teacher Signature");
  });

  it.each(templates)("prints a sparse %s report on one spacious A4 page", async (templateId) => {
    const source = { ...card(), templateId, classTeacherComment: "Strong progress this term." };
    const result = await renderReportCardPdf([source]);
    expect(result.studentSummaries[0]).toMatchObject({ densityUsed: "spacious", contentPages: 1 });
    const [page] = await readPages(result.bytes);
    expect(page).toContain("Course-4-end");
    expect(page).toContain("Strong progress this term.");
    expect(page).toContain("Class Teacher Signature / Date");
    expect(page).toContain("Page 1 of 1");
    if (templateId === "modern") {
      expect(page).toContain("STUDENT REPORT CARD");
      expect(page).toContain("Average Total Subjects recorded 80.00 320.00 4 / 4");
      expect(page).toContain("EXAMINATION DETAILS");
      expect((await readPages((await renderReportCardPdf([source], { templateId: "classic" })).bytes))[0]).toContain("Examination Details");
    }
    expect((await renderReportCardPdf([source])).bytes).toEqual(result.bytes);
  });

  it.each(templates)("fits ten subjects, a grading key and short additional assessments on one %s page", async (templateId) => {
    const source = { ...card(10), templateId };
    const extras = bundle("Report Card Extras", 3);
    extras.sections[0].sectionLabel = "Attendance";
    extras.sections[0].items[0].label = "Times present";
    extras.sections[0].items[0].printValue = "98 days";
    extras.sections[0].items = extras.sections[0].items.slice(0, 1);
    extras.sections.push(...bundle("Conduct", 2).sections);
    const result = await renderReportCardPdf([{
      ...source, extras: [extras], gradingPolicy: { source: "current", version: 987, bands: [{ gradeLetter: "A", minScore: 75, maxScore: 100, remark: "Excellent" }] },
    }], { draftNoticesByStudentId: { ada: ["Missing attendance totals"] } });
    expect(result.totalPages).toBe(1);
    const [page] = await readPages(result.bytes);
    for (const value of ["98 days", "Conduct skills", "Conduct value-1-end", "Course-10-end", "Grading Scale Key", "A 75-100 Excellent", "Additional Assessment", "Uncertified preview", "Draft / Incomplete", "Missing attendance totals"]) expect(page).toContain(value);
    expect(page).not.toMatch(/Report Card Extras|987|standalone|cumulative_annual/);
    expect(page.indexOf("Missing attendance totals")).toBeLessThan(page.toLowerCase().indexOf("examination details"));
  });

  it.each(templates)("repeats both %s cumulative header rows and preserves every subject, item and paragraph", async (templateId) => {
    const source = { ...card(20), templateId };
    source.resultCalculationMode = "cumulative_annual";
    source.results = source.results.map((result, i) => ({
      ...result, subjectName: `${result.subjectName} Applied Studies and Fundamental Theory of Natural Environments`,
      remark: "Demonstrates strong understanding and careful reasoning in unfamiliar exercises.",
      calculationMode: "cumulative_annual", currentTermTotal: 80, firstTermTotal: i === 0 ? null : 78, secondTermTotal: 76,
      isCumulativeComplete: i !== 0, missingHistoricalTerms: i === 0 ? ["first"] : [],
    }));
    source.extras = [bundle("Psychomotor", 35), bundle("Affective", 5), bundle("Attendance", 4)];
    source.classTeacherName = "Teacher James";
    source.classTeacherComment = paragraphs("ClassParagraph", 22);
    source.headTeacherComment = paragraphs("HeadParagraph", 13);
    source.headTeacherName = "Head Teacher Ayo";
    source.certifiedAt = Date.UTC(2026, 6, 18);
    const result = await renderReportCardPdf([source]);
    expect(result.totalPages).toBeGreaterThan(1);
    expect(result.studentSummaries[0].densityUsed).toBe("compact");
    const pages = await readPages(result.bytes);
    const all = pages.join(" ");
    for (const row of card(20).results) expect(all).toContain(row.subjectName);
    for (const section of source.extras.flatMap((extra) => extra.sections)) {
      for (const { label, printValue } of section.items) {
        expect(all).toContain(label);
        expect(all).toContain(printValue);
      }
    }
    for (const label of ["ClassParagraph", "HeadParagraph"]) {
      for (let i = 0; i < (label === "ClassParagraph" ? 22 : 13); i++) expect(all).toContain(`${label}-${i}-end`);
    }
    const tablePages = pages.filter((page) => page.toLowerCase().includes("examination details"));
    expect(tablePages.length).toBeGreaterThan(1);
    for (const page of tablePages) {
      for (const key of ["Third Term", "Subject", "CA1 (20%)", "CA2 (20%)", "CA3 (20%)", "Exam (40%)", "Total (100%)", "1st Term", "2nd Term", "Annual", "Grade", "Remark"]) expect(page).toContain(key);
    }
    expect(all).toContain("Rows marked * are missing prior-term scores");
    expect(all).toContain("Pending prior-term scores");
    expect(all).toContain("Psychomotor skills (continued)");
    expect(all).not.toContain("Uncertified preview");
    for (let i = 1; i < pages.length; i++) {
      expect(pages[i]).toContain("Student ada (REG/ada) | Primary 4 · Third Term");
      expect(pages[i].match(new RegExp(`Page ${i + 1} of ${pages.length}`, "g"))).toHaveLength(2);
    }
    const footerPage = pages.find((page) => page.includes("School Stamp"));
    for (const value of ["Class Teacher Signature / Date", "Head Teacher Signature", "Head Teacher Ayo", "Issued: 18 Jul 2026"]) expect(footerPage).toContain(value);
  });

  it.each(templates)("prints draft reasons on every %s page of the opted-in student only", async (templateId) => {
    const reason = "Missing prior-term scores in Mathematics";
    const batch = [card(4, "ready"), { ...card(4, "draft"), headTeacherComment: paragraphs("Notes", 14) }];
    const result = await renderReportCardPdf(batch, { templateId, duplex: true, draftNoticesByStudentId: { draft: [reason] } });
    const pages = await readPages(result.bytes);
    expect(pages[0]).not.toContain("Draft / Incomplete");
    expect(pages[1]).toBe("");
    expect(pages.slice(2).length).toBeGreaterThan(1);
    for (const page of pages.slice(2)) {
      expect(page).toContain("Draft / Incomplete");
      expect(page).toContain(reason);
    }
  });

  it.each(templates)("splits %s remarks only when there are remarks or extras", async (templateId) => {
    const empty = await renderReportCardPdf([card()], { templateId, layoutMode: "split_remarks" });
    expect(empty.totalPages).toBe(1);
    const result = await renderReportCardPdf([{
      ...card(), extras: [bundle("Attendance", 1)], headTeacherComment: "Strong progress.",
    }], { templateId, layoutMode: "split_remarks" });
    const pages = await readPages(result.bytes);
    expect(pages).toHaveLength(2);
    expect(pages[0]).not.toMatch(/Attendance skills|Strong progress|Signature/);
    expect(pages[1]).toMatch(/Attendance skills.*Strong progress.*Signature/);
  });

  it.each(templates)("pads only an odd %s report followed by another student for duplex printing", async (templateId) => {
    const batch = [card(4, "first"), { ...card(4, "middle"), headTeacherComment: paragraphs("Notes", 14) }, card(4, "last")];
    const simplex = await renderReportCardPdf(batch, { templateId });
    const duplex = await renderReportCardPdf(batch, { templateId, duplex: true });
    expect(simplex).toMatchObject({ totalPages: 4, contentPages: 4, blankPages: 0 });
    expect(duplex).toMatchObject({ totalPages: 5, contentPages: 4, blankPages: 1 });
    expect(duplex.studentSummaries.map((s) => [s.contentPages, s.blankBackInserted])).toEqual([[1, true], [2, false], [1, false]]);
    const pages = await readPages(duplex.bytes);
    expect(pages[1]).toBe("");
    expect(pages[0]).toContain("Page 1 of 1");
    expect(pages[2]).toContain("Page 1 of 2");
    expect(pages[3]).toContain("Page 2 of 2");
    expect(pages[4]).toContain("Page 1 of 1");
  });

  it("normalizes unencodable text and breaks long words by measured width", async () => {
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const raw = "₦500 — test–one “Ada’s” • 🧪 伊\t\u0000";
    expect(sanitizePdfText(raw)).toBe(`NGN 500 - test-one "Ada's" - ? ? ?`);
    const allBmp = Array.from({ length: 65536 }, (_, i) => String.fromCharCode(i)).join("");
    expect(() => font.encodeText(sanitizePdfText(allBmp).replace(/\n/g, ""))).not.toThrow();
    const token = "W".repeat(250);
    const lines = wrapPdfText(token, font, 8, 40);
    expect(lines.join("")).toBe(token);
    for (const line of lines) expect(font.widthOfTextAtSize(line, 8)).toBeLessThanOrEqual(40);
    const source = card();
    source.student.name = raw;
    source.results[0].remark = token;
    source.classTeacherComment = raw;
    source.extras = [bundle("Attendance", 1)];
    source.extras[0].sections[0].items[0].printValue = raw;
    const result = await renderReportCardPdf([source]);
    const pages = await readPages(result.bytes);
    expect(pages.join(" ")).toContain(`NGN 500 - test-one "Ada's"`);
    expect(pages.join("").match(/W/g)).toHaveLength(250);
  });

  it("registers Classic Academic and Modern Editorial and safely resolves unknown ids", () => {
    const classic = getReportCardPdfTemplate("classic");
    const modern = getReportCardPdfTemplate("modern");
    expect(classic.name).toBe("Classic Academic");
    expect(modern.name).toBe("Modern Editorial");
    expect(getReportCardPdfTemplate("__proto__")).toBe(classic);
    expect(listReportCardPdfTemplates()).toEqual([classic, modern]);
  });

  it.each(templates)("marks uncertified historical_missing reports and renders dashes for unrecorded or excluded current-term marks in %s", async (templateId) => {
    const source: ReportCardSheetData = {
      ...card(2),
      templateId,
      resultCalculationMode: "cumulative_annual",
      gradingPolicy: { source: "historical_missing", version: 0, bands: [] },
      results: [
        {
          subjectId: "pending",
          subjectName: "Fine Art",
          subjectCode: "ART",
          ca1: 0,
          ca2: 0,
          ca3: 0,
          examScore: 0,
          total: 0,
          gradeLetter: "-",
          remark: "Pending",
          isRecorded: false,
          calculationMode: "standalone",
          currentTermTotal: null,
          firstTermTotal: null,
          secondTermTotal: null,
          annualAverage: null,
          isCumulativeComplete: false,
          missingHistoricalTerms: ["current"],
        },
        {
          subjectId: "adjusted",
          subjectName: "Physics",
          subjectCode: "PHY",
          ca1: 0,
          ca2: 0,
          ca3: 0,
          examScore: 0,
          total: 80,
          gradeLetter: "A",
          remark: "Excellent",
          isRecorded: true,
          calculationMode: "cumulative_annual",
          currentTermTotal: null,
          firstTermTotal: 78,
          secondTermTotal: 82,
          annualAverage: 80,
          isCumulativeComplete: true,
          missingHistoricalTerms: [],
          manualAdjustment: {
            includedTerms: ["first", "second"],
            divisor: 2,
            computedAverage: 80,
            finalTotalOverride: null,
          },
        },
      ],
    };
    const result = await renderReportCardPdf([source]);
    const [page] = await readPages(result.bytes);
    expect(page).toContain("Uncertified preview");
    expect(page).toContain("Fine Art - - - - - - - - - Pending");
    expect(page).toContain("Physics - - - - - 78.00 82.00 80.00 A Excellent");
    expect(page).not.toMatch(/\b0\.00\b/);
    expect(page).not.toContain("Physics - - - - 80.00");
  });

  it("keeps full cumulative numeric scores on single lines in spacious Modern Editorial Auto mode", async () => {
    const source: ReportCardSheetData = {
      ...card(2),
      templateId: "modern",
      resultCalculationMode: "cumulative_annual",
      results: [
        {
          subjectId: "math",
          subjectName: "Mathematics",
          subjectCode: "MAT",
          ca1: 20,
          ca2: 20,
          ca3: 20,
          examScore: 40,
          total: 100,
          gradeLetter: "A",
          remark: "Excellent",
          isRecorded: true,
          calculationMode: "cumulative_annual",
          currentTermTotal: 100,
          firstTermTotal: 100,
          secondTermTotal: 100,
          annualAverage: 100,
          isCumulativeComplete: true,
          missingHistoricalTerms: [],
        },
      ],
    };
    const result = await renderReportCardPdf([source], { templateId: "modern", layoutMode: "auto" });
    expect(result.studentSummaries[0]).toMatchObject({ densityUsed: "spacious", contentPages: 1 });
    const [page] = await readPages(result.bytes);
    expect(page).toContain("Mathematics 20.00 20.00 20.00 40.00 100.00 100.00 100.00 100.00 A Excellent");
  });
});
