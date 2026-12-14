"use client";

import { ArrowUpDown, CheckCircle2, Clock, LoaderCircle, Search } from "lucide-react";
import type { CurriculumImportForm, CurriculumImportSummary } from "./types";

interface Source { _id: string; title: string; level: string; subjectId?: string; createdAt: number; }
type SourceOrder = "newest" | "oldest";
interface Subject { _id: string; name: string; }
interface Term { _id: string; name: string; isActive: boolean; }
const INPUT_CLASS = "h-10 w-full rounded-xl border border-ui-border bg-ui-surface px-3 text-xs font-bold normal-case tracking-normal text-ui-fg outline-none focus:border-status-info-border focus:ring-2 focus:ring-status-info-border transition-all";

interface Props {
  sources: Source[];
  sourcesLoading: boolean;
  subjects: Subject[];
  terms: Term[];
  imports: CurriculumImportSummary[];
  form: CurriculumImportForm;
  busy: boolean;
  selectedImportId: string | null;
  sourceQuery: string;
  sourceOrder: SourceOrder;
  onSourceQueryChange: (query: string) => void;
  onSourceOrderChange: (order: SourceOrder) => void;
  onFormChange: (form: CurriculumImportForm) => void;
  onSelectImport: (importId: string) => void;
  onSubmit: () => void;
}

export function CurriculumImportSidebar(props: Props) {
  const { sources, sourcesLoading, subjects, terms, imports, form, busy, selectedImportId, sourceQuery, sourceOrder } = props;
  const update = (values: Partial<CurriculumImportForm>) => props.onFormChange({ ...form, ...values });

  return (
    <aside className="border-r border-ui-border bg-ui-surface-subtle lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col">
      <form onSubmit={(event) => { event.preventDefault(); props.onSubmit(); }} className="space-y-3.5 border-b border-ui-border p-5 bg-ui-surface shrink-0">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-black uppercase tracking-[.18em] text-ui-fg-muted">New Proposal</p>
          <span className="text-[9px] font-bold text-status-info-fg bg-status-info-bg px-2 py-0.5 rounded-md">Scheme of Work</span>
        </div>

        <Field label="Ready curriculum source">
          <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted" />
              <input
                type="search"
                value={sourceQuery}
                onChange={(event) => props.onSourceQueryChange(event.target.value)}
                placeholder="Search references"
                aria-label="Search curriculum references"
                className={`${INPUT_CLASS} pl-9 font-semibold`}
              />
            </div>
            <div className="relative">
              <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted" />
              <select
                value={sourceOrder}
                onChange={(event) => props.onSourceOrderChange(event.target.value as SourceOrder)}
                aria-label="Sort curriculum references"
                className={`${INPUT_CLASS} pl-8 pr-2 font-semibold`}
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
              </select>
            </div>
          </div>
          <select
            required
            disabled={sourcesLoading}
            aria-label="Ready curriculum source"
            value={form.materialId}
            onChange={(event) => {
              const source = sources.find((item) => item._id === event.target.value);
              update({
                materialId: event.target.value,
                level: source?.level || form.level,
                subjectId: source?.subjectId || form.subjectId,
              });
            }}
            className={INPUT_CLASS}
          >
            <option value="">{sourcesLoading ? "Searching references…" : sources.length === 0 && sourceQuery ? "No matching references" : "Choose source document"}</option>
            {sources.map((source) => (
              <option key={source._id} value={source._id}>
                {source.title}
              </option>
            ))}
          </select>
          {sourceQuery.trim() && <p className="text-[10px] leading-4 text-ui-fg-muted">Up to 60 search matches shown; sorting applies to these results.</p>}
        </Field>

        <Field label="Subject">
          <select
            required
            aria-label="Subject"
            value={form.subjectId}
            onChange={(event) => update({ subjectId: event.target.value })}
            className={INPUT_CLASS}
          >
            <option value="">Choose subject</option>
            {subjects.map((subject) => (
              <option key={subject._id} value={subject._id}>
                {subject.name}
              </option>
            ))}
          </select>
        </Field>

        <div className="grid grid-cols-2 gap-2">
          <Field label="Level">
            <input
              required
              aria-label="Level"
              placeholder="e.g. Primary 5"
              value={form.level}
              onChange={(event) => update({ level: event.target.value })}
              className={INPUT_CLASS}
            />
          </Field>
          <Field label="Term">
            <select
              required
              aria-label="Term"
              value={form.termId}
              onChange={(event) => update({ termId: event.target.value })}
              className={INPUT_CLASS}
            >
              <option value="">Choose term</option>
              {terms.map((term) => (
                <option key={term._id} value={term._id}>
                  {term.name}{term.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <button
          disabled={busy || sourcesLoading || !form.materialId || !form.subjectId || !form.level.trim() || !form.termId}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-ui-accent text-xs font-black uppercase tracking-wider text-ui-accent-contrast hover:bg-ui-accent transition-all shadow-xs active:scale-98 disabled:opacity-40 cursor-pointer"
        >
          {busy && <LoaderCircle className="h-4 w-4 animate-spin" />}
          <span>Extract Proposal</span>
        </button>
        <p className="text-[10px] leading-4 text-ui-fg-muted text-center">
          Nothing becomes a school topic until an administrator approves it.
        </p>
      </form>

      <div className="sticky top-0 z-10 border-b border-ui-border bg-ui-surface-subtle px-5 py-3 text-[10px] font-black uppercase tracking-[.18em] text-ui-fg-muted backdrop-blur">
        Recent Proposals ({imports.length})
      </div>

      <div className="p-3 space-y-2 flex-1">
        {imports.length === 0 ? (
          <p className="p-4 text-center text-xs text-ui-fg-muted font-medium">No curriculum imports yet.</p>
        ) : (
          imports.map((item) => {
            const isSelected = selectedImportId === item._id;
            const isAllApproved = item.proposedUnitCount > 0 && item.approvedUnitCount === item.proposedUnitCount;
            return (
              <button
                key={item._id}
                onClick={() => props.onSelectImport(item._id)}
                className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                  isSelected
                    ? "border-status-info-border bg-ui-surface shadow-xs ring-2 ring-status-info-border"
                    : "border-ui-border bg-ui-surface hover:border-ui-border hover:shadow-2xs"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <b className="block text-xs font-black text-ui-fg line-clamp-1">
                    {item.sourceLabel}
                  </b>
                  {isAllApproved ? (
                    <span className="shrink-0 inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-status-success-fg bg-status-success-bg px-1.5 py-0.5 rounded">
                      <CheckCircle2 className="w-2.5 h-2.5" /> All Done
                    </span>
                  ) : (
                    <span className="shrink-0 inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-ui-fg-muted bg-ui-surface-subtle px-1.5 py-0.5 rounded">
                      <Clock className="w-2.5 h-2.5" /> {item.approvedUnitCount}/{item.proposedUnitCount}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-ui-fg-muted">
                  <span>{item.subjectLabel} · {item.level}</span>
                  <span className="text-ui-fg-muted">{item.termLabel}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="block space-y-1.5 text-[9px] font-black uppercase tracking-wider text-ui-fg-muted">
      <p>{label}</p>
      {children}
    </div>
  );
}
