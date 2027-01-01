"use client";

import { Suspense, useCallback, useMemo } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDepartureGuard } from "@school/shared/drafts";
import { useActiveBranch } from "@/useActiveBranch";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { HistoricalBackfillWorkspace, type HistoricalBackfillSnapshot, type HistoricalBackfillStudent, type HistoricalBackfillSubject } from "./components/HistoricalBackfillWorkspace";

interface SelectorOption {
  id: string;
  name: string;
}

export default function HistoricalBackfillPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return (
    <Suspense fallback={<PageFallback />}>
      {schoolId ? <HistoricalBackfillPageContent key={schoolId} schoolId={schoolId} /> : <PageFallback />}
    </Suspense>
  );
}

function HistoricalBackfillPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const { requestDeparture } = useDepartureGuard();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const selection = useMemo(
    () => ({
      sessionId: searchParams.get("sessionId"),
      termId: searchParams.get("termId"),
      classId: searchParams.get("classId"),
    }),
    [searchParams]
  );

  const wrongBranch = searchParams.has("schoolId") && searchParams.get("schoolId") !== schoolId;
  const sessions = useQuery(
    "functions/academic/adminSelectors:getAdminSessions" as never, { schoolId } as never
  ) as SelectorOption[] | undefined;
  const sessionIsValid = sessions?.some((option) => option.id === selection.sessionId);
  const terms = useQuery(
    "functions/academic/adminSelectors:getTermsBySession" as never,
    !wrongBranch && sessionIsValid
      ? ({ schoolId, sessionId: selection.sessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;
  const classes = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never, { schoolId } as never
  ) as SelectorOption[] | undefined;

  const classIsValid = !selection.classId || classes?.some((option) => option.id === selection.classId);
  const termIsValid = !selection.termId || terms?.some((option) => option.id === selection.termId);
  const hasValidTuple = !wrongBranch && selection.sessionId && selection.termId && selection.classId && classIsValid && termIsValid && sessionIsValid;

  const students = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    hasValidTuple
      ? ({ schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId } as never)
      : ("skip" as never)
  ) as HistoricalBackfillStudent[] | undefined;
  const subjects = useQuery(
    "functions/academic/adminSelectors:getSubjectsByClass" as never,
    !wrongBranch && selection.classId && classIsValid
      ? ({ schoolId, classId: selection.classId } as never)
      : ("skip" as never)
  ) as HistoricalBackfillSubject[] | undefined;
  const existingTotals = useQuery(
    "functions/academic/historicalTermTotals:listHistoricalTermTotalsForClassTerm" as never,
    hasValidTuple
      ? ({ schoolId, sessionId: selection.sessionId, termId: selection.termId, classId: selection.classId } as never)
      : ("skip" as never)
  ) as HistoricalBackfillSnapshot[] | undefined;

  const saveHistoricalTotals = useMutation(
    "functions/academic/historicalTermTotals:saveHistoricalTermTotalsBulk" as never
  );

  const replaceSelection = useCallback(
    async (next: { sessionId?: string | null; termId?: string | null; classId?: string | null }) => {
      if (!await requestDeparture({ kind: "close" })) return;
      const params = new URLSearchParams(searchParams.toString());
      params.set("schoolId", schoolId);
      if (wrongBranch) for (const key of ["sessionId", "termId", "classId", "returnTo"]) params.delete(key);

      const apply = (key: "sessionId" | "termId" | "classId") => {
        const value = next[key];
        if (value === undefined) return;
        if (value) {
          params.set(key, value);
        } else {
          params.delete(key);
        }
      };

      apply("sessionId");
      apply("termId");
      apply("classId");

      if (next.sessionId !== undefined) {
        params.delete("termId");
        params.delete("classId");
      } else if (next.termId !== undefined) {
        params.delete("classId");
      }

      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, requestDeparture, router, schoolId, searchParams, wrongBranch]
  );

  const scope = [
    classes?.find((option) => option.id === selection.classId)?.name,
    terms?.find((option) => option.id === selection.termId)?.name,
    sessions?.find((option) => option.id === selection.sessionId)?.name,
  ].filter(Boolean).join(" · ");

  const { sessionId, termId, classId } = selection;
  const isSelectionUnavailable = wrongBranch || (selection.sessionId && sessions && !sessionIsValid) || (terms && !termIsValid) || (classes && !classIsValid);

  const handleSave = useCallback(
    async (args: {
      sessionId: string;
      termId: string;
      classId: string;
      entries: Array<{
        studentId: string;
        subjectId: string;
        total: number;
        notes?: string | null;
      }>;
    }) =>
      (await saveHistoricalTotals({ ...args, schoolId } as never)) as {
        created: number;
        updated: number;
      },
    [saveHistoricalTotals, schoolId]
  );

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Academics / Report cards" title="Historical totals"
        description={scope || "Enter recorded totals from earlier terms."}
        actions={<Link href="/assessments/report-cards" className={workspaceControlClass}>Back to report cards</Link>} />

      <fieldset className="grid min-w-0 gap-3 rounded-xl border border-ui-border bg-ui-surface p-3 sm:grid-cols-3">
        <legend className="sr-only">Choose a class and period for historical totals</legend>
        <label className="grid min-w-0 gap-1 text-xs font-bold">
          Session
          <select value={selection.sessionId ?? ""} disabled={!sessions}
            onChange={(event) => replaceSelection({ sessionId: event.target.value || null })}
            className={workspaceInputClass}>
            <option value="">{sessions ? "Select a session" : "Loading sessions…"}</option>
            {sessions?.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs font-bold">
          Term
          <select value={selection.termId ?? ""} disabled={!selection.sessionId || !terms}
            onChange={(event) => replaceSelection({ termId: event.target.value || null })}
            className={workspaceInputClass}>
            <option value="">{!selection.sessionId ? "Choose a session first" : terms ? "Select a term" : "Loading terms…"}</option>
            {terms?.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs font-bold">
          Class
          <select value={selection.classId ?? ""} disabled={!selection.termId || !classes}
            onChange={(event) => replaceSelection({ classId: event.target.value || null })}
            className={workspaceInputClass}>
            <option value="">{!selection.termId ? "Choose a term first" : classes ? "Select a class" : "Loading classes…"}</option>
            {classes?.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
      </fieldset>

      {isSelectionUnavailable ? (
        <p role="status" className="text-sm text-ui-fg-muted">This class or period is not available. Choose another selection.</p>
      ) : !sessionId || !termId || !classId ? (
        <p className="text-sm text-ui-fg-muted">Choose a session, term, and class to see the roster.</p>
      ) : students === undefined || subjects === undefined || existingTotals === undefined ? (
        <p role="status" className="text-sm text-ui-fg-muted">Loading historical totals…</p>
      ) : (
        <HistoricalBackfillWorkspace
          key={JSON.stringify(selection)}
          sessionId={sessionId}
          termId={termId}
          classId={classId}
          students={students}
          subjects={subjects}
          existingTotals={existingTotals}
          onSave={handleSave}
        />
      )}
    </div>
  );
}

function PageFallback() {
  return <p role="status" className="py-4 text-sm text-ui-fg-muted">Loading historical totals…</p>;
}
