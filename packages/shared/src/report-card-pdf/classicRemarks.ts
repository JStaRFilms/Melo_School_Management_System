import {
  MARGIN, SLATE, WIDTH, atomicRow, stack, textRow, wholeRow, type FlowGroup, type TemplateContext, type TextMetrics,
} from "./layout";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import { fitPdfText, pdfTextWidth, sanitizePdfText } from "./text";

export function buildAdditionalAssessments(ctx: TemplateContext, metrics: TextMetrics, editorial = false): FlowGroup[] {
  const { card, bold, regular, italic } = ctx;
  const leftRule = editorial ? ctx.accent : undefined;
  const label = (text: string, width = WIDTH, x = MARGIN) => textRow([
    { text, width, font: bold, color: editorial ? ctx.primaryInk : SLATE },
  ], { ...metrics, x, leftRule });
  const item = (name: string, value: string, width = WIDTH, x = MARGIN) => textRow([
    { text: name, width: width * 0.46, font: regular },
    { text: value, width: width * 0.54, font: regular },
  ], { ...metrics, x, border: true, leftRule });
  const brief = (text: string, continued: boolean) => {
    const suffix = continued ? " (continued)" : "";
    const available = WIDTH - 2 * metrics.padX - pdfTextWidth(suffix, bold, metrics.size);
    return fitPdfText(text, bold, metrics.size, available) + suffix;
  };
  const groups: FlowGroup[] = [];
  for (const bundle of card.extras ?? []) {
    const bundleName = bundle.bundleName.trim();
    const name = !bundleName || /^report card extras$/i.test(bundleName) ? "Additional Assessment" : bundleName;
    if (!bundle.sections.length) {
      groups.push({ rows: [label(name)] });
      continue;
    }
    const sections = bundle.sections.map((section) => {
      const heading = section.sectionLabel.trim() || name;
      const items = section.items.length
        ? section.items.map(({ label, printValue }) => [label, printValue ?? "-"] as const)
        : [["No assessments recorded.", ""]] as const;
      return { heading, items };
    });
    const gutter = 14;
    const half = (WIDTH - gutter) / 2;
    const position = (index: number) => MARGIN + index * (half + gutter);
    const column = (section: typeof sections[number], index: number) => stack([
      wholeRow(label(section.heading, half, position(index))),
      ...section.items.map(([key, value]) => wholeRow(item(key, value, half, position(index)))),
    ]);
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const next = sections[i + 1];
      const caption = name === section.heading ? name : name + " / " + section.heading;
      if (!editorial && next && section.items.length <= 5 && next.items.length <= 5 && label(name).lines === 1) {
        const columns = [column(section, 0), column(next, 1)];
        const height = Math.max(...columns.map((col) => col.height));
        if (height <= 112) {
          groups.push({
            header: () => wholeRow(label(name)),
            rows: [atomicRow({ height, draw: (page, top) => columns.forEach((col) => col.draw(page, top)) })],
          });
          i++;
          continue;
        }
      }
      const rows = section.items.map(([key, value]) => item(key, value));
      if (brief(caption, false) !== sanitizePdfText(caption)) {
        rows.unshift(textRow([{ text: caption, width: WIDTH, font: italic }], { ...metrics, leftRule }));
      }
      groups.push({
        header: (continued) => wholeRow(label(brief(caption, continued))),
        rows,
        keepTogether: rows.reduce((sum, row) => sum + row.height(row.lines), 0) <= 112,
      });
    }
  }
  return groups;
}

export function buildComments(ctx: TemplateContext, metrics: TextMetrics, editorial = false): FlowGroup[] {
  const { card, bold, regular } = ctx;
  const rowStyle = { ...metrics, padY: editorial ? 2 : 1, leftRule: editorial ? ctx.accent : undefined };
  const comments = [
    ["Class Teacher Name", card.classTeacherName],
    ["Class Teacher Comment", card.classTeacherComment],
    [`${card.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE} Comment`, card.headTeacherComment],
  ];
  return comments.flatMap(([label, value]) => !value?.trim() ? [] : [{
    minLines: 3,
    header: (continued: boolean) => wholeRow(textRow([
      { text: label + (continued ? " (continued)" : ""), width: WIDTH, font: bold, color: editorial ? ctx.primaryInk : undefined },
    ], rowStyle)),
    rows: [textRow([{ text: value.trim().replace(/(?:\r?\n[\t ]*){3,}/g, "\n\n"), width: WIDTH, font: regular }], rowStyle)],
  }]);
}
