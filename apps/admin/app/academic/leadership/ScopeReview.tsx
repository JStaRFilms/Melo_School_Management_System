import { useEffect, useRef } from "react";
import { WorkspaceDetail } from "@school/ui";
import { reportFlags, type Option, type Preview } from "./leadership-data";

export function ScopeReview({ preview, items, staff }: { preview: Preview; items: Option<string>[]; staff: Option<string>[] }) {
  const { current, change, currentMembershipIds } = preview;
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => { summary.current?.focus(); }, []);
  const names = (ids: string[], choices: Option<string>[]) => {
    if (!ids.length) return "None";
    const labels = ids.flatMap(id => choices.find(choice => choice._id === id)?.name ?? []);
    const unknown = ids.length - labels.length;
    return [...labels, ...(unknown ? [`${unknown} unavailable (${ids.length} total)`] : [])].join(", ");
  };
  const heads = change.kind === "department" ? "Heads of Department" : "Section Heads";
  if (change.operation === "archive") return <div ref={summary} tabIndex={-1} role="region" aria-label="Reviewed archive">
    <WorkspaceDetail title={current?.name ?? "Review archive"} rows={[
      ["Status", "Active → Archived"],
      [heads, `${names(currentMembershipIds, staff)} → None`],
    ]} />
  </div>;

  function scopeRows(scope: { subjectIds: string[]; code?: string } | { classIds: string[]; canCertifyReports: boolean; canPublishReports?: boolean }): [string, string][] {
    return "subjectIds" in scope ? [["Code", scope.code || "None"], ["Subjects", names(scope.subjectIds, items)]]
      : [["Classes", names(scope.classIds, items)], ...reportFlags.map(([field, label]): [string, string] => [label, scope[field] ? "Yes" : "No"])];
  }

  const memberRows: [string, string][] = [
    [heads, names(change.membershipIds, staff)],
    ["Heads added", names(change.membershipIds.filter(id => !currentMembershipIds.includes(id)), staff)],
    ["Heads removed", names(currentMembershipIds.filter(id => !change.membershipIds.includes(id)), staff)],
  ];
  return <div ref={summary} className="space-y-3" tabIndex={-1} role="region" aria-label="Reviewed changes">
    {current && <WorkspaceDetail title="Before" rows={[
      ["Name", current.name], ["Status", current.isArchived ? "Archived" : "Active"],
      ...scopeRows(current), [heads, names(currentMembershipIds, staff)],
    ]} />}
    <WorkspaceDetail title="After" rows={[["Name", change.name], ["Status", "Active"], ...scopeRows(change), ...memberRows]} />
  </div>;
}
