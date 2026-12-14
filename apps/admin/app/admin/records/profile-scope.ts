import { hasEffectiveCapability, type WorkspaceAccessSummary } from "@school/shared";
import type { RecordKind } from "@/admin-record-links";

export const profileTabLabels = { overview: "Overview", fees: "Fees", results: "Results", attendance: "Attendance", roster: "Roster" };
export type ProfileTab = keyof typeof profileTabLabels;

export function getProfileTabs(kind: RecordKind, access?: WorkspaceAccessSummary): ProfileTab[] {
  const tabs: ProfileTab[] = ["overview"];
  if (kind === "staff") return tabs;
  if (hasEffectiveCapability(access, "finance.reports.view")) tabs.push("fees");
  if (hasEffectiveCapability(access, "academic.report_cards.preview")) tabs.push("results", "attendance");
  if (kind === "class" && hasEffectiveCapability(access, "enrollment.intakes.manage")) tabs.push("roster");
  return tabs;
}

export function getProfileTab(tabs: readonly ProfileTab[], requested: string | null) {
  return tabs.find(tab => tab === requested) ?? "overview";
}

export function profileHrefWith(current: Pick<URLSearchParams, "toString">, updates: Record<string, string | undefined>) {
  const params = new URLSearchParams(current.toString());
  for (const [key, value] of Object.entries(updates)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  return `?${params}`;
}

export function reportReturnHref(value: string | null) {
  return value?.startsWith("/assessments/report-cards?") && !/[\\\s\p{Cc}]/u.test(value) ? value : null;
}
