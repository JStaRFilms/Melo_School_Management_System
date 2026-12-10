"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReportCardSheetData } from "./ReportCardSheet";
import { ReportScoringPrintWarning } from "./ReportScoringPrintWarning";
import { A4_CSS_WIDTH, ReportCardPdfCanvasPreview } from "./ReportCardPdfCanvasPreview";
import { listReportCardPdfTemplates } from "../report-card-pdf/registry";
import type { ReportCardPdfBuildResult, ReportCardPdfOptions, ReportCardPrintLayoutMode, ReportCardTemplateId } from "../report-card-pdf/types";

export interface ReportCardPdfPrintViewProps {
  reportCards: ReportCardSheetData[];
  mode: "single" | "batch";
  /** Stable route/period key for preserving print settings while batch selection changes. */
  sessionKey?: string;
  allowLayoutControls?: boolean;
  initialTemplateId?: ReportCardTemplateId;
  draftNoticesByStudentId?: Record<string, string[]>;
  /** Optional confirmation gate for both printing and downloading. */
  onPrintRequest?: (proceed: () => void) => void;
  /** Fires when a requested export starts, after any confirmation. */
  onExport?: () => void;
  onBack?: () => void;
  backLabel?: string;
  title?: string;
}

type BatchTemplateChoice = "saved" | ReportCardTemplateId;

const layouts: { value: ReportCardPrintLayoutMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "compact", label: "Compact" },
  { value: "split_remarks", label: "Separate results & remarks" },
];
const button = "inline-flex min-h-11 items-center justify-center rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-extrabold text-ui-accent-fg hover:bg-ui-surface-subtle disabled:opacity-50";

export function ReportCardPdfPrintView(props: ReportCardPdfPrintViewProps) {
  const { reportCards, mode, sessionKey } = props;
  const lead = reportCards[0];
  const context = sessionKey
    ? JSON.stringify([mode, sessionKey])
    : mode === "batch"
      ? JSON.stringify([mode, lead?.classId, lead?.sessionName, lead?.termName])
      : JSON.stringify([mode, lead?.classId, lead?.sessionName, lead?.termName, lead?.student._id]);
  // Remount controls, pending confirmations, and output on a different report period or single student.
  return <PrintSession key={context} {...props} />;
}

function PrintSession({
  reportCards, mode, allowLayoutControls = false, initialTemplateId, draftNoticesByStudentId,
  onPrintRequest, onExport, onBack, backLabel = "Back", title,
}: ReportCardPdfPrintViewProps) {
  const templates = useMemo(() => listReportCardPdfTemplates(), []);
  const [templateChoice, setTemplateChoice] = useState<BatchTemplateChoice>();
  const [layout, setLayout] = useState<ReportCardPrintLayoutMode>("auto");
  const [duplex, setDuplex] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(0.75);
  const viewport = useRef<HTMLDivElement>(null);
  const batchSelectValue: BatchTemplateChoice = templateChoice ?? initialTemplateId ?? "saved";
  const singleSelectValue: ReportCardTemplateId =
    (templateChoice && templateChoice !== "saved" ? templateChoice : undefined) ??
    initialTemplateId ??
    reportCards[0]?.templateId ??
    "classic";
  const resolvedTemplateId: ReportCardTemplateId | undefined = !allowLayoutControls
    ? initialTemplateId
    : mode === "batch"
      ? (batchSelectValue === "saved" ? undefined : batchSelectValue)
      : (templateChoice && templateChoice !== "saved" ? templateChoice : initialTemplateId);
  const run = useMemo(() => ({
    cards: reportCards,
    options: {
      templateId: resolvedTemplateId,
      layoutMode: allowLayoutControls ? layout : "auto",
      duplex: allowLayoutControls && mode === "batch" && duplex,
      draftNoticesByStudentId,
    } satisfies ReportCardPdfOptions,
  }), [allowLayoutControls, draftNoticesByStudentId, duplex, layout, mode, reportCards, resolvedTemplateId]);
  const [build, setBuild] = useState<{ run: typeof run; result: ReportCardPdfBuildResult | null }>();
  useEffect(() => {
    if (!run.cards.length) return;
    const controller = new AbortController();
    void import("../report-card-pdf/engine")
      .then(({ renderReportCardPdf }) => renderReportCardPdf(run.cards, run.options, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setBuild({ run, result }); })
      .catch(() => { if (!controller.signal.aborted) setBuild({ run, result: null }); });
    return () => controller.abort();
  }, [run]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth) setFit(Math.min(1, Math.max(0.15, (element.clientWidth - 24) / A4_CSS_WIDTH)));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const result = build?.run === run ? build.result : null;
  const actualZoom = zoom ?? fit;
  const adjustZoom = (step: number) => setZoom(Math.max(0.15, Math.min(1.6, actualZoom + step)));
  const summary = result && (
    `${result.totalPages} ${result.totalPages === 1 ? "page" : "pages"}` +
    (mode === "batch" ? ` (${result.studentSummaries.length} ${result.studentSummaries.length === 1 ? "student" : "students"}` +
      (result.blankPages ? ` · includes ${result.blankPages} duplex blank ${result.blankPages === 1 ? "back" : "backs"}` : "") + ")" : "")
  );
  return <section aria-label={title ?? "Report card PDF"} className="space-y-3">
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ui-border bg-ui-surface p-2.5">
      {onBack && <button type="button" className={button} onClick={onBack}>{backLabel}</button>}
      {title && <h2 className="text-sm font-bold text-ui-fg">{title}</h2>}
      {allowLayoutControls && <>
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
          Template
          <select
            className={button}
            value={mode === "batch" ? batchSelectValue : singleSelectValue}
            onChange={(event) => {
              const raw = event.target.value;
              if (mode === "batch" && raw === "saved") {
                setTemplateChoice("saved");
                return;
              }
              const value = templates.find((item) => item.id === raw)?.id;
              if (value) setTemplateChoice(value);
            }}
          >
            {mode === "batch" && <option value="saved">Use each report&apos;s saved template</option>}
            {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
          Layout
          <select className={button} value={layout} onChange={(event) => {
            const value = layouts.find((item) => item.value === event.target.value)?.value;
            if (value) setLayout(value);
          }}>
            {layouts.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {mode === "batch" && <label className="flex items-center gap-2 text-sm text-ui-fg-muted">
          <input type="checkbox" checked={duplex} onChange={(event) => setDuplex(event.target.checked)} />
          Start each student on a new sheet (duplex printing)
        </label>}
      </>}
      <span role="status" className="rounded-full bg-ui-surface-subtle px-2.5 py-1 text-xs font-semibold text-ui-fg-muted">
        {summary ?? (!reportCards.length ? "No report cards" : build?.run === run ? "PDF unavailable" : "Building PDF…")}
      </span>
      <div role="group" aria-label="Zoom" className="flex items-center gap-1">
        <button type="button" aria-label="Zoom out" className={button} onClick={() => adjustZoom(-0.1)}>-</button>
        <span className="min-w-10 text-center text-xs tabular-nums">{Math.round(actualZoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" className={button} onClick={() => adjustZoom(0.1)}>+</button>
        <button type="button" className={button} onClick={() => setZoom(null)}>Fit</button>
      </div>
      {result ? <PdfActions result={result} cards={reportCards} mode={mode} onPrintRequest={onPrintRequest} onExport={onExport} />
        : <div className="ml-auto flex gap-2"><button type="button" className={button} disabled>Download PDF</button><button type="button" className={button} disabled>Print</button></div>}
    </div>
    <div ref={viewport} className="min-w-0">
      {result && <ReportCardPdfCanvasPreview bytes={result.bytes} pageCount={result.totalPages} zoom={actualZoom} />}
      {build?.run === run && !result && <p role="alert" className="p-3 text-sm text-status-error-fg">Could not build the report card PDF.</p>}
    </div>
  </section>;
}

function PdfActions({ result, cards, mode, onPrintRequest, onExport }: {
  result: ReportCardPdfBuildResult; cards: ReportCardSheetData[]; mode: "single" | "batch";
  onPrintRequest?: (proceed: () => void) => void;
  onExport?: () => void;
}) {
  const output = useRef<{ url?: string; cancelPrint?: () => void } | null>(null);
  const [pending, setPending] = useState<{ action: "print" | "download"; proceed: () => void }>();
  const [fallbackUrl, setFallbackUrl] = useState<string>();
  const [exportFailed, setExportFailed] = useState(false);
  useLayoutEffect(() => {
    const current: NonNullable<typeof output.current> = {};
    output.current = current;
    setFallbackUrl(undefined);
    setExportFailed(false);
    setPending(undefined);
    return () => {
      output.current = null;
      current.cancelPrint?.();
      if (current.url) URL.revokeObjectURL(current.url);
    };
  }, [result]);
  const warning = cards.find((card) => card.scoringPolicyWarning)?.scoringPolicyWarning;
  const lead = cards[0];
  const stem = mode === "batch" ? lead.className + "-report-cards" : "report-card-" + lead.student.admissionNumber;
  const filename = (stem.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 120) || "report-card") + ".pdf";
  const request = (action: "print" | "download") => {
    const current = output.current;
    const proceed = () => {
      if (!current || output.current !== current) return;
      setExportFailed(false);
      try {
        const url = current.url ??= URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: "application/pdf" }));
        if (action === "download") {
          const link = document.createElement("a");
          link.href = url;
          link.download = filename;
          document.body.append(link);
          link.click();
          link.remove();
        } else {
          setFallbackUrl(undefined);
          current.cancelPrint?.();
          current.cancelPrint = printPdf(url, () => setFallbackUrl(url));
        }
      } catch {
        setExportFailed(true);
        return;
      }
      onExport?.();
    };
    if (onPrintRequest) onPrintRequest(proceed);
    else if (warning) setPending({ action, proceed });
    else proceed();
  };
  return <div className="ml-auto flex flex-wrap items-center gap-2">
    <button type="button" className={button} onClick={() => request("download")}>Download PDF</button>
    <button type="button" className="inline-flex min-h-11 items-center rounded-lg bg-ui-accent px-3 text-xs font-extrabold text-ui-accent-contrast" onClick={() => request("print")}>Print</button>
    {exportFailed && <p role="alert" className="text-sm text-status-error-fg">Could not open the PDF.</p>}
    {fallbackUrl && <a className={button} href={fallbackUrl} target="_blank" rel="noopener noreferrer">Open PDF to print</a>}
    {pending && warning && <ReportScoringPrintWarning message={warning} action={pending.action}
      onCancel={() => setPending(undefined)} onContinue={() => {
        setPending(undefined);
        pending.proceed();
      }} />}
  </div>;
}

function printPdf(url: string, onPopupBlocked: () => void) {
  const openPdf = () => {
    const tab = window.open(url, "_blank");
    if (tab) tab.opener = null;
    else onPopupBlocked();
  };
  if (navigator.pdfViewerEnabled === false) {
    openPdf();
    return;
  }
  const frame = document.createElement("iframe");
  frame.title = "Report card PDF for printing";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: "fixed", width: "1px", height: "1px", opacity: "0", pointerEvents: "none", border: "0" });
  const cancel = () => {
    clearTimeout(timeout);
    frame.onload = null;
    frame.onerror = null;
    frame.remove();
  };
  const fallback = () => {
    cancel();
    openPdf();
  };
  const timeout = window.setTimeout(fallback, 4500);
  frame.onload = () => {
    clearTimeout(timeout);
    try {
      const viewer = frame.contentWindow;
      if (!viewer) throw new Error("PDF viewer is unavailable");
      viewer.focus();
      viewer.print();
    } catch {
      fallback();
    }
  };
  frame.onerror = fallback;
  frame.src = url;
  document.body.append(frame);
  return cancel;
}
