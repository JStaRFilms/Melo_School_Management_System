"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspaceProfileIdentity, WorkspaceTabStrip, workspaceControlClass, workspaceIdentityLinkClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useAdminSections } from "@/AdminWorkspaceFrame";
import { LifecycleStatusBadge } from "@/components/lifecycle/LifecycleHistory";
import { QueryErrorBoundary } from "../../academic/students/components/QueryErrorBoundary";
import { StudentAcademics, StudentAttendanceSummary } from "./StudentAcademics";
import { StudentAcademicPeriod, StudentFees } from "./StudentRecordPeriod";
import { StudentOverview } from "./StudentOverview";
import {
  authorizedStudentProfileHref, studentDrawerDefaults, studentPeriodParams, studentRecordPermissions,
  type StudentDrawerContext, type StudentPeriodSelection, type StudentRecordTab, type StudentReportContext, type StudentScope,
} from "./student-record-scope";

type Summary = NonNullable<FunctionReturnType<typeof api.functions.academic.studentEnrollment.getStudentRecordSummary>>;
type RecordProps = StudentScope & { initialPeriod?: StudentPeriodSelection; report?: StudentReportContext };
type DrawerProps = RecordProps & { context: StudentDrawerContext; contextClassName?: string; editorReturnTo?: string; onClose: () => void };
const unavailable = "This student record isn’t available.";

export function StudentQuickDrawer(props: DrawerProps) {
  return <QueryErrorBoundary key={`${props.schoolId}:${props.studentId}`} message={unavailable} fallback={<UnavailableDrawer onClose={props.onClose} />}>
    <DrawerReader {...props} />
  </QueryErrorBoundary>;
}

function UnavailableDrawer({ onClose }: { onClose: () => void }) {
  return <WorkspaceDialog title="Student profile" placement="right" wide scrollBody dismissOnBackdrop onClose={onClose}>
    <p role="alert" className="text-sm text-status-error-fg">{unavailable}</p>
    <button className={`${workspaceControlClass} mt-3`} type="button" onClick={onClose}>Clear selection</button>
  </WorkspaceDialog>;
}

function DrawerReader({ context, onClose, schoolId, studentId, ...props }: DrawerProps) {
  const student = useQuery(api.functions.academic.studentEnrollment.getStudentRecordSummary, { schoolId, studentId });
  return <StudentRecordView {...props} {...{ schoolId, studentId, onClose }}
    student={context === "students" && student?.status === "archived" ? null : student} initialTab={studentDrawerDefaults[context]} />;
}

export function FullStudentRecord(props: RecordProps & { initialTab?: string | null; back?: string | null }) {
  const { schoolId, studentId } = props;
  return <QueryErrorBoundary key={`${schoolId}:${studentId}`} message={unavailable}>
    <FullRecordReader {...props} />
  </QueryErrorBoundary>;
}

function FullRecordReader(props: RecordProps & { initialTab?: string | null; back?: string | null }) {
  const { schoolId, studentId } = props;
  const student = useQuery(api.functions.academic.studentEnrollment.getStudentRecordSummary, { schoolId, studentId });
  if (student === undefined) return <p role="status">Loading student profile…</p>;
  if (!student) return <p role="status">{unavailable}</p>;
  return <StudentRecordView {...props} student={student} />;
}

function StudentRecordView({ schoolId, studentId, student, initialPeriod, initialTab, onClose, report, back, contextClassName, editorReturnTo }: RecordProps & {
  student: Summary | null | undefined; initialTab?: string | null; onClose?: () => void; back?: string | null; contextClassName?: string; editorReturnTo?: string;
}) {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const sections = useAdminSections();
  const permissions = studentRecordPermissions(workspaceAccess, sections.some(section => section.href === "/billing/collections"));
  const compact = onClose !== undefined;
  const [pickedTab, setPickedTab] = useState(initialTab);
  const tab = permissions.tabs.find(item => item.value === (compact ? pickedTab : initialTab))?.value ?? "overview";
  const [pickedPeriod, setSelection] = useState<StudentPeriodSelection>();
  const id = useId();
  if (!student) {
    if (!onClose) return null;
    if (student === null) return <UnavailableDrawer onClose={onClose} />;
    return <WorkspaceDialog title="Student profile" placement="right" wide scrollBody dismissOnBackdrop onClose={onClose}>
      <p role="status">Loading student profile…</p>
    </WorkspaceDialog>;
  }
  const initialSession = initialPeriod?.sessionId ?? student.sessionId ?? undefined;
  const selection = (compact ? pickedPeriod : undefined) ?? {
    sessionId: initialSession,
    termId: initialPeriod?.termId ?? (initialSession === student.sessionId ? student.termId ?? undefined : undefined),
    classId: initialPeriod?.classId,
  };
  const scope = { schoolId, studentId };
  function selectTab(next: StudentRecordTab) {
    if (compact) setPickedTab(next);
    else {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url);
    }
  }
  function changePeriod(next: StudentPeriodSelection) {
    if (compact) setSelection(next);
    else {
      const url = new URL(window.location.href);
      for (const key of ["sessionId", "termId", "classId"] as const) {
        const value = next[key];
        if (value !== undefined) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      }
      window.history.replaceState(null, "", url);
    }
  }
  const href = compact ? authorizedStudentProfileHref(workspaceAccess, Boolean(selectedSchoolId), {
    ...scope, ...studentPeriodParams(selection), tab, ...(report && { returnTo: report.href }),
  }) : undefined;
  const status = student.status === "archived" ? <StatusBadge label="Archived" /> : <LifecycleStatusBadge status={student.status} />;
  const className = contextClassName ?? student.className;
  const reportParams = report && new URLSearchParams(report.href.split("?")[1]);
  const identity = <WorkspaceProfileIdentity name={student.name} photoUrl={student.photoUrl} heading={compact ? "h3" : "h1"} badge={status}
    detail={`${student.admissionNumber} · ${className}`} title={href ? <Link href={href} aria-label={`${student.name}, student profile`} className={`${workspaceIdentityLinkClass} inline-block py-1`}>
      {student.name}<ChevronRight aria-hidden="true" className="ml-1 inline size-4" />
    </Link> : undefined} />;
  const tabs = <WorkspaceTabStrip id={id} label="Student profile sections" tabs={permissions.tabs} active={tab} onSelect={selectTab} />;
  const periodProps = { scope, selection, onChange: changePeriod };
  const panels = permissions.tabs.map(item => <section key={item.value} hidden={tab !== item.value} role="tabpanel" tabIndex={0} id={`${id}-${item.value}-panel`}
    aria-labelledby={`${id}-${item.value}`} className="min-w-0 space-y-3 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
    {tab === item.value && <QueryErrorBoundary key={`${schoolId}:${studentId}:${tab}`} message={`Couldn’t load ${item.label.toLowerCase()}.`}>
      {tab === "overview" && (permissions.enrollment && student.status !== "archived" ? <StudentOverview {...{ scope, selection }} className={student.className} editorReturnTo={editorReturnTo} />
        : <WorkspaceDetail title="Student details" rows={[["Admission no.", student.admissionNumber], ["Class", className], ["Enrollment", status]]} />)}
      {tab === "fees" && <StudentFees {...periodProps} />}
      {(tab === "results" || tab === "attendance") && <StudentAcademicPeriod {...periodProps}>{period => {
        const classId = (selection.classId && selection.sessionId === period.sessionId ? selection.classId
          : period.sessionId === student.sessionId ? student.classId : undefined) as Id<"classes"> | undefined;
        // A report roster already has the exact review URL, including its report type and draft mode.
        const reportContext = reportParams?.get("schoolId") === schoolId && reportParams.get("studentId") === studentId &&
          reportParams.get("sessionId") === period.sessionId && reportParams.get("termId") === period.termId &&
          (!classId || reportParams.get("classId") === classId) ? report : undefined;
        const key = `${period.sessionId}:${period.termId}:${classId}`;
        return tab === "results" ? <StudentAcademics key={key} scope={scope} period={period} classId={classId} compact={compact}
          canReadReports={permissions.reports} report={reportContext} /> : <StudentAttendanceSummary key={key} scope={scope} period={period} />;
      }}</StudentAcademicPeriod>}
    </QueryErrorBoundary>}
  </section>);
  return onClose ? <WorkspaceDialog title="Student profile" placement="right" wide scrollBody dismissOnBackdrop onClose={onClose}
    headerContent={<div className="space-y-2 px-4">{identity}{tabs}</div>}>
    {panels}
  </WorkspaceDialog> : <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs font-extrabold text-ui-fg-muted">People / Student profile</p>
      {back && <Link href={back} className={workspaceControlClass}><ArrowLeft size={14} aria-hidden="true" /> Back to report</Link>}
    </div>
    <div className="rounded-xl border border-ui-border bg-ui-surface p-3.5">{identity}</div>
    <div className="border-b border-ui-border">{tabs}</div>
    {panels}
  </>;
}
