"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/** Mount while open. The browser handles modal focus and Escape. */
export function WorkspaceDialog({ title, description, onClose, children, placement = "center", wide = false, closeDisabled = false }: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  placement?: "center" | "right" | "directory";
  wide?: boolean;
  closeDisabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  function dismiss() {
    if (closeDisabled) return;
    ref.current?.close();
    onClose();
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      className={`rc-no-print m-0 h-full max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-ui-surface p-0 text-ui-fg backdrop:bg-[color:var(--melo-scrim)] ${placement === "right" ? `min-[721px]:inset-y-2.5 min-[721px]:left-auto min-[721px]:right-2.5 min-[721px]:h-auto ${wide ? "min-[721px]:w-[476px]" : "min-[721px]:w-[444px]"} min-[721px]:rounded-2xl min-[721px]:border min-[721px]:border-ui-border min-[721px]:shadow-xl` : placement === "directory" ? "min-[721px]:mx-auto min-[721px]:mt-[88px] min-[721px]:h-auto min-[721px]:max-h-[calc(100dvh_-_108px)] min-[721px]:w-[min(746px,calc(100%_-_32px))] min-[721px]:rounded-2xl min-[721px]:border min-[721px]:border-ui-border min-[721px]:shadow-xl" : "sm:m-auto sm:h-auto sm:max-h-[80dvh] sm:max-w-lg sm:rounded-xl sm:border sm:border-ui-border"}`}
    >
      <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-ui-border bg-ui-surface px-4">
        <div className="min-w-0 py-2">
          <h2 id={titleId} className="text-sm font-extrabold">{title}</h2>
          {description && <p id={descriptionId} className="mt-0.5 text-xs text-ui-fg-muted">{description}</p>}
        </div>
        <button type="button" disabled={closeDisabled} className="min-h-11 shrink-0 rounded-lg border border-ui-border px-3 text-xs font-extrabold text-ui-accent-fg hover:bg-ui-surface-subtle disabled:opacity-50" onClick={dismiss}>Close</button>
      </header>
      <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
    </dialog>
  );
}
