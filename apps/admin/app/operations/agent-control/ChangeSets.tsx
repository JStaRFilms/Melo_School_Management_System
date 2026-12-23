import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { Files, LockKeyhole } from "lucide-react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ChangeReview, UndoReview } from "./ChangeReview";
import { changeSets, ChangeStatus, LoadMore, pageSize, scopeLabels, ScoreImpact, Time, type ChangeSet, type Scope } from "./shared";

type HistoryFilter = "all" | "applied" | "undone" | "rejected";
type OpenChange = { kind: "review" | "undo"; row: ChangeSet };

export function ChangeSets({ scope }: { scope: Scope }) {
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("applied");
  const [open, setOpen] = useState<OpenChange>();
  const [notice, setNotice] = useState("");
  const pending = usePaginatedQuery(changeSets.listChangeSets, { ...scope, status: "pending_approval" }, { initialNumItems: pageSize });
  const history = usePaginatedQuery(changeSets.listChangeSets, { ...scope, status: historyFilter === "all" ? undefined : historyFilter }, { initialNumItems: pageSize });
  const past = history.results.filter(row => row.status !== "pending_approval");

  function openChange(kind: OpenChange["kind"], row: ChangeSet) {
    setNotice("");
    setOpen({ kind, row });
  }
  function record(message: string) {
    setOpen(undefined);
    setNotice(message);
  }
  const close = () => setOpen(undefined);
  const renderCard = (row: ChangeSet) => <ChangeCard key={row.changeSetId} row={row} open={kind => openChange(kind, row)} />;

  return <div className="space-y-4">
    {notice && <p role="status" className="text-sm font-semibold">{notice}</p>}
    <section aria-labelledby="agent-needs-review" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-needs-review" className="text-base font-extrabold">Needs review</h2>
        {pending.results.length > 0 && <p className="text-xs text-ui-fg-muted">
          {pending.results.length} {pending.status === "Exhausted" ? "pending approval" : "shown"}
        </p>}
      </div>
      {pending.status === "LoadingFirstPage" ? <p role="status">Loading change sets…</p> : pending.results.length > 0
        ? <ul className="space-y-3">{pending.results.map(renderCard)}</ul>
        : <p className="text-sm text-ui-fg-muted">{pending.status === "Exhausted" ? "No change sets are waiting for review." : "No change sets to review on this page."}</p>}
      <LoadMore {...pending} label="Load more change sets to review" />
    </section>
    <section aria-labelledby="agent-change-history" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="agent-change-history" className="text-base font-extrabold">{historyFilter === "applied" ? "Recently applied" : "History"}</h2>
        <select aria-label="Filter change set history" value={historyFilter} className={`${workspaceInputClass} max-w-40`}
          onChange={event => {
            const status = event.target.value;
            if (status === "all" || status === "applied" || status === "undone" || status === "rejected") setHistoryFilter(status);
          }}>
          <option value="applied">Applied</option><option value="undone">Undone</option>
          <option value="rejected">Rejected</option><option value="all">All history</option>
        </select>
      </div>
      {history.status === "LoadingFirstPage" ? <p role="status">Loading history…</p> : past.length > 0
        ? <ul className="space-y-3">{past.map(renderCard)}</ul>
        : <p className="text-sm text-ui-fg-muted">{history.status === "Exhausted" ? "No change sets match this filter." : "No matching change sets on this page."}</p>}
      <LoadMore {...history} label="Load more history" />
    </section>
    {open?.kind === "review" && <ChangeReview scope={scope} row={open.row} onClose={close} onSaved={record}
      onUndo={() => setOpen({ kind: "undo", row: open.row })} />}
    {open?.kind === "undo" && <UndoReview scope={scope} row={open.row} onClose={close} onSaved={record} />}
  </div>;
}

function ChangeCard({ row, open }: { row: ChangeSet; open: (kind: OpenChange["kind"]) => void }) {
  const pending = row.status === "pending_approval";
  const locked = row.domain === "finance" || row.alwaysRequiresApproval;
  const Icon = locked ? LockKeyhole : Files;
  const count = row.impactSummary.operationCount;
  return <li className="overflow-hidden rounded-xl border border-ui-border bg-ui-surface">
    <article>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-start gap-2">
          <div className="rounded-lg bg-[color:var(--melo-nav-selected)] p-2 text-ui-accent-fg"><Icon size={16} aria-hidden="true" /></div>
          <div className="min-w-0 flex-1">
            <p className="break-words text-xs font-semibold text-ui-fg-muted">{row.credentialLabel} · {scopeLabels[row.domain]} · <Time value={row.undo?.at ?? row.decision?.at ?? row.appliedAt ?? row.createdAt} /></p>
            <h3 className="break-words text-lg font-extrabold leading-tight tracking-tight">{row.title}</h3>
          </div>
          <div className="w-full sm:w-auto"><ChangeStatus row={row} /></div>
        </div>
        <p className="text-sm">{count} {count === 1 ? "proposed change" : "proposed changes"}{row.domain === "finance" && pending ? ". No balance has changed from this request." : "."}</p>
        <ScoreImpact warnings={row.impactSummary.scoreImpactWarnings} />
        {locked && <p className="flex items-center gap-1.5 text-xs font-semibold text-ui-fg-muted"><LockKeyhole size={13} aria-hidden="true" />Always requires human approval</p>}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border px-4 py-2">
        <span className="text-xs font-semibold text-ui-fg-muted">{row.code}</span>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={pending ? workspacePrimaryClass : workspaceControlClass} aria-haspopup="dialog" onClick={() => open("review")}>Review details</button>
          {row.hasRollbackSnapshot && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => open("undo")}>Undo batch</button>}
        </div>
      </footer>
    </article>
  </li>;
}
