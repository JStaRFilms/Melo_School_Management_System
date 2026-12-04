import type { PDFFont } from "pdf-lib";

const substitutions: Record<string, string> = {
  "₦": "NGN ", "—": "-", "–": "-", "−": "-", "‘": "'", "’": "'",
  "“": '"', "”": '"', "•": "-", "…": "...", " ": " ",
};
// Printable Windows-1252 (excluding soft hyphen) as supported by the standard fonts.
const winAnsi = /^[\x20-\x7E\xA0-\xAC\xAE-\xFF€‚ƒ„†‡ˆ‰Š‹ŒŽ˜™š›œžŸ]$/;

export function sanitizePdfText(text: string): string {
  return Array.from(text.normalize("NFC").replace(/\r\n?/g, "\n"), (char) => {
    if (char in substitutions) return substitutions[char];
    if (char === "\n") return char;
    if (/\s/u.test(char)) return " ";
    if (winAnsi.test(char)) return char;
    const simplified = char.normalize("NFKD").replace(/\p{Mark}/gu, "");
    return simplified && [...simplified].every((part) => winAnsi.test(part))
      ? simplified
      : "?";
  }).join("");
}

const glyphWidths = new WeakMap<PDFFont, Map<string, number>>();

export function pdfTextWidth(text: string, font: PDFFont, size: number) {
  // Standard-font widthOfTextAtSize kerns pairs, but drawText emits an unkerned PDF text run.
  let widths = glyphWidths.get(font);
  if (!widths) {
    widths = new Map();
    glyphWidths.set(font, widths);
  }
  let width = 0;
  for (const glyph of text) {
    let advance = widths.get(glyph);
    if (advance === undefined) {
      advance = font.widthOfTextAtSize(glyph, 1);
      widths.set(glyph, advance);
    }
    width += advance;
  }
  return width * size;
}

export function wrapPdfText(value: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (line: string) => pdfTextWidth(line, font, size) <= width;
  return sanitizePdfText(value).split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.trim().split(/ +/)) {
      const combined = line ? line + " " + word : word;
      if (fits(combined)) {
        line = combined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      if (fits(word)) {
        line = word;
        continue;
      }
      for (const char of word) {
        if (line && !fits(line + char)) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
    return lines;
  });
}

export function fitPdfText(value: string, font: PDFFont, size: number, width: number) {
  const text = sanitizePdfText(value).replace(/\n/g, " ");
  if (pdfTextWidth(text, font, size) <= width) return text;
  if (pdfTextWidth("...", font, size) > width) return "";
  let prefix = "";
  for (const char of text) {
    if (pdfTextWidth(prefix + char + "...", font, size) > width) break;
    prefix += char;
  }
  return prefix.trimEnd() + "...";
}
