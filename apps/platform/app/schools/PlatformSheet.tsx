"use client";

import type { ReactNode } from "react";
import { workspaceControlClass } from "@school/ui";
import { SheetBase } from "@school/shared/components/SheetBase";

type SheetWidth = "md" | "lg" | "xl";

const widthClasses: Record<SheetWidth, string> = {
  md: "sm:max-w-md",
  lg: "sm:max-w-[42rem]",
  xl: "sm:max-w-3xl",
};

/** Platform sheet: shared behavior (portal) with platform chrome and dialog contract. */
export function PlatformSheet({
  labelledBy,
  describedBy,
  title,
  subtitle,
  icon,
  onClose,
  dismissDisabled = false,
  children,
  footer,
  maxWidth = "md",
  closeLabel = "Close dialog",
}: {
  labelledBy: string;
  describedBy?: string;
  title: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  dismissDisabled?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: SheetWidth;
  closeLabel?: string;
}) {
  return (
    <SheetBase
      open
      onClose={onClose}
      title={title}
      description={subtitle}
      labelledBy={labelledBy}
      describedBy={describedBy}
      icon={icon}
      footer={footer}
      dismissDisabled={dismissDisabled}
      closeLabel={closeLabel}
      maxWidthClass={widthClasses[maxWidth]}
      frameClass="fixed inset-0 z-50 flex justify-end"
      overlayClass="absolute inset-0 bg-[color:var(--melo-scrim)] transition-opacity duration-300"
      panelClass="flex h-full w-full flex-col overflow-hidden bg-ui-surface text-ui-fg font-[family-name:var(--melo-font-ui)] sm:border sm:border-ui-border motion-safe:transition-transform motion-safe:duration-300"
      openPanelClass="translate-x-0"
      closedPanelClass="translate-x-full"
      handleClass="hidden"
      headerClass="flex shrink-0 items-start justify-between gap-3 border-b border-ui-border px-4 py-4 sm:px-6"
      titleBlockClass="min-w-0"
      titleClass="text-xl font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-2xl"
      descriptionClass="mt-1 text-sm text-ui-fg-muted [overflow-wrap:anywhere]"
      bodyClass="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 max-sm:[&_input:not([type=checkbox])]:text-base max-sm:[&_select]:text-base max-sm:[&_textarea]:text-base sm:px-6"
      footerClass="shrink-0 border-t border-ui-border bg-ui-surface px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6"
      closeButtonClass={`${workspaceControlClass} w-11 shrink-0`}
      closeIconClass="h-5 w-5"
    >
      {children}
    </SheetBase>
  );
}

export function SheetFooterButtons({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {children}
    </div>
  );
}

export const sheetPrimaryButton =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg disabled:opacity-50";

export const sheetSecondaryButton = workspaceControlClass;
