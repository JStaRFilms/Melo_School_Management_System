"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { Plus } from "lucide-react";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspaceDangerTextClass, workspacePrimaryClass } from "@school/ui";
import { leadership, reportFlags, type Kind, type Scope } from "./leadership-data";
import { ScopeDialog } from "./ScopeDialog";

type Selection = { operation: "save"; row?: Scope } | { operation: "archive"; row: Scope };

export function ScopeManager({ kind, schoolId, canGrantReports }: { kind: Kind; schoolId: Id<"schools">; canGrantReports: boolean }) {
  const [archived, setArchived] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [notice, setNotice] = useState("");
  const department = kind === "department";
  const title = department ? "Departments" : "Class sections";
  const singular = department ? "department" : "section";
  const departments = usePaginatedQuery(leadership.listDepartments, department ? { schoolId, archived } : "skip", { initialNumItems: 15 });
  const sections = usePaginatedQuery(leadership.listClassSections, department ? "skip" : { schoolId, archived }, { initialNumItems: 15 });
  const { results, status, loadMore } = department ? departments : sections;
  function open(next: Selection) {
    setNotice("");
    setSelection(next);
  }
  return <>
    <WorkspacePanel title={title} compact stackActionOnMobile action={<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label className="inline-flex min-h-11 items-center gap-2 text-xs font-bold">
        <input type="checkbox" className="accent-ui-accent-fg" checked={archived} onChange={event => { setArchived(event.target.checked); setNotice(""); }} /> Show archived
      </label>
      <button type="button" className={workspacePrimaryClass} onClick={() => open({ operation: "save" })}><Plus size={15} aria-hidden /> New {singular}</button>
    </div>}>
      <p className="border-t border-ui-border px-3 py-2.5 text-xs text-ui-fg-muted sm:px-4">
        {department ? "Heads of Department can view progress for their assigned subjects." : "Section Heads can certify or publish reports for their assigned classes if you give them that permission."}{" "}
        Assigning leadership does not grant branch-wide permissions.
      </p>
      {notice && <p role="status" className="border-t border-ui-border px-3 py-2 text-sm text-status-success-fg">{notice}</p>}
      {status === "LoadingFirstPage" ? <p role="status" className="px-3 py-3 text-sm text-ui-fg-muted">Loading {title.toLowerCase()}…</p> :
        results.length ? <ul>{results.map(row => {
          const detail = "subjectIds" in row
            ? [row.code, count(row.subjectIds.length, "subject"), count(row.hodMembershipIds.length, "head")].filter(Boolean).join(" · ")
            : [count(row.classIds.length, "class", "classes"), count(row.headMembershipIds.length, "section head")].join(" · ");
          return <WorkspaceQueueRow key={row._id} title={<>{row.name}{"classIds" in row && <span className="mt-1 flex flex-wrap gap-1">
            {reportFlags.map(([field, label]) => <StatusBadge key={field} tone={row[field] ? "info" : "neutral"}
              label={row[field] ? label : field === "canCertifyReports" ? "Certification off" : "Publishing off"} />)}
          </span>}</>} detail={detail} status={null} action={
            <div className="flex flex-wrap justify-end gap-1">
              <button type="button" aria-haspopup="dialog" aria-label={`${archived ? "Restore" : "Edit"} ${row.name}`} className={workspaceControlClass} onClick={() => open({ operation: "save", row })}>{archived ? "Restore" : "Edit"}</button>
              {!archived && <button type="button" aria-haspopup="dialog" aria-label={`Archive ${row.name}`} className={workspaceDangerTextClass} onClick={() => open({ operation: "archive", row })}>Archive</button>}
            </div>
          } />;
        })}</ul> : <p className="border-t border-ui-border px-3 py-3 text-sm text-ui-fg-muted">No {archived ? "archived" : "active"} {title.toLowerCase()}.</p>}
      {(status === "CanLoadMore" || status === "LoadingMore") && <div className="border-t border-ui-border p-3">
        <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(15)}>{status === "LoadingMore" ? "Loading…" : "Load more"}</button>
      </div>}
    </WorkspacePanel>
    {selection && <ScopeDialog {...selection} kind={kind} schoolId={schoolId} canGrantReports={canGrantReports}
      onClose={() => setSelection(undefined)} onConfirmed={name => {
        setNotice(selection.operation === "archive" ? `${name} was archived.` : selection.row?.isArchived ? `${name} was restored.` : `${name} was saved.`);
        setSelection(undefined);
      }} />}
  </>;
}

function count(value: number, singular: string, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`;
}
