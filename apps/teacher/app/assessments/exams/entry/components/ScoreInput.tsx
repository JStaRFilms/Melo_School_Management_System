"use client";

import { useId } from "react";
import { ScoreNumberInput } from "@school/shared/drafts";
import type { ScoreField } from "@/lib/types";

interface ScoreInputProps {
  field: ScoreField;
  id?: string;
  studentName?: string;
  showMaxLabel?: boolean;
  value: number | null;
  max: number;
  onChange: (value: number | null) => void;
  isExamField?: boolean;
  validationError?: string | null;
  disabled?: boolean;
}

export function ScoreInput({
  field,
  id,
  studentName,
  showMaxLabel = false,
  value,
  max,
  onChange,
  isExamField = false,
  validationError = null,
  disabled = false,
}: ScoreInputProps) {
  const errorId = useId();
  const hasError = validationError != null;
  const errorDescriptionId = hasError ? errorId : undefined;

  return (
    <div className="flex flex-col items-center gap-1">
      {/* Desktop: exact mockup score-input */}
      <ScoreNumberInput
        id={id}
        value={value}
        min={0}
        max={max}
        step="0.01"
        onScoreChange={onChange}
        disabled={disabled}
        placeholder="--"
        aria-label={`${studentName ? `${studentName} ` : ""}${field === "examRawScore" ? "exam" : field.toUpperCase()} score out of ${max}`}
        aria-invalid={hasError}
        aria-describedby={errorDescriptionId}
        title={validationError ?? undefined}
        className={`hidden md:block score-input ${hasError ? "error" : ""} ${
          isExamField && !hasError ? "bg-status-warning-bg border-status-warning-border" : ""
        } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
      />
      {/* Mobile: exact mockup score-input-mobile */}
      <ScoreNumberInput
        value={value}
        min={0}
        max={max}
        step="0.01"
        onScoreChange={onChange}
        disabled={disabled}
        placeholder="--"
        aria-label={`${studentName ? `${studentName} ` : ""}${field === "examRawScore" ? "exam" : field.toUpperCase()} score out of ${max}`}
        aria-invalid={hasError}
        aria-describedby={errorDescriptionId}
        title={validationError ?? undefined}
        className={`md:hidden score-input-mobile ${hasError ? "error" : ""} ${
          isExamField && !hasError ? "bg-status-warning-bg border-status-warning-border" : ""
        } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
      />
      {showMaxLabel && <span className="hidden md:block text-[10px] text-ui-fg-muted">/{max}</span>}
      {hasError && (
        <p id={errorId} role="alert" className="max-w-28 text-center text-[10px] font-semibold leading-tight text-status-error-fg">
          {validationError}
        </p>
      )}
    </div>
  );
}
