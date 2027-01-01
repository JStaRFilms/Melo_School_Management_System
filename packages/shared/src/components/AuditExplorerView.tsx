"use client";

import { useState, type ReactNode } from "react";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { AuditRow } from "../audit-export";

export interface AuditFilters {
  search: string;
  module: string;
  action: string;
  actor: string;
  target: string;
  startDate: string;
  endDate: string;
}
export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  search: "",
  module: "",
  action: "",
  actor: "",
  target: "",
  startDate: "",
  endDate: "",
};

export function AuditExplorerView({
  rows,
  loading,
  canLoadMore,
  loadingMore,
  onLoadMore,
  modules,
  onApply,
  onExport,
  canCsv,
  canPdf,
  scopeConfigured,
  scopeNote,
  tone = "default",
  renderIdentity,
  wrapIdentityFilter = (_label, field) => field,
}: {
  rows: AuditRow[];
  loading: boolean;
  canLoadMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  modules: string[];
  onApply: (filters: AuditFilters) => void;
  onExport: (format: "csv" | "pdf") => Promise<number>;
  canCsv: boolean;
  canPdf: boolean;
  scopeConfigured: boolean;
  scopeNote: string;
  tone?: "default" | "first-bell";
  renderIdentity?: (value: string, field: "actor" | "target" | "summary" | "before" | "after", row: AuditRow) => ReactNode;
  wrapIdentityFilter?: (label: string, field: ReactNode) => ReactNode;
}) {
  const [filters, setFilters] = useState(EMPTY_AUDIT_FILTERS);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const firstBell = tone === "first-bell";
  const muted = firstBell ? "text-ui-fg-muted" : "text-slate-400";
  const label = firstBell ? "text-sm text-ui-fg" : "text-xs text-slate-700";
  const secondary = firstBell ? workspaceControlClass : "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-50";
  const control = firstBell ? `${workspaceInputClass} mt-1 max-sm:text-base` :
    "mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium placeholder:text-slate-400";
  const exportFormat = async (format: "csv" | "pdf") => {
    setExporting(true);
    setMessage("");
    setFailed(false);
    try {
      const count = await onExport(format);
      setMessage(
        `${count} events prepared. ${format === "pdf" ? "Review the printable window and choose Print / Save as PDF." : "CSV download requested."}`,
      );
    } catch (error) {
      setFailed(true);
      setMessage(
        error instanceof Error
          ? error.message
          : "Export could not complete. Retry after checking access.",
      );
    } finally {
      setExporting(false);
    }
  };
  const unavailable = !scopeConfigured && (
    <p role="alert" className={`rounded-xl border p-4 text-sm ${firstBell ? "border-status-warning-border bg-status-warning-bg text-status-warning-fg" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      {firstBell ? "Audit scope is unavailable. Ask your administrator to check your audit access." : "No audit module scope is configured. Contact the system administrator to assign explicit audit visibility."}
    </p>
  );
  const filterForm = (
    <form
      className={firstBell ? "px-3 pb-3 sm:px-4 sm:pb-4" : "rounded-xl border border-slate-200 bg-white p-5 shadow-xs"}
      onSubmit={(e) => {
        e.preventDefault();
        if (
          filters.startDate &&
          filters.endDate &&
          filters.startDate > filters.endDate
        ) {
          setFailed(true);
          setMessage("Start date must precede end date.");
          return;
        }
        setMessage("");
        onApply(filters);
      }}
    >
      <fieldset
        disabled={exporting}
        className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <legend className={firstBell ? "sr-only" : "mb-3 text-xs font-bold uppercase tracking-wider text-slate-700"}>Filter audit history</legend>
        <div className="min-w-0 sm:col-span-2">
          {wrapIdentityFilter("summary search",
            <label className={`block min-w-0 font-bold ${label}`}>
              {firstBell ? "Search audit events" : "Search safe summaries"}
              <input
                className={control}
                maxLength={160}
                value={filters.search}
                onChange={(e) =>
                  setFilters({ ...filters, search: e.target.value })
                }
                placeholder="Summary, action or affected record"
              />
            </label>
          )}
        </div>
        <label className={`block min-w-0 font-bold ${label}`}>
          Module
          <select
            className={control}
            value={filters.module}
            onChange={(e) =>
              setFilters({ ...filters, module: e.target.value })
            }
          >
            <option value="">All authorized modules</option>
            {modules.map((module) => (
              <option key={module} value={module}>
                {module}
              </option>
            ))}
          </select>
        </label>
        <label className={`block min-w-0 font-bold ${label}`}>
          Action contains
          <input
            className={control}
            maxLength={160}
            value={filters.action}
            onChange={(e) =>
              setFilters({ ...filters, action: e.target.value })
            }
            placeholder="e.g. create, update"
          />
        </label>
        <label className={`block min-w-0 font-bold ${label}`}>
          From (UTC)
          <input
            type="date"
            className={control}
            value={filters.startDate}
            onChange={(e) =>
              setFilters({ ...filters, startDate: e.target.value })
            }
          />
        </label>
        <label className={`block min-w-0 font-bold ${label}`}>
          Through (UTC)
          <input
            type="date"
            className={control}
            value={filters.endDate}
            onChange={(e) =>
              setFilters({ ...filters, endDate: e.target.value })
            }
          />
        </label>
        {wrapIdentityFilter("actor filter",
          <label className={`block min-w-0 font-bold ${label}`}>
            Actor ID contains
            <input
              className={control}
              maxLength={160}
              value={filters.actor}
              onChange={(e) =>
                setFilters({ ...filters, actor: e.target.value })
              }
              placeholder="User or admin ID"
            />
          </label>
        )}
        {wrapIdentityFilter("affected record filter",
          <label className={`block min-w-0 font-bold ${label}`}>
            Affected record contains
            <input
              className={control}
              maxLength={160}
              value={filters.target}
              onChange={(e) =>
                setFilters({ ...filters, target: e.target.value })
              }
              placeholder="Record ID or reference"
            />
          </label>
        )}
      </fieldset>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          disabled={exporting}
          className={firstBell ? workspacePrimaryClass : "rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors shadow-xs"}
        >
          Apply filters
        </button>
        <button
          type="button"
          disabled={exporting}
          className={secondary}
          onClick={() => {
            setFilters(EMPTY_AUDIT_FILTERS);
            onApply(EMPTY_AUDIT_FILTERS);
            setMessage("");
          }}
        >
          Clear filters
        </button>
      </div>
    </form>
  );

  const results = (
    <div className={firstBell ? "grid gap-3 px-3 pb-3 sm:px-4 sm:pb-4" : "space-y-5"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {firstBell ? (
          <p className="text-sm text-ui-fg-muted">{rows.length} events loaded</p>
        ) : (
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Matching events{" "}<span className="text-xs font-normal text-slate-400">({rows.length} loaded)</span>
          </h2>
        )}
        <div className="flex flex-wrap gap-2">
          {canCsv && (
            <button
              disabled={exporting || loading || !scopeConfigured}
              onClick={() => void exportFormat("csv")}
              className={secondary}
            >
              Export CSV
            </button>
          )}
          {canPdf && (
            <button
              disabled={exporting || loading || !scopeConfigured}
              onClick={() => void exportFormat("pdf")}
              className={secondary}
            >
              {firstBell ? "Export PDF" : "Printable PDF"}
            </button>
          )}
        </div>
      </div>
      <p className={`text-xs ${muted}`}>
        Exports reflect all matching events (up to 5,000 rows) according to applied filters.
      </p>
      {exporting && (
        <p role="status" className={`text-xs font-medium ${firstBell ? muted : "text-slate-600"}`}>
          Preparing audit log export…
        </p>
      )}
      {message && (
        <p role={failed ? "alert" : "status"} className={`break-words text-xs p-3 rounded-lg border font-medium ${firstBell ? (failed ? "bg-status-error-bg border-status-error-border text-status-error-fg" : "bg-status-success-bg border-status-success-border text-status-success-fg") : (failed ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-emerald-50 border-emerald-200 text-emerald-800")}`}>
          {message}
        </p>
      )}
      {loading ? (
        <p role="status" className={`py-8 text-center text-xs ${muted}`}>Loading audit history…</p>
      ) : rows.length === 0 ? (
        <div className={`rounded-lg border p-4 ${firstBell ? "border-ui-border bg-ui-surface-subtle" : "border-slate-200 bg-white text-center shadow-xs"}`}>
          <h3 className={`text-sm font-bold ${firstBell ? "text-ui-fg" : "text-slate-800"}`}>
            {canLoadMore ? "No matches in scanned pages" : "No matching events"}
          </h3>
          <p className={`mt-1 text-xs ${firstBell ? muted : "text-slate-500"}`}>
            {canLoadMore
              ? "Continue searching older events, or refine your search filters."
              : "No audit events match the selected criteria."}
          </p>
        </div>
      ) : (
        <ol className={`divide-y rounded-lg border ${firstBell ? "divide-ui-border border-ui-border bg-ui-surface" : "divide-slate-100 border-slate-200 bg-white shadow-xs"}`}>
          {rows.map((row) => (
            <li className={firstBell ? "p-3 sm:px-4" : "p-4 sm:p-5 hover:bg-slate-50/50 transition-colors"} key={row.id}>
              <div className={`flex flex-wrap items-center justify-between gap-2 ${firstBell ? "max-sm:flex-col-reverse max-sm:items-start" : ""}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={firstBell ? "text-xs font-semibold text-ui-fg-muted" : "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-700"}>
                    {row.module}
                  </span>
                  {firstBell ? <StatusBadge label={row.outcome} tone={row.outcome === "success" ? "success" : "error"}
                    borderStyle={row.outcome === "success" ? "solid" : "dotted"} className="capitalize" /> : <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                      row.outcome === "success"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-rose-50 text-rose-700 border border-rose-200"
                    }`}
                  >
                    {row.outcome}
                  </span>}
                </div>
                <time
                  className={`text-xs font-mono ${muted}`}
                  dateTime={new Date(row.timestamp).toISOString()}
                >
                  {new Date(row.timestamp)
                    .toISOString()
                    .replace("T", " ")
                    .replace(".000Z", " UTC")}
                </time>
              </div>
              <h3 className={`mt-2 break-words text-sm font-bold ${firstBell ? "text-ui-fg" : "text-slate-900"}`}>{row.action}</h3>
              <p className={`mt-1 whitespace-pre-wrap break-words ${firstBell ? "text-sm text-ui-fg-muted" : "text-xs text-slate-600"}`}>
                {renderIdentity?.(row.summary, "summary", row) ?? row.summary}
              </p>
              <details className="mt-3 group">
                <summary className={firstBell ? `${workspaceControlClass} cursor-pointer` : "cursor-pointer text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline"}>
                  {firstBell ? "View event" : "Inspect context and before / after"}
                </summary>
                <div className={`mt-3 rounded-lg border p-3 ${firstBell ? "border-ui-border bg-ui-surface-subtle" : "bg-slate-50 border-slate-200"}`}>
                  <dl className="grid gap-2 text-xs sm:grid-cols-2">
                    {([
                      ["Actor", renderIdentity?.(row.actor, "actor", row) ?? row.actor],
                      ["Branch", row.schoolId],
                      ["Target", <span>{row.targetType} · {renderIdentity?.(row.targetId, "target", row) ?? row.targetId}</span>],
                      ["Correlation", row.correlationId],
                      ["Before", row.before == null ? "Not recorded" : (renderIdentity?.(row.before, "before", row) ?? row.before)],
                      ["After", row.after == null ? "Not recorded" : (renderIdentity?.(row.after, "after", row) ?? row.after)],
                      ["Group snapshot", row.groupId ?? "Not recorded"],
                      ["Retention", row.retentionClass],
                    ] satisfies [string, ReactNode][]).map(([label, value]) => (
                      <div key={label} className={`min-w-0 rounded border p-2 ${firstBell ? "border-ui-border bg-ui-surface" : "bg-white border-slate-100"}`}>
                        <dt className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>{label}</dt>
                        <dd className={`mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px] ${firstBell ? "text-ui-fg" : "text-slate-700"}`}>
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
      {(canLoadMore || loadingMore) && (
        <button
          disabled={loadingMore || exporting}
          onClick={onLoadMore}
          className={`${secondary} justify-self-start`}
        >
          {loadingMore ? "Searching older pages…" : firstBell ? "Load more events" : "Search next page"}
        </button>
      )}
    </div>
  );

  if (firstBell) return <>
    {unavailable}
    <WorkspacePanel title="Filter events" compact>{filterForm}</WorkspacePanel>
    <WorkspacePanel title="Platform events" description={scopeNote} compact>{results}</WorkspacePanel>
  </>;

  return (
    <section className="space-y-5">
      {scopeNote && (
        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-xs sm:items-center">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-100 bg-indigo-50 text-sm text-indigo-600">ℹ️</div>
          <div className="space-y-0.5">
            <p className="font-semibold text-slate-800">{scopeNote}</p>
            <p className="text-[11px] text-slate-500">
              Audit records are immutable and append-only. Sensitive credentials and private emails are redacted.
            </p>
          </div>
        </div>
      )}
      {unavailable}
      {filterForm}
      {results}
    </section>
  );
}
