import { resolveGradeColor } from "../exam-recording/grade-policy";
import {
  A4, MARGIN, SLATE, WIDTH, hexRgb, rule, stack, textRow, wholeRow,
  type Block, type Cell, type FlowGroup, type TemplateContext, type TextMetrics,
} from "./layout";
import { fitPdfText } from "./text";

const TABLE_HEAD = hexRgb("#edf1f5"); // Neutral print ruling, not tenant branding.
const WARNING = hexRgb("#9f1239"); // Incomplete-result ink on white.

export const score = (value?: number | null) => value == null ? "-" : value.toFixed(2);

export function buildExamination(ctx: TemplateContext, metrics: TextMetrics, title: Block): FlowGroup {
  const { card, bold, regular } = ctx;
  const { ca1Max, ca2Max, ca3Max, examMax } = card.assessmentConfig;
  const cumulative = card.resultCalculationMode === "cumulative_annual";
  const weights = cumulative ? [19.3, 6.8, 6.8, 6.8, 6.8, 8, 8, 8, 8, 6, 15.5] : [27, 9, 9, 9, 10, 10, 7, 19];
  const widths = weights.map((weight) => WIDTH * weight / 100);
  const headerMetrics = { size: 8, leading: 10, padX: cumulative ? 2.5 : 3, padY: 3 };
  const rowMetrics = cumulative ? { ...metrics, padX: Math.min(metrics.padX, 2.5) } : metrics;
  const gradeIndex = weights.length - 2;
  const annualIndex = cumulative ? 8 : -1;
  const cells = (values: string[], heading: boolean, gradeColor?: Cell["color"]): Cell[] =>
    values.map((text, index) => ({
      text,
      width: widths[index],
      font: heading || index === 0 || index === 5 || index === annualIndex || index === gradeIndex ? bold : regular,
      align: index === 0 || index === weights.length - 1 ? undefined : "center",
      color: index === gradeIndex ? gradeColor : undefined,
    }));
  const assessments = [
    "CA1 (" + ca1Max + "%)", "CA2 (" + ca2Max + "%)", "CA3 (" + ca3Max + "%)",
    "Exam (" + examMax + "%)", "Total (100%)",
  ];
  const labels = ["Subject", ...assessments, ...(cumulative ? ["1st Term", "2nd Term", "Annual"] : []), "Grade", "Remark"];
  const rows = cumulative
    ? cumulativeHeader(ctx, labels, widths, headerMetrics)
    : [wholeRow(textRow(cells(labels, true), { ...headerMetrics, fill: TABLE_HEAD, border: true }))];

  return {
    header: () => stack([title, ...rows]),
    rows: card.results.length ? card.results.map((result) => {
      const annual = result.calculationMode === "cumulative_annual";
      const missing = cumulative && annual && Boolean(result.missingHistoricalTerms?.length);
      const incomplete = annual && result.isCumulativeComplete === false;
      const hasCurrentMarks = result.isRecorded && !(annual && result.currentTermTotal === null);
      const totalValue = cumulative
        ? (annual ? (result.currentTermTotal ?? null) : (hasCurrentMarks ? (result.currentTermTotal ?? result.total) : null))
        : (result.isRecorded ? result.total : null);
      const annualValue = annual && !incomplete ? (result.annualAverage ?? result.total) : null;
      const grade = !result.isRecorded || incomplete ? "-" : result.gradeLetter || "-";
      const remark = incomplete ? "Pending prior-term scores" : !result.isRecorded ? "Pending" : result.remark;
      return textRow(cells([
        result.subjectName + (missing ? " *" : ""),
        score(hasCurrentMarks ? result.ca1 : null),
        score(hasCurrentMarks ? result.ca2 : null),
        score(hasCurrentMarks ? result.ca3 : null),
        score(hasCurrentMarks ? result.examScore : null),
        score(totalValue),
        ...(cumulative ? [score(annual ? result.firstTermTotal : null), score(annual ? result.secondTermTotal : null), score(annualValue)] : []),
        grade, remark,
      ], false, grade === "-" || grade === "—" || grade === "–" ? SLATE : hexRgb(resolveGradeColor(grade, card.gradingPolicy?.bands))), {
        ...rowMetrics, border: true,
      });
    }) : [textRow([{ text: "No subjects recorded.", width: WIDTH, font: regular }], metrics)],
  };
}

function cumulativeHeader(ctx: TemplateContext, labels: string[], widths: number[], metrics: TextMetrics): Block[] {
  const { bold, card } = ctx;
  const middle = widths.slice(1, 6).reduce((sum, width) => sum + width, 0);
  const left = MARGIN + widths[0];
  const term = fitPdfText(card.termName, bold, metrics.size, middle - 2 * metrics.padX);
  const column = (text: string, width: number, align?: "center"): Cell => ({ text, width, font: bold, align });
  const trailing = labels.slice(6);
  const middleRows = stack([
    wholeRow(textRow([column(term, middle, "center")], { ...metrics, x: left, border: true })),
    wholeRow(textRow(labels.slice(1, 6).map((label, i) => column(label, widths[i + 1], "center")), { ...metrics, x: left })),
  ]);
  const outerRows = [
    wholeRow(textRow([column(labels[0], widths[0])], metrics)),
    wholeRow(textRow(trailing.map((label, i) => column(label, widths[i + 6], i === trailing.length - 1 ? undefined : "center")), { ...metrics, x: left + middle })),
  ];
  const height = Math.max(middleRows.height, ...outerRows.map((block) => block.height));
  return [{
    height,
    draw(page, top) {
      page.drawRectangle({ x: MARGIN, y: A4[1] - top - height, width: WIDTH, height, color: TABLE_HEAD });
      middleRows.draw(page, top);
      for (const block of outerRows) block.draw(page, top + (height - block.height) / 2);
      rule(page, MARGIN, top + height, WIDTH);
    },
  }];
}

export function buildResultSections(ctx: TemplateContext, metrics: TextMetrics, examination: FlowGroup): FlowGroup[] {
  const { card, bold, regular } = ctx;
  const results: FlowGroup[] = [];
  const notice = (text: string, color = SLATE) => textRow([{ text, width: WIDTH, font: bold, color }], metrics);
  if (
    card.gradingPolicy?.source === "current" ||
    (card.gradingPolicy?.source === "historical_missing" && card.certifiedAt === undefined)
  ) {
    results.push({ rows: [notice("Uncertified preview")] });
  }
  results.push(examination);
  if (card.resultCalculationMode === "cumulative_annual" && card.results.some((row) =>
    row.calculationMode === "cumulative_annual" && row.missingHistoricalTerms?.length,
  )) results.push({ rows: [notice("Rows marked * are missing prior-term scores. The annual grade is incomplete until those scores are entered.", WARNING)] });
  if (card.gradingPolicy?.bands.length) {
    const legend = card.gradingPolicy.bands.map((band) =>
      band.gradeLetter + " " + band.minScore + "-" + band.maxScore + (band.remark ? " " + band.remark : ""),
    ).join("  |  ");
    results.push({
      header: () => wholeRow(notice("Grading Scale Key")),
      rows: [textRow([{ text: legend, width: WIDTH, font: regular }], metrics)],
    });
  }
  return results;
}
