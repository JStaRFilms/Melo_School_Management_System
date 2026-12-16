import { buildAdditionalAssessments, buildComments } from "./classicRemarks";
import { buildExamination, buildResultSections, score } from "./examination";
import {
  A4, MARGIN, RULE, SLATE, WIDTH, atomicRow, draftNotice, drawImageInBox, drawLineText,
  printDate, rule, stack, textRow, wholeRow, type Block, type FlowGroup, type TemplateContext,
  type TextMetrics,
} from "./layout";
import type { ReportCardPdfTemplateDefinition } from "./registry";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import { fitPdfText, pdfTextWidth, wrapPdfText } from "./text";

function masthead(ctx: TemplateContext): FlowGroup {
  const { card, images, primary, primaryInk, accent, accentContrast, bold, regular, italic } = ctx;
  const compact = ctx.density === "compact";
  const crest = compact ? 36 : 46;
  const photo = compact ? 50 : 62;
  const x = MARGIN + crest + 12;
  const width = WIDTH - crest - photo - 24;
  const nameSize = compact ? 15 : 19;
  const name = textRow([{ text: card.schoolName, width, font: bold, color: primaryInk }], {
    x, size: nameSize, leading: nameSize + 3, padX: 0, padY: 0,
  });
  const details = [card.schoolAddress, card.schoolContact, card.schoolMotto].flatMap((value, index) =>
    value?.trim() ? [textRow([{ text: value, width, font: index === 2 ? italic : regular, color: SLATE }], {
      x, size: 8.5, leading: 11, padX: 0, padY: 0,
    })] : [],
  );
  const pill: Block = {
    height: 24,
    draw(page, top) {
      const title = "STUDENT REPORT CARD";
      const end = pdfTextWidth(title, bold, 8) + 16;
      page.drawSvgPath(`M 7 0 H ${end - 7} A 7 7 0 0 1 ${end - 7} 14 H 7 A 7 7 0 0 1 7 0 Z`, {
        x, y: A4[1] - top - 6, color: accent,
      });
      drawLineText(page, title, x + 8, top + 8, bold, 8, accentContrast);
    },
  };
  const copy = stack([wholeRow(name), ...details.map(wholeRow), pill]);
  const art: Block = {
    height: photo + 12,
    draw(page, top) {
      rule(page, MARGIN, top + 1, WIDTH - 74, primary, 2);
      rule(page, MARGIN + WIDTH - 74, top + 1, 74, accent, 2);
      for (const frame of [
        { image: images.logo, label: card.schoolName, left: MARGIN, side: crest },
        { image: images.photo, label: card.student.name, left: MARGIN + WIDTH - photo, side: photo },
      ]) {
        const { left, side, image } = frame;
        const inset = top + 11;
        page.drawRectangle({ x: left, y: A4[1] - inset - side, width: side, height: side, borderColor: RULE, borderWidth: 0.6 });
        if (image) drawImageInBox(page, image, left + 3, inset + 3, side - 6, side - 6);
        else {
          const label = fitPdfText(frame.label.trim().split(/\s+/).slice(0, 3)
            .map((word) => Array.from(word)[0] ?? "").join("").toUpperCase(), bold, 12, side - 6);
          drawLineText(page, label, left + (side - pdfTextWidth(label, bold, 12)) / 2, inset + (side - 12) / 2, bold, 12, primaryInk);
        }
      }
    },
  };
  const header: Block = {
    height: Math.max(art.height, copy.height + 11) + 6,
    draw(page, top) {
      art.draw(page, top);
      copy.draw(page, top + 11);
      rule(page, MARGIN, top + header.height, WIDTH);
    },
  };
  // Unusually long letterhead details can flow instead of making the masthead an oversized atomic row.
  return { rows: header.height <= 240 ? [atomicRow(header)] : [atomicRow(art), name, ...details, atomicRow(pill)] };
}

function studentDetails(ctx: TemplateContext, metrics: TextMetrics): FlowGroup {
  const { card, bold, regular, primary } = ctx;
  const summary = [
    ["Average", score(card.summary.averageScore)],
    ["Total", score(card.summary.totalScore)],
    ["Subjects recorded", `${card.summary.recordedSubjects} / ${card.summary.totalSubjects}`],
  ];
  const summaryRow = (values: string[], size: number, color?: typeof SLATE) => wholeRow(textRow(values.map((text) => ({
    text, width: WIDTH / 3, font: bold, color, align: "center",
  })), { size, leading: size + 2, padX: 6, padY: 3 }));
  const strip = stack([summaryRow(summary.map(([label]) => label), 8.5, SLATE), summaryRow(summary.map(([, value]) => value), 13)]);
  const bar: Block = {
    height: strip.height + 4,
    draw(page, top) {
      page.drawRectangle({ x: MARGIN, y: A4[1] - top - strip.height, width: WIDTH, height: strip.height, color: primary, opacity: 0.06 });
      strip.draw(page, top);
    },
  };
  const info = [
    ["Name", card.student.name, "Session", card.sessionName],
    ["Reg. No.", card.student.admissionNumber, "Term", card.termName],
    ["Class", card.className, "Next term begins", printDate(card.student.nextTermBegins)],
    ["House", card.student.houseName ?? "-", "", ""],
  ];
  return { rows: [atomicRow(bar), ...info.map((row) => textRow(row.map((text, i) => ({
    text, width: i % 2 === 0 ? 88 : WIDTH / 2 - 88, font: i % 2 === 0 ? bold : regular,
    color: i % 2 === 0 ? SLATE : undefined,
  })), { ...metrics, padY: ctx.density === "compact" ? 1 : 2, border: true }))] };
}

function signOff(ctx: TemplateContext): FlowGroup {
  const { card, images, bold, regular, accent } = ctx;
  const gutter = 20;
  const width = (WIDTH - 2 * gutter) / 3;
  const columns = [
    { label: "Class Teacher Signature / Date", image: images.classTeacherSignature, detail: card.certifiedAt == null ? null : `Issued: ${printDate(card.certifiedAt)}` },
    { label: `${card.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE} Signature`, image: images.signature, detail: card.headTeacherName },
    { label: "School Stamp", image: images.stamp },
  ].map(column => ({ ...column, lines: wrapPdfText(column.label, bold, 9, width) }));
  const extraHeight = (Math.max(...columns.map(column => column.lines.length)) - 1) * 11;
  return { rows: [atomicRow({
    height: 78 + extraHeight,
    draw(page, top) {
      rule(page, MARGIN, top + 4, WIDTH, accent, 0.9);
      for (const [index, { lines, image, detail }] of columns.entries()) {
        const x = MARGIN + index * (width + gutter);
        if (image) drawImageInBox(page, image, x, top + 10, width, 34);
        else rule(page, x, top + 44, width, SLATE);
        lines.forEach((line, row) => drawLineText(page, line, x, top + 50 + row * 11, bold, 9));
        if (detail) drawLineText(page, fitPdfText(detail, regular, 8.5, width), x, top + 64 + extraHeight, regular, 8.5, SLATE);
      }
    },
  })] };
}

export const modernTemplate: ReportCardPdfTemplateDefinition = {
  id: "modern",
  name: "Modern Editorial",
  description: "Clean editorial typography with subtle accent rules and airy section framing.",
  buildSections(ctx) {
    const compact = ctx.density === "compact";
    const metrics = { size: compact ? 8.5 : 9.5, leading: compact ? 11.5 : 14, padX: 6, padY: compact ? 2.4 : 4 };
    const title = wholeRow(textRow([{ text: "EXAMINATION DETAILS", width: WIDTH, font: ctx.bold, color: ctx.primaryInk }], {
      ...metrics, size: 11, leading: 14, padX: 0,
    }));
    const exam = buildExamination(ctx, metrics, {
      height: title.height + 5,
      draw(page, top) {
        title.draw(page, top);
        rule(page, MARGIN, top + title.height, WIDTH, ctx.accent, 0.9);
      },
    });
    const results = [masthead(ctx), studentDetails(ctx, metrics)];
    if (ctx.draftNotices.length) results.push({ rows: [atomicRow(draftNotice(ctx))] });
    results.push(...buildResultSections(ctx, metrics, exam));
    const remarksMetrics = { ...metrics, padX: 9, leading: compact ? 13 : 15 };
    return {
      results,
      remarks: [...buildAdditionalAssessments(ctx, remarksMetrics, true), ...buildComments(ctx, remarksMetrics, true)],
      signatures: signOff(ctx),
    };
  },
};
