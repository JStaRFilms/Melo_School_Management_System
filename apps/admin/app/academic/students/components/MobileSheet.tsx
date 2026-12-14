"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface MobileSheetProps {
  isOpen: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}

export function MobileSheet({
  isOpen,
  title,
  description,
  onClose,
  children,
}: MobileSheetProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isOpen]);

  if (!isOpen || !mounted) {
    return null;
  }

  return createPortal(
    <div className="fixed inset-0 z-[9999] md:hidden animate-in fade-in duration-200">
      <button
        type="button"
        onClick={onClose}
        className="absolute inset-0 bg-[color:var(--melo-scrim)] backdrop-blur-xs"
        aria-label={`Close ${title}`}
      />
      <section className="absolute inset-x-0 bottom-0 top-[8vh] overflow-hidden rounded-t-[28px] border border-ui-border bg-ui-surface shadow-2xl">
        <div className="flex h-full flex-col">
          <div className="border-b border-ui-border bg-ui-surface px-4 pb-4 pt-3">
            <div className="mx-auto mb-3 h-1.5 w-14 rounded-full bg-ui-surface-subtle" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-ui-fg-muted">
                  Admin Tool
                </p>
                <h2 className="mt-1 text-lg font-semibold text-ui-fg">
                  {title}
                </h2>
                {description ? (
                  <p className="mt-1 text-sm text-ui-fg-muted">{description}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-2xl border border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                aria-label={`Close ${title}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto bg-ui-surface-subtle p-4">
            {children}
          </div>
        </div>
      </section>
    </div>,
    document.body
  );
}
