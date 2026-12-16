"use client";

import type { ReactNode } from "react";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { workspacePrimaryClass } from "./WorkspaceRecords";

/** An A4 document with one copy of its content for preview and printing. */
export function PrintPreview({ title, onClose, document, children }: {
  title: string;
  onClose: () => void;
  document?: ReactNode;
  children?: ReactNode;
}) {
  return <WorkspaceDialog title={title} description="Preview · A4 portrait" onClose={onClose} placement="print"
    headerAction={<button type="button" className={workspacePrimaryClass} disabled={!document} onClick={() => window.print()}>Print / Save PDF</button>}>
    <div className="mx-auto max-w-[794px] space-y-2.5">
      {document && <article className="workspace-print-paper rounded border p-2 text-xs leading-snug sm:px-6 sm:py-5">{document}</article>}
      {children && <div className="print:hidden">{children}</div>}
    </div>
    <style>{`
      .workspace-print-paper {
        color-scheme: light;
        color: var(--melo-document-ink);
        background: var(--melo-document-paper);
        border-color: var(--melo-document-rule);
      }
      @media print {
        @page { size: A4 portrait; margin: 12mm; }
        html:has(.workspace-print-paper) { color-scheme: light; background: white; }
        body:has(.workspace-print-paper) :not(.workspace-print-paper, .workspace-print-paper *, :has(.workspace-print-paper)) { display: none !important; }
        body:has(.workspace-print-paper), body :has(.workspace-print-paper), .workspace-print-paper {
          display: block !important; position: static !important; inset: auto !important;
          overflow: visible !important; min-height: 0 !important; height: auto !important; max-height: none !important;
          width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 !important;
          transform: none !important; box-shadow: none !important; border: 0 !important; background: white !important;
        }
        .workspace-print-dialog::backdrop { display: none; }
        .workspace-print-paper * { color: black !important; background: transparent !important; border-color: #777 !important; }
        .workspace-print-paper thead { display: table-header-group; }
        .workspace-print-paper tr { break-inside: avoid; }
        .workspace-print-paper h2, .workspace-print-paper h3, .workspace-print-paper caption { break-after: avoid; }
      }
    `}</style>
  </WorkspaceDialog>;
}
