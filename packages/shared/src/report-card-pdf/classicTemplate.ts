import { buildExamination, buildResultSections, score } from "./examination";
import { buildAdditionalAssessments, buildComments } from "./classicRemarks";
import {
  A4, MARGIN, SLATE, WIDTH, atomicRow, draftNotice, drawImageInBox, drawLineText, printDate, rule,
  stack, textRow, wholeRow, type Block, type FlowGroup, type TemplateContext,
} from "./layout";
import type { ReportCardPdfTemplateDefinition } from "./registry";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import { fitPdfText, pdfTextWidth, wrapPdfText } from "./text";

function classicMetrics({ density }: TemplateContext) {
  return density === "compact"
    ? { size: 8.5, leading: 11, padX: 4, padY: 2.3 }
    : { size: 9.5, leading: 13, padX: 5, padY: 4.3 };
}

function header(ctx: TemplateContext): FlowGroup {
  const { card, images, primary, regular, bold, italic } = ctx;
  const compact = ctx.density === "compact";
  const side = compact ? 54 : 68;
  const center = WIDTH - 2 * side;
  const titleSize = compact ? 15 : 18;
  const content = [
    card.schoolAddress, card.schoolContact, card.schoolMotto,
  ].filter((s): s is string => Boolean(s?.trim()));
  const heading = textRow(
    [{ text: card.schoolName, width: center, font: bold, align: "center" }],
    { x: MARGIN + side, size: titleSize, leading: titleSize + 3, padX: 4, padY: 2 },
  );
  const headline = wholeRow(heading);
  const artHeight = side - 9;
  const bannerRows = [
    ...content.map((line) => textRow([{ text: line, width: center, font: italic, align: "center" }], {
      x: MARGIN + side, size: 8.5, leading: 11, padX: 4, padY: 0,
    })),
    textRow([{ text: "Student Report Card", width: center, font: bold, color: ctx.primaryContrast, align: "center" }], {
      x: MARGIN + side, size: 9, leading: 11, padX: 4, padY: 3, fill: primary,
    }),
  ];
  const intro = stack([headline, ...bannerRows.map(wholeRow)]);
  const initials = (name: string) => fitPdfText(name.trim().split(/\s+/).slice(0, 3)
    .map((part) => Array.from(part)[0] ?? "").join("").toUpperCase(), bold, 12, artHeight - 6);
  const art: Block = {
    height: artHeight + 6,
    draw(page, top) {
      for (const { image, x, label } of [
        { image: images.logo, x: MARGIN, label: initials(card.schoolName) },
        { image: images.photo, x: MARGIN + WIDTH - side + 9, label: initials(card.student.name) },
      ]) {
        if (image) drawImageInBox(page, image, x, top, artHeight, artHeight);
        else {
          page.drawRectangle({ x, y: A4[1] - top - artHeight, width: artHeight, height: artHeight, borderColor: primary, borderWidth: 0.65 });
          const width = pdfTextWidth(label, bold, 12);
          drawLineText(page, label, x + (artHeight - width) / 2, top + (artHeight - 12) / 2, bold, 12, SLATE);
        }
      }
    },
  };
  const masthead: Block = {
    height: Math.max(art.height, intro.height),
    draw(page, top) {
      art.draw(page, top);
      intro.draw(page, top);
      rule(page, MARGIN, top + masthead.height, WIDTH, ctx.accent, 1.2);
    },
  };
  const info = [
    ["Name", card.student.name, "House", card.student.houseName ?? "-"],
    ["Reg. No.", card.student.admissionNumber, "Next term begins", printDate(card.student.nextTermBegins)],
    ["Class", card.className, "Average", score(card.summary.averageScore)],
    ["Session", card.sessionName, "Total", score(card.summary.totalScore)],
    ["Term", card.termName, "Subjects recorded", card.summary.recordedSubjects + " / " + card.summary.totalSubjects],
  ];
  return {
    rows: [
      // Oversized school details still flow instead of pushing the masthead past A4.
      ...(masthead.height <= 240 ? [atomicRow(masthead)] : [atomicRow(art), heading, ...bannerRows]),
      ...info.map((row) => textRow(row.map((text, i) => ({
        text, width: i % 2 === 0 ? 89 : WIDTH / 2 - 89, font: i % 2 === 0 ? bold : regular,
      })), { ...classicMetrics(ctx), padY: compact ? 1.6 : 2.6, border: true })),
    ],
  };
}

function signatures(ctx: TemplateContext): FlowGroup {
  const { bold, regular, card, images } = ctx;
  const first = MARGIN;
  const second = MARGIN + WIDTH * 0.35;
  const third = MARGIN + WIDTH * 0.71;
  const date = card.certifiedAt == null ? null : "Issued: " + printDate(card.certifiedAt);
  const name = card.headTeacherName?.trim();
  const authorityLines = wrapPdfText(`${card.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE} Signature`, bold, 8.5, 152);
  const extraHeight = (authorityLines.length - 1) * 11;
  return { rows: [atomicRow({
    height: (name || date ? 77 : 61) + extraHeight,
    draw(page, top) {
      rule(page, MARGIN, top, WIDTH, ctx.accent, 1.2);
      if (images.classTeacherSignature) drawImageInBox(page, images.classTeacherSignature, first, top + 4, 148, 29);
      if (images.signature) drawImageInBox(page, images.signature, second, top + 4, 152, 29);
      if (images.stamp) drawImageInBox(page, images.stamp, third, top + 4, 126, 32);
      rule(page, first, top + 37, 148);
      rule(page, second, top + 37, 152);
      rule(page, third, top + 37, 126);
      drawLineText(page, "Class Teacher Signature / Date", first, top + 41, bold, 8.5);
      authorityLines.forEach((line, index) => drawLineText(page, line, second, top + 41 + index * 11, bold, 8.5));
      drawLineText(page, "School Stamp", third, top + 41, bold, 8.5);
      if (date) drawLineText(page, date, first, top + 56, regular, 8.5, SLATE);
      if (name) drawLineText(page, fitPdfText(name, regular, 8.5, 152), second, top + 56 + extraHeight, regular, 8.5, SLATE);
    },
  })] };
}

export const classicTemplate: ReportCardPdfTemplateDefinition = {
  id: "classic",
  name: "Classic Academic",
  description: "A structured academic report with ruled tables and space for signatures.",
  buildSections(ctx) {
    const { bold } = ctx;
    const metrics = classicMetrics(ctx);
    const title = wholeRow(textRow([{ text: "Examination Details", width: WIDTH, font: bold, color: ctx.primaryContrast }], {
      ...metrics, fill: ctx.primary,
    }));
    const results = [header(ctx)];
    if (ctx.draftNotices.length) results.push({ rows: [atomicRow(draftNotice(ctx))] });
    results.push(...buildResultSections(ctx, metrics, buildExamination(ctx, metrics, title)));
    return {
      results, remarks: [...buildAdditionalAssessments(ctx, metrics), ...buildComments(ctx, metrics)],
      signatures: signatures(ctx),
    };
  },
};
