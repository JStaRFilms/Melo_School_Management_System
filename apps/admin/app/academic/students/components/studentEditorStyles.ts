import { workspaceIdentityLinkClass } from "@school/ui";

export const studentCardClass = "min-w-0 overflow-hidden rounded-xl border border-ui-border bg-ui-surface";
export const studentPillClass = "inline-flex max-w-full items-center break-words rounded-md border border-ui-border bg-ui-surface px-2 py-0.5 text-[11px] font-extrabold text-ui-fg";
export const studentFieldLabelClass = "text-[11px] font-extrabold text-ui-fg";
export const studentTextButtonClass = `${workspaceIdentityLinkClass} inline-flex min-h-11 items-center px-1 text-xs font-extrabold`;

export function personInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word[0] ?? "").join("").toUpperCase();
}
