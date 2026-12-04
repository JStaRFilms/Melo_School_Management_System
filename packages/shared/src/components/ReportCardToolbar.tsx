"use client";

import React from "react";

type ReportCardViewMode = "digital" | "print";
const viewOptions = [
  { mode: "digital", label: "Results" },
  { mode: "print", label: "Print View" },
] as const;

interface ReportCardToolbarProps {
  studentName: string;
  backHref: string;
  onPrint?: () => void;
  isPrintBlocked?: boolean;
  viewMode?: ReportCardViewMode;
  onViewModeChange?: (mode: ReportCardViewMode) => void;
  printLabel?: string;
  hidePrintAction?: boolean;
}

export function ReportCardToolbar({
  studentName,
  backHref,
  onPrint,
  isPrintBlocked = false,
  viewMode,
  onViewModeChange,
  printLabel = "Export / Print",
  hidePrintAction = false,
}: ReportCardToolbarProps) {
  return (
    <div
      className="rc-no-print"
      style={{
        maxWidth: viewMode ? "72rem" : "210mm",
        margin: "0 auto",
        padding: "16px 8px 12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 12,
      }}
    >
      <div>
        <p
          style={{
            fontSize: 10,
            fontWeight: 900,
            textTransform: "uppercase",
            letterSpacing: "0.16em",
            color: "#94a3b8",
            margin: 0,
          }}
        >
          Report Card
        </p>
        <h1
          style={{
            fontSize: 18,
            fontWeight: 800,
            color: "#0f172a",
            margin: "2px 0 0",
            letterSpacing: "-0.02em",
          }}
        >
          {studentName}
        </h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {viewMode && onViewModeChange && (
          <div role="group" aria-label="Report card view" className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            {viewOptions.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewMode === mode}
                disabled={mode === "print" && isPrintBlocked}
                onClick={() => onViewModeChange(mode)}
                className={`rounded-md px-2.5 py-1.5 text-sm font-semibold disabled:opacity-50 ${viewMode === mode ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <a
          href={backHref}
          style={{
            display: "inline-flex",
            alignItems: "center",
            height: 36,
            padding: "0 16px",
            borderRadius: 8,
            border: "1px solid #e2e8f0",
            fontSize: 13,
            fontWeight: 600,
            color: "#475569",
            textDecoration: "none",
            background: "white",
          }}
        >
          Back
        </a>
        {!hidePrintAction && <button
          type="button"
          disabled={isPrintBlocked}
          onClick={onPrint ?? (() => window.print())}
          style={{
            display: "inline-flex",
            alignItems: "center",
            height: 36,
            padding: "0 20px",
            borderRadius: 8,
            border: "none",
            fontSize: 13,
            fontWeight: 700,
            color: "white",
            background: isPrintBlocked ? "#94a3b8" : "#0f172a",
            cursor: isPrintBlocked ? "not-allowed" : "pointer",
            opacity: isPrintBlocked ? 0.9 : 1,
          }}
        >
          {isPrintBlocked ? "Print blocked" : printLabel}
        </button>}
      </div>
    </div>
  );
}

interface ReportCardPrintBlockedNoticeProps {
  message?: string;
}

export function ReportCardPrintBlockedNotice({
  message = "Printing is blocked until missing prior-term scores are entered and annual averages are complete for all cumulative subjects.",
}: ReportCardPrintBlockedNoticeProps) {
  return (
    <div
      className="rc-no-print"
      style={{
        maxWidth: "210mm",
        margin: "0 auto 12px",
        padding: "12px 14px",
        borderRadius: 12,
        border: "1px solid #fecaca",
        background: "#fff1f2",
        color: "#9f1239",
        fontSize: 13,
        fontWeight: 700,
      }}
    >
      {message}
    </div>
  );
}