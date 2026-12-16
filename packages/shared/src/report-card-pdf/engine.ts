import { PDFDocument, StandardFonts, type PDFPage } from "pdf-lib";
import type { ReportCardSheetData } from "../components/ReportCardSheet";
import { deriveReadableForeground, deriveSchoolTheme } from "../theme/themeDerivation";
import { createPdfImageLoader } from "./images";
import { A4, CONTINUATION_TOP, MARGIN, SLATE, WIDTH, draftNotice, drawLineText, hexRgb, rule, type FlowGroup, type TemplateContext } from "./layout";
import { drawPlacements, paginateReportCard } from "./pagination";
import { getReportCardPdfTemplate } from "./registry";
import { fitPdfText, pdfTextWidth } from "./text";
import type { ReportCardDensity, ReportCardPdfBuildResult, ReportCardPdfOptions } from "./types";

function drawPageFurniture(page: PDFPage, ctx: TemplateContext, number: number, total: number) {
  const { card, bold, regular } = ctx;
  const indicator = "Page " + number + " of " + total;
  const size = 8.5;
  const right = MARGIN + WIDTH - pdfTextWidth(indicator, bold, size);
  if (number > 1) {
    drawLineText(page, fitPdfText(card.schoolName, bold, 10, WIDTH), MARGIN, MARGIN, bold, 10);
    const student = card.student.name + " (" + card.student.admissionNumber + ")";
    const classTerm = card.className + " · " + card.termName;
    const available = right - MARGIN - 32;
    const studentWidth = Math.min(available * 0.64, pdfTextWidth(fitPdfText(student, regular, size, available), regular, size));
    const studentText = fitPdfText(student, regular, size, studentWidth);
    const details = studentText + "  |  " + fitPdfText(classTerm, regular, size, available - studentWidth);
    drawLineText(page, details, MARGIN, MARGIN + 17, regular, size, SLATE);
    drawLineText(page, indicator, right, MARGIN + 17, bold, size, SLATE);
    rule(page, MARGIN, MARGIN + 33, WIDTH, ctx.accent, 0.9);
  }
  rule(page, MARGIN, A4[1] - 37, WIDTH);
  drawLineText(page, indicator, right, A4[1] - 31, bold, size, SLATE);
}

export async function renderReportCardPdf(
  reportCards: readonly ReportCardSheetData[],
  options: ReportCardPdfOptions = {},
  signal?: AbortSignal,
): Promise<ReportCardPdfBuildResult> {
  signal?.throwIfAborted();
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle("Student Report Cards");
  doc.setCreator("Melo");
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const loader = createPdfImageLoader(doc, signal);
  for (const card of reportCards) {
    loader.preload([card.schoolLogoUrl, card.student.photoUrl, card.classTeacherSignatureUrl, card.headTeacherSignatureUrl, card.schoolStampUrl]);
  }
  const studentSummaries: ReportCardPdfBuildResult["studentSummaries"] = [];
  let contentPages = 0;
  let blankPages = 0;
  for (const [index, card] of reportCards.entries()) {
    const images = {
      logo: await loader.embed(card.schoolLogoUrl),
      photo: await loader.embed(card.student.photoUrl),
      classTeacherSignature: await loader.embed(card.classTeacherSignatureUrl),
      signature: await loader.embed(card.headTeacherSignatureUrl),
      stamp: await loader.embed(card.schoolStampUrl),
    };
    signal?.throwIfAborted();
    const theme = deriveSchoolTheme(card.theme?.primaryColor, card.theme?.accentColor);
    const template = getReportCardPdfTemplate(options.templateId ?? card.templateId);
    const layout = options.layoutMode ?? "auto";
    const ctx: TemplateContext = {
      card, regular, bold, italic, images,
      density: layout === "compact" ? "compact" : "spacious",
      primary: hexRgb(theme["--school-primary"]),
      primaryContrast: hexRgb(theme["--school-primary-contrast"]),
      primaryInk: hexRgb(deriveReadableForeground(theme["--school-primary"])),
      accent: hexRgb(theme["--school-accent"]),
      accentContrast: hexRgb(theme["--school-accent-contrast"]),
      draftNotices: options.draftNoticesByStudentId?.[card.student._id] ?? [],
    };
    const continuationNotice = ctx.draftNotices.length ? draftNotice(ctx) : null;
    const continuationTop = CONTINUATION_TOP + (continuationNotice ? continuationNotice.height + 6 : 0);
    const plan = (density: ReportCardDensity) => {
      const { results, remarks, signatures } = template.buildSections({ ...ctx, density });
      const groups: FlowGroup[] = [...results, ...remarks, signatures];
      if (layout === "split_remarks" && remarks.length) {
        groups[results.length] = { ...remarks[0], startOnNewPage: true };
      }
      return paginateReportCard(groups, continuationTop);
    };
    let densityUsed = ctx.density;
    let pages = plan(densityUsed);
    if (layout === "auto" && pages.length > 1) {
      densityUsed = "compact";
      pages = plan(densityUsed);
    }
    for (const [pageIndex, placements] of pages.entries()) {
      const page = doc.addPage(A4);
      drawPageFurniture(page, ctx, pageIndex + 1, pages.length);
      if (pageIndex > 0) continuationNotice?.draw(page, CONTINUATION_TOP);
      drawPlacements(page, placements);
    }
    contentPages += pages.length;
    const blankBackInserted = Boolean(options.duplex && index < reportCards.length - 1 && pages.length % 2);
    if (blankBackInserted) {
      doc.addPage(A4);
      blankPages++;
    }
    studentSummaries.push({
      studentId: card.student._id,
      studentName: card.student.name,
      admissionNumber: card.student.admissionNumber,
      densityUsed, contentPages: pages.length, blankBackInserted,
    });
  }
  const bytes = await doc.save({ addDefaultPage: false, useObjectStreams: false });
  signal?.throwIfAborted();
  return { bytes, totalPages: contentPages + blankPages, contentPages, blankPages, studentSummaries };
}
