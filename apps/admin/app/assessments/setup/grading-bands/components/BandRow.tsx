"use client";
import { GradeColorControl } from "./GradeColorControl";
import { gradeDisplayColor } from "@school/shared/exam-recording";

import { Trash2 } from "lucide-react";
import type { GradingBandDraft } from "@/types";

interface BandRowProps {
  band: GradingBandDraft;
  index: number;
  hasError: boolean;
  hasNameError?: boolean;
  hasRangeError?: boolean;
  onChange: (
    index: number,
    field: keyof GradingBandDraft,
    value: string | number,
  ) => void;
  onDelete: (index: number) => void;
}

export function BandRow({
  band,
  index,
  hasError,
  hasNameError,
  hasRangeError,
  onChange,
  onDelete,
}: BandRowProps) {
  const badgeClass = "";

  return (
    <tr
      className={`group hover:bg-ui-surface-subtle transition-colors ${hasError ? "bg-status-error-bg" : ""}`}
    >
      <td className="p-2.5 px-6">
        <input
          type="text"
          aria-label={`Grade label for tier ${index + 1}`}
          aria-invalid={hasNameError}
          style={{ color: gradeDisplayColor(band.colorHex) }}
          value={band.gradeLetter}
          onChange={(e) => {
            const nextValue = e.target.value.toUpperCase().replace(/\s+/g, "");
            onChange(index, "gradeLetter", nextValue);
          }}
          placeholder="?"
          maxLength={4}
          spellCheck={false}
          className={`w-12 h-9 px-0 text-center uppercase font-bold tracking-widest rounded-lg border bg-ui-surface transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none ${badgeClass} ${
            hasNameError
              ? "border-status-error-border bg-status-error-bg text-status-error-fg ring-1 ring-status-error-border"
              : "border-ui-border"
          }`}
          title={hasNameError ? "Duplicate or missing grade label" : undefined}
        />
      </td>
      <td className="p-2.5">
        <div className="flex items-center gap-1">
          <input
            type="number"
            aria-label={`Minimum score for tier ${index + 1}`}
            aria-invalid={hasRangeError}
            value={band.minScore ?? ""}
            onChange={(e) => {
              const v =
                e.target.value === "" ? null : parseInt(e.target.value, 10);
              onChange(index, "minScore", v as number);
            }}
            min={0}
            max={100}
            placeholder="0"
            className={`w-14 h-9 text-center font-mono font-bold text-[11px] rounded-lg border bg-ui-surface transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none ${
              hasRangeError
                ? "border-status-error-border bg-status-error-bg text-status-error-fg ring-1 ring-status-error-border"
                : "border-ui-border"
            }`}
            title={
              hasRangeError
                ? "Invalid, duplicate, or overlapping score range"
                : undefined
            }
          />
          <span className="text-ui-fg-muted font-bold px-0.5">&ndash;</span>
          <input
            type="number"
            aria-label={`Maximum score for tier ${index + 1}`}
            aria-invalid={hasRangeError}
            value={band.maxScore ?? ""}
            onChange={(e) => {
              const v =
                e.target.value === "" ? null : parseInt(e.target.value, 10);
              onChange(index, "maxScore", v as number);
            }}
            min={0}
            max={100}
            placeholder="100"
            className={`w-14 h-9 text-center font-mono font-bold text-[11px] rounded-lg border bg-ui-surface transition-all focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 outline-none ${
              hasRangeError
                ? "border-status-error-border bg-status-error-bg text-status-error-fg ring-1 ring-status-error-border"
                : "border-ui-border"
            }`}
            title={
              hasRangeError
                ? "Invalid, duplicate, or overlapping score range"
                : undefined
            }
          />
        </div>
      </td>
      <td className="p-2.5">
        <input
          type="text"
          aria-label={`Remark for tier ${index + 1}`}
          value={band.remark}
          onChange={(e) => onChange(index, "remark", e.target.value)}
          placeholder="Remark..."
          className="w-full h-9 px-4 bg-ui-surface-subtle border border-ui-border rounded-lg text-[10px] font-bold text-ui-fg focus:bg-ui-surface focus:border-blue-500/50 outline-none transition-all"
        />
      </td>
      <td className="p-2.5">
        <GradeColorControl
          grade={band.gradeLetter}
          value={band.colorHex}
          onChange={(value) => onChange(index, "colorHex", value)}
        />
      </td>
      <td className="p-2.5 px-6 text-right">
        <button
          aria-label={`Delete tier ${index + 1}`}
          onClick={() => onDelete(index)}
          className="opacity-100 text-ui-fg-muted hover:text-status-error-fg p-2 transition-all"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </td>
    </tr>
  );
}
