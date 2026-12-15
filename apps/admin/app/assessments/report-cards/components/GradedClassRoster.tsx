"use client";

import { useMemo, type ReactNode } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { ReportCardBatchStudent } from "@school/shared";
import { WorkspacePanel } from "@school/ui";
import { ClassReleaseReview } from "../release/ClassReleasePanel";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { useReportType } from "./ReportTypeSelect";
import { BulkCertification } from "./BulkCertification";

const publication = api.functions.academic.resultPublication;

type Selection = { sessionId: Id<"academicSessions">; termId: Id<"academicTerms">; classId: Id<"classes"> };

export function GradedClassRoster({ schoolId, selection, className, students, matches, studentHref, onOpenStudent, canCertify, children, toolbar, releaseKind }: {
  releaseKind: ReportReleaseKind;
  schoolId: Id<"schools">; selection: Selection; className: string; students: ReportCardBatchStudent[] | undefined;
  matches: (name: string, number: string) => boolean; studentHref: (studentId: string) => string;
  onOpenStudent: (id: string, href: string) => void;
  canCertify?: boolean; children: ReactNode; toolbar: ReactNode;
}) {
  const { sessionId, termId, classId } = selection;
  const scopeQueries = useMemo(() => ({
    context: { query: publication.getReleaseContext, args: { schoolId } },
    period: { query: publication.getReleaseSelection, args: { schoolId, sessionId, termId, classId, releaseKind } },
  }), [schoolId, sessionId, termId, classId, releaseKind]);
  const { context, period } = useQueries(scopeQueries) as {
    context?: FunctionReturnType<typeof publication.getReleaseContext> | Error;
    period?: FunctionReturnType<typeof publication.getReleaseSelection> | Error;
  };
  const verifiedPeriod = period instanceof Error ? undefined : period;
  const verifiedContext = context instanceof Error || context?.schoolId !== schoolId ? undefined : context;
  const isActive = !!verifiedPeriod && verifiedPeriod.session.isActive && verifiedPeriod.term.isActive &&
    !verifiedPeriod.session.isArchived && !verifiedPeriod.term.isArchived && !verifiedPeriod.klass.isArchived;
  const { setReleaseKind } = useReportType();
  const bulkCertification = canCertify && isActive ? <BulkCertification scope={{ schoolId, ...selection, releaseKind }}
    context={`${className} · ${verifiedPeriod.term.name} · ${verifiedPeriod.session.name}`} /> : null;
  const canRead = !!verifiedContext && (isActive || verifiedPeriod?.released === true);
  const requests = useMemo((): RequestForQueries => {
    if (!canRead) return {};
    return { readiness: { query: publication.getClassReadiness, args: { schoolId, sessionId, termId, classId, releaseKind } } };
  }, [canRead, schoolId, sessionId, termId, classId, releaseKind]);
  // Readiness can be unavailable even when individual report previews are still readable.
  const { readiness } = useQueries(requests) as { readiness?: FunctionReturnType<typeof publication.getClassReadiness> | Error };
  if (readiness instanceof Error || !verifiedPeriod || !verifiedContext || !canRead || !readiness || !students) {
    const unavailable = readiness instanceof Error || context instanceof Error || period instanceof Error;
    return <section className="grid items-start gap-3 min-[1080px]:grid-cols-[minmax(0,1fr)_270px]" aria-label="Class reports">
      {verifiedPeriod === null ? <p role="status" className="text-sm text-ui-fg-muted">This class or term is unavailable.</p> : children}
      {verifiedPeriod !== null && <WorkspacePanel compact title="Class status">
        <div className="space-y-2 px-3.5 pb-3.5">
          <p role="status" className="text-xs text-ui-fg-muted">{unavailable ? "Class readiness is unavailable. You can still open individual reports." : verifiedPeriod && !isActive && !verifiedPeriod.released ? "New releases require an active session and term and a class that has not been archived." : "Checking class readiness…"}</p>
          {bulkCertification}
        </div>
      </WorkspacePanel>}
    </section>;
  }
  return <ClassReleaseReview releaseKind={releaseKind} onSwitchToMidterm={() => setReleaseKind("midterm_ca")} schoolId={schoolId} selection={selection} readiness={readiness}
      context={{ school: verifiedContext.schoolName, session: verifiedPeriod.session.name, term: verifiedPeriod.term.name, klass: className,
        canRelease: verifiedContext.canRelease && isActive, canExclude: verifiedContext.canExclude && isActive, releasesPaused: verifiedContext.releasesPaused }}
      workspace={{ students, matches, studentHref, onOpenStudent, toolbar, bulkCertification }} />;
}
