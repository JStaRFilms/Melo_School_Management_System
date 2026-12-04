"use client";

import React, { useMemo, useState, type ReactNode } from "react";
import { evaluateReportCardReadiness } from "../report-card-readiness";
import type { ReportCardSheetData } from "./ReportCardSheet";

type BatchSelection = {
  selectedReportCards: ReportCardSheetData[];
  draftNoticesByStudentId: Record<string, string[]>;
};

type Props = {
  reportCards: ReportCardSheetData[];
  className: string;
  backfillHref?: string;
  onOpenStudent?: (studentId: string) => void;
  onBack?: () => void;
  children: (selection: BatchSelection) => ReactNode;
};

const button = "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";

export function ReportCardBatchPreflight(props: Props) {
  const first = props.reportCards[0];
  const context = JSON.stringify([first?.classId, first?.sessionName, first?.termName, props.className]);
  return <BatchSelectionForm key={context} {...props} />;
}

function BatchSelectionForm({ reportCards, className, backfillHref, onOpenStudent, onBack, children }: Props) {
  const [excludedReady, setExcludedReady] = useState<ReadonlySet<string>>(() => new Set());
  const [includedDrafts, setIncludedDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const entries = useMemo(() => reportCards.map((card) => ({ card, readiness: evaluateReportCardReadiness(card) })), [reportCards]);
  const { selectedReportCards, draftNoticesByStudentId } = useMemo(() => {
    const selectedReportCards: ReportCardSheetData[] = [];
    const draftEntries: [string, string[]][] = [];
    for (const { card, readiness } of entries) {
      if (readiness.status === "ready") {
        if (!excludedReady.has(card.student._id)) selectedReportCards.push(card);
      } else if (includedDrafts.has(card.student._id)) {
        selectedReportCards.push(card);
        draftEntries.push([card.student._id, readiness.reasons]);
      }
    }
    return { selectedReportCards, draftNoticesByStudentId: Object.fromEntries(draftEntries) };
  }, [entries, excludedReady, includedDrafts]);
  const ready = entries.filter(({ readiness }) => readiness.status === "ready");
  const attention = entries.filter(({ readiness }) => readiness.status === "needs_attention");
  const groups = [
    { title: "Ready to print", entries: ready, draft: false },
    { title: "Needs attention", entries: attention, draft: true },
  ];

  return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
    <section aria-label="Batch print selection" className="rc-no-print space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-bold text-slate-900">Full class print: {className}</h1>
          <p role="status" className="text-sm text-slate-600">{selectedReportCards.length} of {reportCards.length} selected</p>
        </div>
        {onBack && <button type="button" className={button} onClick={onBack}>Back</button>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!ready.some(({ card }) => excludedReady.has(card.student._id))}
          onClick={() => setExcludedReady(new Set())}>Select all ready</button>
        {attention.length > 0 && <button type="button" className={button}
          disabled={attention.every(({ card }) => includedDrafts.has(card.student._id))}
          onClick={() => setIncludedDrafts(new Set(attention.map(({ card }) => card.student._id)))}>
          Include incomplete as marked drafts
        </button>}
        {includedDrafts.size > 0 && <button type="button" className={button}
          onClick={() => setIncludedDrafts(new Set())}>
          Exclude incomplete drafts
        </button>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map(({ title, entries, draft }) => <fieldset key={title} className="min-w-0 rounded-lg border border-slate-200 px-3 pb-2">
          <legend className="px-1 text-sm font-semibold text-slate-900">{title} ({entries.length})</legend>
          {entries.length === 0 ? <p className="py-2 text-sm text-slate-500">No students in this group.</p> : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-auto">
              {entries.map(({ card, readiness }) => {
                const { _id, name, admissionNumber } = card.student;
                const checked = draft ? includedDrafts.has(_id) : !excludedReady.has(_id);
                return <li key={_id} className="py-2">
                  <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-900">
                    <input className="mt-1" type="checkbox" checked={checked} onChange={(event) => {
                      const checked = event.target.checked;
                      const setSelection = draft ? setIncludedDrafts : setExcludedReady;
                      setSelection((previous) => {
                        const next = new Set(previous);
                        if (draft === checked) next.add(_id);
                        else next.delete(_id);
                        return next;
                      });
                    }} />
                    <span>{name} <span className="text-slate-500">{admissionNumber}</span></span>
                  </label>
                  <div className="mt-1 space-y-1 pl-6 text-xs">
                    {draft ? <ul className="list-inside list-disc text-amber-900">
                      {readiness.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul> : <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                      {readiness.isCertified ? "Certified" : "Uncertified preview"}
                    </span>}
                    {draft && <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-700">
                      {onOpenStudent && <button type="button" className="underline" onClick={() => onOpenStudent(_id)}>Review student</button>}
                      {backfillHref && readiness.isCumulativeBlocked && <a className="underline" href={backfillHref}>Open historical backfill</a>}
                    </div>}
                  </div>
                </li>;
              })}
            </ul>
          )}
        </fieldset>)}
      </div>
      {selectedReportCards.length === 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        No reports selected. Select a ready report or include an incomplete report as a marked draft.
      </p>}
    </section>
    {children({ selectedReportCards, draftNoticesByStudentId })}
  </div>;
}
