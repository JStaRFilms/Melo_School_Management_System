import { useId, type ReactNode } from "react";
import { WorkspacePanel } from "./WorkspacePanel";

// The workspace frame owns the page width and horizontal gutters.
export const workspaceContentClass = "grid w-full min-w-0 grid-cols-1 gap-3 pb-3 pt-3.5 min-[721px]:gap-3.5 min-[721px]:py-5";
export const workspaceControlClass = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-extrabold text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg disabled:opacity-50";
export const workspacePrimaryClass = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-ui-accent px-3 text-xs font-extrabold text-ui-accent-contrast hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg disabled:cursor-not-allowed disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted disabled:hover:brightness-100";
// A secondary destructive action, such as an unlink, that sits beside the object it changes.
export const workspaceDangerTextClass = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-extrabold text-status-error-fg underline decoration-1 underline-offset-4 hover:bg-status-error-bg hover:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-error-fg disabled:opacity-50";
export const workspaceInputClass = "min-h-11 w-full min-w-0 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-sm font-semibold text-ui-fg placeholder:text-ui-fg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg disabled:opacity-50";

// Positions correspond to the six desktop columns and the phone card reading order.
const recordLayout = "grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_14px] min-[860px]:grid-cols-[minmax(0,1.04fr)_minmax(0,1.17fr)_minmax(0,.86fr)_minmax(0,1fr)_minmax(0,1.17fr)_minmax(0,.98fr)_15px] [&>*:nth-child(3)]:text-right [&>*:nth-child(6)]:text-right max-[859px]:[&>*:nth-child(1)]:col-start-1 max-[859px]:[&>*:nth-child(1)]:row-start-2 max-[859px]:[&>*:nth-child(2)]:col-start-1 max-[859px]:[&>*:nth-child(2)]:row-start-1 max-[859px]:[&>*:nth-child(3)]:col-start-2 max-[859px]:[&>*:nth-child(3)]:row-start-1 max-[859px]:[&>*:nth-child(4)]:col-start-1 max-[859px]:[&>*:nth-child(4)]:row-start-3 max-[859px]:[&>*:nth-child(5)]:col-start-2 max-[859px]:[&>*:nth-child(5)]:row-start-3 max-[859px]:[&>*:nth-child(5)]:text-right max-[859px]:[&>*:nth-child(6)]:col-start-2 max-[859px]:[&>*:nth-child(6)]:row-start-2 max-[859px]:[&>svg]:col-start-3 max-[859px]:[&>svg]:row-start-1";

export function WorkspaceRecordCell({ value, detail }: { value: string; detail?: string }) {
  return <><strong className="font-extrabold tabular-nums">{value}</strong>{detail && <small className="mt-0.5 block text-[11px] font-semibold text-ui-fg-muted">{detail}</small>}</>;
}

export function WorkspaceRecordList({ title, description, action, columns, rows, empty, note }: {
  title: string;
  description?: string;
  action?: ReactNode;
  columns: ReactNode[];
  rows: { id: string; cells: ReactNode[]; onSelect: () => void }[];
  empty: string;
  note?: string;
}) {
  return <WorkspacePanel compact title={title} description={description} action={action}>
    {rows.length ? <>
      <div className={`hidden items-center gap-2.5 rounded-t-sm border-t border-ui-border bg-ui-surface-subtle px-3.5 py-1 text-[11px] font-extrabold text-ui-fg-muted min-[860px]:grid ${recordLayout}`}>
        {columns.map((column, i) => <div key={i}>{column}</div>)}
      </div>
      <ul className="divide-y divide-ui-border border-t border-ui-border">
        {rows.map(row => <li key={row.id}>
          <button type="button" aria-haspopup="dialog" onClick={row.onSelect} className={`grid min-h-[104px] w-full items-center gap-x-1.5 gap-y-1 px-2.5 py-2 text-left text-xs leading-tight hover:bg-[color:var(--melo-nav-selected)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg min-[860px]:min-h-[63px] min-[860px]:gap-2.5 min-[860px]:px-3.5 ${recordLayout}`}>
            {row.cells.map((cell, i) => <span key={i} className="min-w-0 [overflow-wrap:anywhere]">{cell}</span>)}
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="row-span-3 size-3.5 justify-self-end text-ui-accent-fg min-[860px]:row-span-1"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </li>)}
      </ul>
    </> : <p className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">{empty}</p>}
    {note && <p className="border-t border-ui-border px-3.5 py-2.5 text-[11px] text-ui-fg-muted min-[721px]:text-xs">{note}</p>}
  </WorkspacePanel>;
}

export function WorkspaceActionRow({ title, description, onSelect }: { title: string; description: string; onSelect: React.MouseEventHandler<HTMLButtonElement> }) {
  const descriptionId = useId();
  return <button type="button" aria-describedby={descriptionId} onClick={onSelect}
    className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
    <span className="min-w-0"><span className="block text-sm font-extrabold">{title}</span>
      <span id={descriptionId} aria-hidden="true" className="mt-0.5 block text-xs text-ui-fg-muted">{description}</span></span>
    <span aria-hidden="true" className="text-lg text-ui-fg-muted">›</span>
  </button>;
}

export function WorkspaceDetail({ title, titleContent, description, rows, children }: { title: string; titleContent?: ReactNode; description?: string; rows?: [string, ReactNode][]; children?: ReactNode }) {
  return <section aria-label={title} className="rounded-[14px] border border-ui-border bg-ui-surface px-3 py-2.5">
    <h3 className="mb-1.5 text-[17px] font-extrabold leading-tight tracking-tight">{titleContent ?? title}</h3>
    {description && <p className="mb-1.5 text-xs text-ui-fg-muted">{description}</p>}
    {rows && <dl className="divide-y divide-ui-border text-xs">
      {rows.map(([label, value], i) => <div key={i} className="flex justify-between gap-2 py-1.5">
        <dt className="text-ui-fg-muted">{label}</dt>
        <dd className="min-w-0 text-right font-bold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
      </div>)}
    </dl>}
    {children}
  </section>;
}
