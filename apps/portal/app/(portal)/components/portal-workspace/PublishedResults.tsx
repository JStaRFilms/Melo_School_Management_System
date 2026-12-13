"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { api } from "@school/convex/_generated/api";
import { formatScore } from "./format";
import type { Id } from "@school/convex/_generated/dataModel";

export function PublishedResults({ studentId, initialSessionId }: { studentId: Id<"students">; initialSessionId: Id<"academicSessions"> | null }) {
  const sessions = usePaginatedQuery(api.functions.portal.listResultSessions, { studentId }, { initialNumItems: 20 });
  const [chosenSession, setChosenSession] = useState(initialSessionId);
  const sessionId = chosenSession ?? sessions.results[0]?.sessionId ?? null;
  return <section className="space-y-4" aria-label="Published academic history">
    <h2 className="text-lg font-bold text-ui-fg">Academic history</h2>
    <label className="block text-sm text-ui-fg">Session / year
      <select className="mt-1 block h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 sm:max-w-sm" value={sessionId ?? ""} onChange={event => setChosenSession(event.target.value as Id<"academicSessions">)}>
        {!sessionId && <option value="">Choose a session</option>}
        {sessionId && !sessions.results.some(row => row.sessionId === sessionId) && <option value={sessionId}>Selected session</option>}
        {sessions.results.map(row => <option key={row.sessionId} value={row.sessionId}>{row.name}</option>)}
      </select>
    </label>
    {sessions.status === "LoadingFirstPage" && <p role="status">Loading sessions...</p>}
    {sessions.status === "CanLoadMore" && <button type="button" className="text-sm underline" onClick={() => sessions.loadMore(20)}>Load older sessions</button>}
    {sessions.status === "LoadingMore" && <p role="status">Loading older sessions...</p>}
    {sessionId && <div key={`${studentId}:${sessionId}`} className="space-y-4">
      <SessionResults studentId={studentId} sessionId={sessionId} />
      <MidtermHistory studentId={studentId} sessionId={sessionId} />
    </div>}
  </section>;
}

export function MidtermHistory({ studentId, sessionId }: { studentId: Id<"students">; sessionId: Id<"academicSessions"> }) {
  const history = usePaginatedQuery(api.functions.portal.listSessionResults, { studentId, sessionId, resultKind: "end_of_term", releaseKind: "midterm_ca" }, { initialNumItems: 6 });
  return <section className="space-y-2" aria-label="Published midterm reports">
    <h3 className="text-sm font-bold text-ui-fg">Midterm / CA reports</h3>
    <ul className="divide-y divide-ui-border">{history.results.map(item => item.mode === "graded" && item.releaseKind === "midterm_ca" && <li key={item.termId}>
      <Link href={item.href} className="block rounded-lg px-3 py-2 text-sm text-ui-fg hover:bg-ui-surface-subtle">
        <span className="block font-semibold">{item.termName} · {item.sessionName}</span>
        <span className="text-ui-fg-muted">{item.reportTitle ?? "Midterm / CA Progress Report"}</span>
      </Link>
    </li>)}</ul>
    {history.status === "Exhausted" && !history.results.length && <p className="text-sm text-ui-fg-muted">No midterm reports published for this session.</p>}
    {history.status === "CanLoadMore" && <button type="button" className="text-sm underline" onClick={() => history.loadMore(6)}>Load more midterm reports</button>}
    {(history.status === "LoadingFirstPage" || history.status === "LoadingMore") && <p role="status">Loading midterm reports…</p>}
  </section>;
}

function SessionResults({ studentId, sessionId }: { studentId: Id<"students">; sessionId: Id<"academicSessions"> }) {
  const history = usePaginatedQuery(api.functions.portal.listSessionResults, { studentId, sessionId, resultKind: "end_of_term" }, { initialNumItems: 6 });
  return <div className="space-y-3">
    <p className="text-sm text-ui-fg-muted">Published end-of-term reports only. Earlier reports retain their issued class and details.</p>
    <ul className="divide-y divide-ui-border rounded-lg border border-ui-border bg-ui-surface">
      {history.results.map(item => <li key={`${item.resultKind}:${item.termId}`}>
        <Link href={item.href} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-ui-surface-subtle">
          <span className="font-semibold text-ui-fg">{item.termName} · {item.sessionName}</span>
          {item.mode !== "needs_review" && <span className="text-ui-fg-muted">{item.className} · {item.mode === "narrative" ? "Progress report" : `Full-Term Report Card · Average ${formatScore(item.averageScore)}`}</span>}
        </Link>
      </li>)}
    </ul>
    {history.status === "LoadingFirstPage" || history.status === "LoadingMore" ? <p role="status">Loading published reports...</p> : null}
    {history.status === "CanLoadMore" && <button type="button" className="text-sm underline" onClick={() => history.loadMore(6)}>Load more terms</button>}
    {history.status === "Exhausted" && history.results.length === 0 && <p className="text-sm text-ui-fg-muted">No published reports for this session.</p>}
  </div>;
}
