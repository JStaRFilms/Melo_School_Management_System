"use client";

import type { FormEvent, ReactNode } from "react";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { OpsReviewActions } from "@/opsFinanceUi";

export const fieldClass = "grid gap-1 text-sm font-bold";
export const fieldText = (fields: FormData, name: string) => String(fields.get(name) ?? "").trim();

export function ReasonField({ label = "Reason" }: { label?: string }) {
  return <label className={fieldClass}>{label}
    <textarea name="reason" className={`${workspaceInputClass} py-2`} rows={3} maxLength={500} required />
  </label>;
}

export function OperationReview({ title, description, onClose, flow, onPrepare, children, review }: {
  title: string;
  description?: string;
  onClose: () => void;
  flow: {
    busy: boolean; disabled: boolean; canEdit: boolean; message: string;
    edit: () => void; confirm: () => Promise<void>;
  };
  onPrepare: (fields: FormData) => void;
  children?: ReactNode;
  review?: ReactNode;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onPrepare(new FormData(event.currentTarget));
  }
  return <WorkspaceDialog title={review ? `Review: ${title.toLowerCase()}` : title} description={description}
    onClose={onClose} closeDisabled={flow.busy} placement="right">
    <form hidden={Boolean(review)} onSubmit={submit}>
      <fieldset disabled={flow.busy} className="space-y-3">
        {children}
        <button type="submit" className={workspacePrimaryClass} disabled={flow.disabled}>
          {flow.busy ? "Checking details…" : "Review details"}
        </button>
      </fieldset>
    </form>
    {review && <div className="space-y-3">
      {review}
      <OpsReviewActions label={title} {...flow} onEdit={flow.edit} onConfirm={() => void flow.confirm()} />
    </div>}
    {flow.message && <p role="alert" className="mt-3 text-sm text-ui-fg-muted">{flow.message}</p>}
  </WorkspaceDialog>;
}

export function ListState({ status, empty, label, loadMore }: {
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  empty: boolean;
  label: string;
  loadMore: (count: number) => void;
}) {
  if (status === "LoadingFirstPage") return <p role="status" className="p-3 text-sm text-ui-fg-muted">Loading {label}…</p>;
  if (status === "Exhausted") return empty ? <p className="p-3 text-sm text-ui-fg-muted">No {label} to show.</p> : null;
  return <div className="p-3"><button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"}
    onClick={() => loadMore(20)}>{status === "LoadingMore" ? "Loading…" : `Load more ${label}`}</button></div>;
}
