"use client";

import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";

function isBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

/** Mount while open. The browser handles modal focus and Escape. */
export function WorkspaceDialog({ title, description, onClose, children, headerContent, headerAction, placement = "center", wide = false, closeDisabled = false, beforeClose, dismissOnBackdrop = false, scrollBody = false }: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  headerContent?: ReactNode;
  headerAction?: ReactNode;
  placement?: "center" | "right" | "directory" | "print";
  wide?: boolean;
  closeDisabled?: boolean;
  /** Keep the native dialog open while a departure prompt is answered. */
  beforeClose?: () => Promise<boolean>;
  dismissOnBackdrop?: boolean;
  /** Pin the header and scroll the body with a thin scrollbar. The centered variant centers horizontally only. */
  scrollBody?: boolean;
}) {
  const printPreview = placement === "print";
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  async function dismiss() {
    if (closeDisabled || (beforeClose && !(await beforeClose()))) return;
    ref.current?.close();
    onClose();
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        void dismiss();
      }}
      onPointerDown={dismissOnBackdrop ? event => { backdropPress.current = event.button === 0 && isBackdrop(event); } : undefined}
      onClick={dismissOnBackdrop ? event => {
        const startedOutside = backdropPress.current;
        backdropPress.current = false;
        if (startedOutside && isBackdrop(event)) dismiss();
      } : undefined}
      className={`${printPreview ? "workspace-print-dialog" : "rc-no-print"} m-0 max-h-none w-full max-w-none bg-ui-surface p-0 text-ui-fg backdrop:bg-[color:var(--melo-scrim)] ${scrollBody ? "fixed inset-0 h-auto open:flex open:flex-col overflow-hidden" : "h-full overflow-y-auto overscroll-contain"} ${printPreview ? "bg-ui-bg sm:inset-0 sm:m-auto sm:h-[calc(100dvh-24px)] sm:w-[min(882px,calc(100%-24px))] sm:rounded-2xl sm:border sm:border-ui-border" : placement === "right" ? `min-[721px]:inset-y-2.5 min-[721px]:left-auto min-[721px]:right-2.5 min-[721px]:h-auto ${wide ? "min-[721px]:w-[476px]" : "min-[721px]:w-[444px]"} min-[721px]:rounded-2xl min-[721px]:border min-[721px]:border-ui-border min-[721px]:shadow-xl` : placement === "directory" ? "min-[721px]:mx-auto min-[721px]:mt-[88px] min-[721px]:h-auto min-[721px]:max-h-[calc(100dvh_-_108px)] min-[721px]:w-[min(746px,calc(100%_-_32px))] min-[721px]:rounded-2xl min-[721px]:border min-[721px]:border-ui-border min-[721px]:shadow-xl" : scrollBody ? "min-[721px]:bottom-auto min-[721px]:mx-auto min-[721px]:h-fit min-[721px]:max-h-[100dvh] min-[721px]:max-w-lg min-[721px]:rounded-b-xl min-[721px]:border-x min-[721px]:border-b min-[721px]:border-ui-border" : "sm:m-auto sm:h-auto sm:max-h-[80dvh] sm:max-w-lg sm:rounded-xl sm:border sm:border-ui-border"}`}
    >
      <header className={`${scrollBody ? "shrink-0" : "sticky top-0 z-10"} ${printPreview ? "print:hidden" : ""} border-b border-ui-border bg-ui-surface`}>
        <div className={`flex min-h-14 items-center justify-between gap-2 ${printPreview ? "px-2 sm:px-4" : "px-4"}`}>
          <div className="min-w-0 py-2">
            <h2 id={titleId} className={printPreview ? "text-sm leading-tight tracking-tight sm:text-xl font-extrabold" : "text-sm font-extrabold"}>{title}</h2>
            {description && <p id={descriptionId} className="mt-0.5 text-xs text-ui-fg-muted">{description}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {headerAction}
            <button type="button" aria-label={printPreview ? "Close document" : undefined} disabled={closeDisabled} className="min-h-11 shrink-0 rounded-lg border border-ui-border px-3 text-xs font-extrabold text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg disabled:opacity-50" onClick={dismiss}>Close</button>
          </div>
        </div>
        {headerContent}
      </header>
      <div className={`${printPreview ? "workspace-print-content p-2 sm:px-4 sm:py-3" : "p-4"} pb-[max(1rem,env(safe-area-inset-bottom))] ${scrollBody ? "min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--melo-fg-muted)_60%,var(--melo-surface))_transparent]" : ""}`}>{children}</div>
    </dialog>
  );
}
