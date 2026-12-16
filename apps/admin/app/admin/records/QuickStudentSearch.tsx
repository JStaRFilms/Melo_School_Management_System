"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceInputClass } from "@school/ui";

const query = api.functions.adminSearch.quickStudentSearch;
type Hits = FunctionReturnType<typeof query>;
export type StudentSearchHit = Hits[number];

export function QuickStudentSearch({ schoolId, sessionId, onSelect }: {
  schoolId: Id<"schools">;
  sessionId?: Id<"academicSessions">;
  onSelect: (student: StudentSearchHit) => void;
}) {
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const [input, setInput] = useState("");
  const [settled, setSettled] = useState("");
  const search = input.trim();
  const terms = search.match(/[\p{L}\p{N}]+/gu);
  const tooManyTerms = (terms?.length ?? 0) > 16;
  const searchable = search.length >= 2 && Boolean(terms?.length) && !tooManyTerms;
  useEffect(() => {
    const timer = setTimeout(() => setSettled(search), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const sent = searchable && settled === search;
  const request = useMemo((): RequestForQueries => sent ? {
    students: { query, args: { schoolId, ...(sessionId && { sessionId }), search } },
  } : {}, [schoolId, search, sent, sessionId]);
  const { students } = useQueries(request) as { students?: Hits | Error };
  const hits = sent && Array.isArray(students) ? students : [];
  const error = sent && students instanceof Error;
  return <div className="relative min-w-0">
    <label htmlFor={id} className="mb-1 block text-xs font-extrabold">Quick student search</label>
    <input id={id} ref={searchInput} type="search" value={input} maxLength={100} className={workspaceInputClass}
      placeholder="Find by name or admission number" onChange={event => setInput(event.target.value)} onKeyDown={event => {
        if (event.key === "ArrowDown" && hits.length) { event.preventDefault(); firstResult.current?.focus(); }
      }} />
    {tooManyTerms ? <p role="status" className="mt-1 text-xs text-ui-fg-muted">Enter a shorter name or admission number.</p> : null}
    {searchable && <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border border-ui-border bg-ui-surface shadow-sm">
      {error ? <p role="alert" className="p-2.5 text-sm text-ui-fg-muted">Couldn’t search student records. Change your search to try again.</p>
        : !sent || students === undefined ? <p role="status" className="p-2.5 text-sm text-ui-fg-muted">Searching students…</p>
          : !hits.length ? <p role="status" className="p-2.5 text-sm text-ui-fg-muted">No students match your search.</p>
            : <ul aria-label="Matching students" className="max-h-64 divide-y divide-ui-border overflow-y-auto">
              {hits.map((student, index) => <li key={student.studentId}>
                <button ref={index === 0 ? firstResult : undefined} type="button"
                  className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 break-words px-2.5 py-2 text-left text-sm hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg"
                  onClick={() => {
                    searchInput.current?.focus();
                    setInput("");
                    onSelect(student);
                  }}>
                  <span className="font-extrabold">{student.name}</span>
                  <span className="text-xs text-ui-fg-muted">{[student.admissionNumber, student.className].filter(Boolean).join(" · ")}</span>
                </button>
              </li>)}
            </ul>}
    </div>}
  </div>;
}
