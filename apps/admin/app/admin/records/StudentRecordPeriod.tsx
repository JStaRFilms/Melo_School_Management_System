"use client";

import type { ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceInputClass } from "@school/ui";
import { StudentBalance } from "../../billing/collections/StudentBalance";
import { formatBillingMinor } from "../../billing/utils";
import type { StudentPeriod, StudentPeriodSelection, StudentScope } from "./student-record-scope";

type Option = { id: string; name: string };
export type PeriodProps = { scope: StudentScope; selection: StudentPeriodSelection; onChange: (selection: StudentPeriodSelection) => void };

function PeriodFields({ sessions, terms, sessionId, termId, onChange, selection }: {
  sessions: Option[]; terms?: Option[]; sessionId?: string; termId?: string;
} & Pick<PeriodProps, "onChange" | "selection">) {
  return <div className="grid grid-cols-2 gap-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-2.5 sm:flex">
    <label className="min-w-0 space-y-1 text-xs font-extrabold text-ui-fg-muted sm:w-44"><span>Session</span>
      <select className={workspaceInputClass} value={sessionId ?? ""} onChange={event => onChange({ sessionId: event.target.value, termId: "" })}>
        <option value="" disabled>Choose a session</option>
        {sessions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <label className="min-w-0 space-y-1 text-xs font-extrabold text-ui-fg-muted sm:w-44"><span>Term</span>
      <select className={workspaceInputClass} disabled={!terms?.length} value={termId ?? ""}
        onChange={event => onChange({ ...selection, sessionId, termId: event.target.value })}>
        <option value="" disabled>{terms === undefined && sessionId ? "Loading terms…" : sessionId && !terms?.length ? "No terms" : "Choose a term"}</option>
        {terms?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  </div>;
}

export function StudentAcademicPeriod({ scope, selection, onChange, children }: PeriodProps & { children: (period: StudentPeriod) => ReactNode }) {
  const { schoolId } = scope;
  const sessions = useQuery(api.functions.academic.adminSelectors.getAdminSessions, { schoolId });
  const sessionId = sessions?.find(row => row.id === (selection.sessionId ?? sessions[0]?.id))?.id as Id<"academicSessions"> | undefined;
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, sessionId ? { schoolId, sessionId, excludeArchived: true } : "skip");
  const termId = terms?.find(row => row.id === (selection.termId ?? terms.at(-1)?.id))?.id as Id<"academicTerms"> | undefined;
  if (!sessions) return <p role="status">Loading sessions…</p>;
  if (sessions.length === 0) return <p>No academic sessions are available.</p>;
  return <>
    <PeriodFields {...{ sessions, terms, sessionId, termId, selection, onChange }} />
    {sessionId && termId ? children({ sessionId, termId }) : <p role="status" className="text-sm text-ui-fg-muted">{sessionId && terms === undefined ? "Loading terms…" : "Choose a session and term."}</p>}
  </>;
}

export function StudentFees({ scope, selection, onChange }: PeriodProps) {
  const periods = useQuery(api.functions.billingCollections.listCollectionTerms, { schoolId: scope.schoolId });
  if (!periods) return <p role="status">Loading fee periods…</p>;
  const { currency, terms } = periods;
  if (!terms.length) return <p>No fee periods are available.</p>;
  const defaultPeriod = terms.find(term => term.active) ?? terms[0];
  const sessions = Array.from(new Map(terms.map(term => [term.sessionId, { id: term.sessionId, name: term.sessionName }])).values());
  const sessionId = sessions.find(row => row.id === (selection.sessionId ?? defaultPeriod.sessionId))?.id;
  const choices = terms.filter(term => term.sessionId === sessionId);
  const selected = choices.find(term => term.termId === (selection.termId ?? (choices.find(term => term.active) ?? choices[0])?.termId));
  return <>
    <PeriodFields sessions={sessions} terms={choices.map(term => ({ id: term.termId, name: term.termName }))}
      sessionId={sessionId} termId={selected?.termId} selection={selection} onChange={onChange} />
    {selected ? <StudentFeesForTerm key={selected.termId} scope={scope} period={selected} currency={currency} />
      : <p role="status" className="text-sm text-ui-fg-muted">Choose a session and term to see fees.</p>}
  </>;
}

function StudentFeesForTerm({ scope, period, currency }: { scope: StudentScope; period: StudentPeriod; currency: string }) {
  const { sessionId, termId } = period;
  const fees = useQuery(api.functions.billingCollections.getStudentTermFees, { ...scope, sessionId, termId, currency });
  return fees ? <StudentBalance fees={fees} money={value => formatBillingMinor(value, currency)} /> : <p role="status">Loading fees…</p>;
}
