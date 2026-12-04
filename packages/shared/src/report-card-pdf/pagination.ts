import type { PDFPage } from "pdf-lib";
import { BODY_BOTTOM, CONTINUATION_TOP, MARGIN, type Block, type FlowGroup } from "./layout";

type Placement = { top: number; block: Block };
const GAP = 6;

export function paginateReportCard(groups: FlowGroup[], continuationTop = CONTINUATION_TOP) {
  const pages: Placement[][] = [[]];
  let page = pages[0];
  let top = MARGIN;
  const remaining = () => BODY_BOTTOM - top;
  const nextPage = () => {
    page = [];
    pages.push(page);
    top = continuationTop;
  };
  const place = (block: Block) => {
    page.push({ top, block });
    top += block.height;
  };

  for (const group of groups) {
    if (group.rows.length === 0) continue;
    if (group.startOnNewPage && page.length) nextPage();
    let continued = false;
    const initialHeader = group.header?.(false);
    const repeatHeader = group.header?.(true);
    let header = initialHeader;
    const headHeight = () => header?.height ?? 0;
    const first = group.rows[0];
    const freshCapacity = BODY_BOTTOM - continuationTop;
    const total = group.rows.reduce((sum, row) => sum + row.height(row.lines), headHeight());
    const minLines = (lines: number) => Math.min(lines, group.minLines ?? 1);
    const firstHeight = headHeight() + first.height(first.lines);
    const minimum = group.keepTogether && total <= freshCapacity ? total
      : firstHeight <= freshCapacity ? firstHeight : headHeight() + first.height(minLines(first.lines));
    if (page.length && remaining() < minimum + GAP) nextPage();
    if (page.length) top += GAP;

    for (const row of group.rows) {
      let start = 0;
      while (start < row.lines) {
        const left = row.lines - start;
        const freshRoom = freshCapacity - (repeatHeader?.height ?? 0);
        const room = remaining() - headHeight();

        if (
          page.length && row.height(left) > room &&
          (row.height(left) <= freshRoom || row.height(minLines(left)) > room)
        ) {
          nextPage();
          header = continued ? repeatHeader : initialHeader;
          continue;
        }

        let count = left;
        while (count > 1 && row.height(count) > room) count--;
        // Do not strand a single line of a paragraph on the following page.
        if (group.minLines && left - count === 1 && count > group.minLines) count--;
        if (header) place(header);
        header = undefined;
        const offset = start;
        place({
          height: row.height(count),
          draw: (pdfPage, y) => row.draw(pdfPage, y, offset, count),
        });
        continued = true;
        start += count;
        if (start < row.lines) {
          nextPage();
          header = repeatHeader;
        }
      }
    }
  }
  return pages;
}

export function drawPlacements(page: PDFPage, placements: Placement[]) {
  for (const { top, block } of placements) block.draw(page, top);
}
