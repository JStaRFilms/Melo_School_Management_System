import type { ReactNode } from "react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, workspaceControlClass, workspaceInputClass } from "@school/ui";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";

export const changeSets = api.functions.agentControlChangeSets;
export const credentials = api.functions.agentControlCredentials;
export type Scope = { schoolId: Id<"schools"> };
export type Overview = FunctionReturnType<typeof credentials.getAgentControlOverview>;
export type ChangeSet = FunctionReturnType<typeof changeSets.listChangeSets>["page"][number];
export type Token = FunctionReturnType<typeof credentials.listMcpCredentials>["page"][number];
export const pageSize = 12;

export const scopeLabels = { read: "Read", academics: "Academics", people: "People", finance: "Finance", operations: "Operations" };
export const modeLabels = { approval_required: "Approval required", auto_apply_reversible: "Auto-apply reversible" };
export const scoreLabels = { keep_scores: "Keep scores", move_scores: "Move scores", skip: "Skip" };

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
export function Time({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{dateTime.format(value)}</time>;
}

export function Notice({ children, warning = false, alert = false }: { children: ReactNode; warning?: boolean; alert?: boolean }) {
  return <div role={alert ? "alert" : undefined} className={`space-y-2 rounded-lg border p-3 text-sm ${warning
    ? "border-dashed border-status-warning-border bg-status-warning-bg text-status-warning-fg"
    : "border-ui-border bg-ui-surface-subtle text-ui-fg"}`}>{children}</div>;
}

export function LoadMore({ status, loadMore, label }: {
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  loadMore: (count: number) => void; label: string;
}) {
  if (status !== "CanLoadMore" && status !== "LoadingMore") return null;
  return <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>
    {status === "LoadingMore" ? "Loading more…" : label}
  </button>;
}

export function ReasonField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  return <label className="grid gap-1 text-sm font-semibold">Reason (optional)
    <textarea className={`${workspaceInputClass} py-2`} rows={2} maxLength={240} value={value}
      disabled={disabled} onChange={event => onChange(event.target.value)} />
  </label>;
}

export function actionError(error: unknown, fallback: string) {
  return error instanceof ConvexError && typeof error.data === "string" ? error.data : fallback;
}

export function ChangeStatus({ row }: { row: Pick<ChangeSet, "status" | "appliedAutomatically" | "requiresFinanceHandoff"> }) {
  switch (row.status) {
    case "pending_approval": return <StatusBadge label="Pending approval" tone="warning" borderStyle="dashed" />;
    case "applied": return <StatusBadge label={row.requiresFinanceHandoff ? "Sent to Finance" : row.appliedAutomatically ? "Applied automatically" : "Applied"} tone={row.requiresFinanceHandoff ? "info" : "success"} />;
    case "undone": return <StatusBadge label="Undone" borderStyle="dotted" />;
    case "rejected": return <StatusBadge label="Rejected" tone="error" borderStyle="dotted" />;
  }
}

export function ScoreImpact({ warnings }: { warnings: ChangeSet["impactSummary"]["scoreImpactWarnings"] }) {
  if (!warnings.length) return null;
  return <Notice warning><ul className="space-y-1 font-semibold">{warnings.map(({ operationIndex, affectedStudentCount, complete }) => <li key={operationIndex}>
    {warnings.length > 1 && `Change ${operationIndex + 1}: `}
    {!complete && affectedStudentCount === 0 ? "Melo couldn’t finish checking for existing scores."
      : `${complete ? "" : "At least "}${affectedStudentCount} ${affectedStudentCount === 1 ? "student already has" : "students already have"} scores.`}
  </li>)}</ul></Notice>;
}
