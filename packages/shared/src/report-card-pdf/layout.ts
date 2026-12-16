import { rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import type { ReportCardSheetData } from "../components/ReportCardSheet";
import { pdfTextWidth, wrapPdfText } from "./text";
import type { ReportCardDensity } from "./types";

export const A4: [number, number] = [595.28, 841.89];
export const MARGIN = 32;
export const WIDTH = A4[0] - 2 * MARGIN;
export const BODY_BOTTOM = A4[1] - 47;
export const CONTINUATION_TOP = MARGIN + 42;

export const INK = rgb(0.06, 0.09, 0.16);
export const SLATE = rgb(0.2, 0.25, 0.33);
export const RULE = rgb(0.79, 0.83, 0.87);

export const hexRgb = (hex: string) => rgb(
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
);

export type Draw = (page: PDFPage, top: number) => void;
export type Block = { height: number; draw: Draw };
export type FlowRow = {
  lines: number;
  height: (count: number) => number;
  draw: (page: PDFPage, top: number, start: number, count: number) => void;
};
export type FlowGroup = {
  rows: FlowRow[];
  header?: (continued: boolean) => Block;
  keepTogether?: boolean;
  minLines?: number;
  startOnNewPage?: boolean;
};
export type TemplateContext = {
  card: ReportCardSheetData;
  density: ReportCardDensity;
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  primary: RGB;
  primaryContrast: RGB;
  primaryInk: RGB;
  accent: RGB;
  accentContrast: RGB;
  images: { logo: PDFImage | null; photo: PDFImage | null; classTeacherSignature: PDFImage | null; signature: PDFImage | null; stamp: PDFImage | null };
  draftNotices: string[];
};
export type TemplateSections = { results: FlowGroup[]; remarks: FlowGroup[]; signatures: FlowGroup };

export function drawLineText(
  page: PDFPage, text: string, x: number, top: number, font: PDFFont, size: number, color = INK,
) {
  if (text) page.drawText(text, { font, size, color, x, y: A4[1] - top - size });
}

export function rule(page: PDFPage, x: number, top: number, width: number, color = RULE, thickness = 0.55) {
  const y = A4[1] - top;
  page.drawLine({ start: { x, y }, end: { x: x + width, y }, color, thickness });
}

export function drawImageInBox(page: PDFPage, image: PDFImage, x: number, top: number, width: number, height: number) {
  const fitted = image.scaleToFit(width, height);
  page.drawImage(image, {
    ...fitted, x: x + (width - fitted.width) / 2,
    y: A4[1] - top - (height + fitted.height) / 2,
  });
}

export type TextMetrics = { size: number; leading: number; padX: number; padY: number };

export function printDate(value?: number | null) {
  return value == null ? "-" : new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).format(value);
}

export type Cell = { text: string; width: number; font: PDFFont; color?: RGB; align?: "center" | "right"; size?: number };

export function textRow(
  cells: Cell[],
  { size, leading, padX, padY, x = MARGIN, minLines = 1, border = false, fill, leftRule }: TextMetrics & {
    x?: number; minLines?: number; border?: boolean; fill?: RGB; leftRule?: RGB;
  },
): FlowRow {
  const wrapped = cells.map((cell) => ({
    ...cell,
    lines: wrapPdfText(cell.text, cell.font, cell.size ?? size, cell.width - 2 * padX),
  }));
  const width = cells.reduce((sum, cell) => sum + cell.width, 0);
  const height = (count: number) => count * leading + 2 * padY;
  return {
    lines: Math.max(minLines, ...wrapped.map((cell) => cell.lines.length)),
    height,
    draw(page, top, start, count) {
      if (fill) page.drawRectangle({ x, y: A4[1] - top - height(count), width, height: height(count), color: fill });
      let left = x;
      for (const cell of wrapped) {
        cell.lines.slice(start, start + count).forEach((line, index) => {
          const fontSize = cell.size ?? size;
          const spare = cell.width - 2 * padX - pdfTextWidth(line, cell.font, fontSize);
          const offset = cell.align === "center" ? spare / 2 : cell.align === "right" ? spare : 0;
          drawLineText(page, line, left + padX + offset, top + padY + index * leading, cell.font, fontSize, cell.color);
        });
        left += cell.width;
      }
      if (border) rule(page, x, top + height(count), width);
      if (leftRule) page.drawRectangle({ x, y: A4[1] - top - height(count), width: 1.5, height: height(count), color: leftRule });
    },
  };
}

export const wholeRow = (row: FlowRow): Block => ({
  height: row.height(row.lines),
  draw: (page, top) => row.draw(page, top, 0, row.lines),
});

export function stack(blocks: Block[]): Block {
  return {
    height: blocks.reduce((sum, block) => sum + block.height, 0),
    draw(page, top) {
      for (const block of blocks) {
        block.draw(page, top);
        top += block.height;
      }
    },
  };
}

export function draftNotice({ bold, draftNotices }: TemplateContext): Block {
  const color = hexRgb("#9f1239"); // Draft warning ink on white.
  const row = (text: string, title = false) => wholeRow(textRow([{ text, width: WIDTH, font: bold, color }], {
    size: title ? 10 : 9, leading: 11, padX: 4, padY: 2,
    fill: title ? hexRgb("#fff1f2") : undefined,
  }));
  return stack([row("Draft / Incomplete", true), ...draftNotices.map((reason) => row("- " + reason))]);
}

export const atomicRow = (block: Block): FlowRow => ({
  lines: 1, height: () => block.height, draw: block.draw,
});
