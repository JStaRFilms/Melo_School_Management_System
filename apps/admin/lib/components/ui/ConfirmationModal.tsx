"use client";

import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface ConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  confirmVariant?: "primary" | "danger" | "emerald" | "warning";
  isLoading?: boolean;
  confirmDisabled?: boolean;
  children?: React.ReactNode;
}

const statusStyles = {
  danger: { icon: AlertTriangle, classes: "border-status-error-border bg-status-error-bg text-status-error-fg" },
  emerald: { icon: CheckCircle2, classes: "border-status-success-border bg-status-success-bg text-status-success-fg" },
  warning: { icon: AlertTriangle, classes: "border-status-warning-border bg-status-warning-bg text-status-warning-fg" },
};

export function ConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  confirmVariant = "primary",
  isLoading = false,
  confirmDisabled = false,
  children,
}: ConfirmationModalProps) {
  const [mounted, setMounted] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !mounted) return;

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const frame = requestAnimationFrame(() => cancelButtonRef.current?.focus());

    return () => {
      cancelAnimationFrame(frame);
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [isOpen, mounted]);

  useEffect(() => {
    if (!isOpen || !mounted) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen, mounted]);

  useEffect(() => {
    if (!isOpen || !mounted) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!isLoading) onClose();
        return;
      }

      if (event.key !== "Tab") return;
      // A confirmation inside an AdminSheet owns keyboard input until it closes.
      event.stopPropagation();

      const focusableElements = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusableElements?.length) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;
      const isFocusOutsideDialog =
        activeElement === dialogRef.current ||
        !dialogRef.current?.contains(activeElement);

      if (event.shiftKey && (activeElement === firstElement || isFocusOutsideDialog)) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (activeElement === lastElement || isFocusOutsideDialog)) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isLoading, isOpen, mounted, onClose]);

  if (!isOpen || !mounted) return null;

  const status = confirmVariant === "primary" ? undefined : statusStyles[confirmVariant];
  const Icon = status?.icon ?? Info;
  const confirmClass = status
    ? `inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-extrabold enabled:hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-fg disabled:cursor-not-allowed disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted ${status.classes}`
    : workspacePrimaryClass;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-[color:var(--melo-scrim)] p-4 animate-in fade-in duration-150"
      onClick={() => {
        if (!isLoading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-ui-border bg-ui-surface p-5 text-ui-fg shadow-xl outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-lg border ${status?.classes ?? "border-ui-border bg-ui-surface-subtle text-ui-accent-fg"}`}>
            <Icon className="size-5" />
          </div>
          <div className="space-y-1 min-w-0 flex-1">
            <h3 id={titleId} className="text-sm font-extrabold leading-snug sm:text-base">
              {title}
            </h3>
            <p id={descriptionId} className="whitespace-pre-line text-xs leading-relaxed text-ui-fg-muted">
              {description}
            </p>
          </div>
        </div>

        {children}

        <div className="flex flex-col-reverse justify-end gap-2 border-t border-ui-border pt-3 sm:flex-row">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className={workspaceControlClass}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading || confirmDisabled}
            className={confirmClass}
          >
            {isLoading ? (
              <>
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                <span>Processing...</span>
              </>
            ) : (
              confirmLabel
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
