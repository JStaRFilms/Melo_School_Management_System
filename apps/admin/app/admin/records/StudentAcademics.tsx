"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { ExpandableChipList, StatusBadge, WorkspaceDetail, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { ReportResults } from "../../assessments/report-cards/components/ReportResults";
import { QueryErrorBoundary } from "../../academic/students/components/QueryErrorBoundary";
import { studentReportHref, type StudentPeriod, type StudentReportContext, type StudentScope } from "./student-record-scope";

type AcademicProps = { scope: StudentScope; period: StudentPeriod; classId?: Id<"classes">; compact: boolean; canReadReports: boolean; report?: StudentReportContext };

export function StudentAcademics(props: AcademicProps) {
  const { scope, period, classId, compact, canReadReports, report } = props;
  const fallbackHref = report?.href ?? (classId ? studentReportHref(scope, period, classId, report?.releaseKind) : undefined);
  return <>
    {canReadReports && <QueryErrorBoundary message="Couldn’t load report scores." fallback={<WorkspaceDetail title="Report card" description="Scores are unavailable for this period.">
      {fallbackHref && <ReportLink href={fallbackHref} onOpen={report?.onOpen} />}
    </WorkspaceDetail>}>
      <ReportSnapshot {...props} />
    </QueryErrorBoundary>}
    {(compact || !canReadReports) && <QueryErrorBoundary message="Couldn’t load subjects."><StudentSubjects {...{ scope, period, classId, compact }} /></QueryErrorBoundary>}
  </>;
}

function ReportLink({ href, onOpen }: { href: string; onOpen?: () => void }) {
  return <Link href={href} className={workspaceControlClass} onClick={onOpen}>Open report</Link>;
}

function ReportSnapshot({ scope, period, classId, compact, report }: AcademicProps) {
  const [expanded, setExpanded] = useState(false);
  const scores = useQuery(api.functions.academic.reportCards.getStudentRecordResults, {
    ...scope, ...period, ...(classId && { classId }), ...(report?.releaseKind && { releaseKind: report.releaseKind }),
  });
  const resolvedClass = scores?.classId ?? classId;
  const href = report?.href ?? (resolvedClass && studentReportHref(scope, period, resolvedClass, report?.releaseKind));
  const badge = scores && (scores.certifiedAt ? <StatusBadge label="Certified" tone="success" /> : scores.summary.pendingSubjects > 0
    ? <StatusBadge label="Scores missing" tone="warning" borderStyle="dashed" /> : <StatusBadge label="Not certified" />);
  const readiness = <WorkspaceDetail title="Report card" rows={badge ? [[report?.releaseKind === "midterm_ca" ? "Midterm report" : "End-of-term report", badge]] : undefined}>
    {scores === undefined && <p role="status" className="text-sm text-ui-fg-muted">Loading report scores…</p>}
    {href && <div className="mt-2"><ReportLink href={href} onOpen={report?.onOpen} /></div>}
  </WorkspaceDetail>;
  if (compact || !scores) return readiness;
  return <div className="grid items-start gap-3 min-[1080px]:grid-cols-[minmax(0,2fr)_minmax(225px,1fr)]">
    <ReportResults reportCard={scores} expanded={expanded} onToggle={() => setExpanded(value => !value)} searchable />
    {readiness}
  </div>;
}

function StudentSubjects({ scope, period, classId, compact }: Pick<AcademicProps, "scope" | "period" | "classId" | "compact">) {
  const result = useQuery(api.functions.academic.studentEnrollment.getStudentRecordSubjects, {
    ...scope, sessionId: period.sessionId, ...(classId && { classId }),
  });
  const [search, setSearch] = useState("");
  const subjects = result?.subjects ?? [];
  const match = subjects.filter(subject => subject.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <WorkspaceDetail title="Subjects this term">
    {result === undefined ? <p role="status">Loading subjects…</p> : subjects.length === 0 ? <p className="text-sm text-ui-fg-muted">No subjects recorded for this period.</p>
      : compact ? <ExpandableChipList items={subjects.map(subject => ({ id: subject.id, label: subject.name }))}
        previewCount={4} expandLabel={`See all ${subjects.length} subjects`} collapseLabel="Show fewer subjects" />
      : <>
        <input type="search" aria-label="Search subjects" placeholder="Search subjects" value={search} onChange={event => setSearch(event.target.value)} className={`${workspaceInputClass} sm:max-w-xs`} />
        {match.length ? <ul className="mt-2 divide-y divide-ui-border text-sm">{match.map(subject => <li key={subject.id} className="py-2 font-semibold">{subject.name}</li>)}</ul>
          : <p role="status" className="mt-2 text-sm text-ui-fg-muted">No subjects match your search.</p>}
      </>}
  </WorkspaceDetail>;
}

const checkInDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export function StudentAttendanceSummary({ scope, period }: { scope: StudentScope; period: StudentPeriod }) {
  const attendance = useQuery(api.functions.academic.studentEnrollment.getStudentRecordAttendance, { ...scope, ...period });
  if (attendance === undefined) return <p role="status">Loading attendance…</p>;
  if (!attendance) return <p>Attendance isn’t available for this period.</p>;
  const { daysPresent, note, recent, gateEnabled } = attendance;
  return <>
    <WorkspaceDetail title="Term attendance" description={daysPresent === null && !note ? "No report-card attendance recorded for this term." : undefined}
      rows={[...(daysPresent !== null ? [["Days present", daysPresent] as const] : []), ...(note ? [["Attendance note", note] as const] : [])].map(([label, value]) => [label, value])} />
    {gateEnabled && <WorkspaceDetail title="Recent gate activity" description={!recent.length ? "No gate check-ins recorded for this term." : undefined}>
      <ul className="divide-y divide-ui-border">{recent.map(row => <li key={row.id} className="flex justify-between gap-2 py-2 text-xs">
        <span>{row.direction === "in" ? "Arrival" : "Departure"}</span><time dateTime={new Date(row.at).toISOString()} className="font-bold">{checkInDate.format(row.at)}</time>
      </li>)}</ul>
    </WorkspaceDetail>}
  </>;
}
