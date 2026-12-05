"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ReportCardBatchStudent } from "@school/shared";
import { StatusBadge, WorkspacePanel, WorkspacePriority, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";

const confirmation = "I reviewed this roster and understand that releasing it makes these reports visible to families.";
const restoreConfirmation = "I reviewed this student and want to restore them to the class release roster.";
type Selection = { sessionId: string; termId: string; classId: string };
type Context = { school: string; session: string; term: string; klass: string; canRelease: boolean; canExclude: boolean; releasesPaused?: boolean };
type Release = { releasedAt: number; releasedByName?: string; eligibleCount: number; certifiedCount: number; excludedCount: number };
const button = workspaceControlClass;
type Readiness = FunctionReturnType<typeof api.functions.academic.resultPublication.getClassReadiness>;
type ReviewProps = { schoolId: Id<"schools">; selection: Selection; context: Context };
type WorkspaceRoster = {
  students: ReportCardBatchStudent[];
  matches: (name: string, number: string) => boolean;
  studentHref: (studentId: string) => string;
};

function releaseArgs(schoolId: Id<"schools">, selection: Selection) {
  return { schoolId, sessionId: selection.sessionId as Id<"academicSessions">, termId: selection.termId as Id<"academicTerms">, classId: selection.classId as Id<"classes"> };
}

export function ReviewDialog({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement;
    ref.current?.querySelector<HTMLElement>("h2")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); }
      if (event.key !== "Tab" || !ref.current) return;
      const elements = [...ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]')];
      if (!elements.length) { event.preventDefault(); return; }
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current.querySelector("h2") || !ref.current.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !ref.current.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); previousFocus.current?.focus(); };
  }, []);
  return <div className="rc-no-print fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--melo-scrim)] sm:p-4" role="presentation"><div ref={ref} role="dialog" aria-modal="true" aria-labelledby="release-dialog-title" className="h-full w-full space-y-4 overflow-y-auto overscroll-contain bg-ui-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm text-ui-fg sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-xl sm:p-6 sm:shadow-xl"><h2 id="release-dialog-title" tabIndex={-1} className="text-xl font-extrabold">{title}</h2>{children}</div></div>;
}

export function ClassReleasePanel(props: ReviewProps) {
  const readiness = useQuery(api.functions.academic.resultPublication.getClassReadiness, releaseArgs(props.schoolId, props.selection));
  return <ClassReleaseReview {...props} readiness={readiness} />;
}

export function ClassReleaseReview({ schoolId, selection, context, readiness, workspace }: ReviewProps & { readiness: Readiness | undefined; workspace?: WorkspaceRoster }) {
  const args = releaseArgs(schoolId, selection);
  const release = useMutation(api.functions.academic.resultPublication.releaseClassResults);
  const exclude = useMutation(api.functions.academic.resultPublication.excludeStudent);
  const restore = useMutation(api.functions.academic.resultPublication.restoreExcludedStudent);
  const [dialog, setDialog] = useState<"release" | "exclude" | "restore" | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [openedExclusionId, setOpenedExclusionId] = useState<Id<"classResultExclusions"> | null>(null);
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [staleKey, setStaleKey] = useState<string | null>(null);
  const [savedRelease, setSavedRelease] = useState<Release | null>(null);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const releasedHeading = useRef<HTMLHeadingElement>(null);
  const close = () => { if (!pending) { setDialog(null); setOpenedExclusionId(null); setChecked(false); setError(""); setReason(""); } };
  const rosterChanged = dialog === "release" && !!readiness && openedKey !== readiness.reviewKey;
  const staleReview = rosterChanged || (!!readiness && !!staleKey && readiness.reviewKey === staleKey);
  const current = readiness && !staleReview;
  useEffect(() => {
    if (dialog === "release" && readiness && openedKey !== readiness.reviewKey) setChecked(false);
  }, [dialog, openedKey, readiness]);
  const released = readiness?.released ?? savedRelease;
  const blocked = readiness ? readiness.rows.filter(r => r.status === "blocked").length : 0;
  const selected = readiness?.rows.find(r => r.studentId === studentId);
  const contextLabel = `${context.school} / ${context.klass} / ${context.session} / ${context.term}`;
  const reviewHref = (id: string) => `/assessments/report-cards?${new URLSearchParams({ ...selection, studentId: id, schoolId })}`;
  const needsAdmin = (code: string | null) => code !== null && code !== "not_certified" && code !== "enrollment_status";
  const order = new Map(workspace?.students.map((student, index) => [student.studentId, index]));
  const rows = workspace && readiness ? [...readiness.rows].sort((a, b) =>
    (order.get(a.studentId) ?? order.size) - (order.get(b.studentId) ?? order.size) || a.name.localeCompare(b.name) || a.admissionNumber.localeCompare(b.admissionNumber)
  ).filter(row => workspace.matches(row.name, row.admissionNumber)) : readiness?.rows;
  const releaseButton = (context.canRelease || (!workspace && context.releasesPaused)) && !released && <button type="button" className={workspace ? workspacePrimaryClass : button} disabled={!!context.releasesPaused || !context.canRelease || !readiness?.ready || !readiness.reviewKey || !current || pending} onClick={() => { setOpenedKey(readiness?.reviewKey ?? null); setChecked(false); setError(""); setDialog("release"); }}>Review release</button>;
  const statusContent = <div role="status" className="space-y-1"><h2 ref={releasedHeading} tabIndex={released ? -1 : undefined} className="font-extrabold">{released ? "Released to families" : readiness?.ready && current && !context.releasesPaused ? "Ready to release" : workspace ? "Not released" : "Not published"}</h2>
    <p className="text-xs text-ui-fg-muted">{released ? `Original release: ${new Date(released.releasedAt).toLocaleString()} by ${released.releasedByName || "Staff member"}. The released roster is frozen.` : "Families cannot see these results until this class is released."}</p></div>;
  return <section className={workspace ? "grid items-start gap-3 min-[1080px]:grid-cols-[minmax(0,1fr)_250px] min-[1250px]:grid-cols-[minmax(0,1fr)_285px]" : "space-y-5"} aria-label="Class release readiness">
    {!workspace && <>
      <p className="font-semibold">{contextLabel}</p>
      <div className="space-y-4 rounded-xl border border-ui-border bg-ui-surface p-5">
        {statusContent}
        {readiness ? <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Eligible", released?.eligibleCount ?? readiness.eligibleCount], ["Certified", released?.certifiedCount ?? readiness.certifiedCount], ["Missing certification", released ? 0 : readiness.eligibleCount - readiness.certifiedCount], ["Excluded", released?.excludedCount ?? readiness.excludedCount]].map(([label, count]) => <div key={label} className="rounded-lg bg-ui-surface-subtle p-3"><dt>{label}</dt><dd className="text-2xl font-bold">{count}</dd></div>)}</dl> : <p role="status">Loading readiness…</p>}
      </div>
    </>}
    {readiness && <WorkspacePanel compact title={workspace ? `${context.klass} roster` : "Reviewed roster"} description={workspace ? `Graded report cards · ${readiness.rows.length} students` : undefined}>
      {!rows?.length ? <p className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">{readiness.rows.length ? "No students match your search." : "Roster needs review. No eligible students found."}</p> : <>
        <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.7fr)_112px] gap-2 border-t border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-extrabold text-ui-fg-muted min-[860px]:grid"><span>Student</span><span>Report status</span><span>Reason</span><span>Action</span></div>
        <ul className="divide-y divide-ui-border border-t border-ui-border">{rows.map(row => {
          const archived = row.exclusionSource === "archived_before_term";
          const excluded = row.status === "excluded";
          const certified = row.status === "certified";
          const canReview = workspace ? order.has(row.studentId) || certified : row.status === "blocked" && !needsAdmin(row.reasonCode);
          return <li key={row.studentId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3.5 text-xs min-[860px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.7fr)_112px]">
            <div className="min-w-0 break-words"><strong className="text-sm font-extrabold">{row.name}</strong><span className="block text-ui-fg-muted">{row.admissionNumber}</span></div>
            <div><StatusBadge label={certified ? "Certified" : archived ? "Archived before term" : excluded ? "Excluded" : "Needs attention"} tone={certified ? "success" : excluded ? "neutral" : "warning"} borderStyle={certified ? "solid" : excluded ? "dotted" : "dashed"} className="max-w-[140px] !whitespace-normal min-[860px]:max-w-full" /></div>
            <div className="col-span-2 break-words text-ui-fg-muted min-[860px]:col-span-1">{row.reason ?? <span className="hidden min-[860px]:inline">—</span>}{archived ? <span className="block">{row.archivedAt === null ? "Archive date unavailable." : `Archived ${new Date(row.archivedAt).toLocaleString()}.`} {row.termStartDate === null ? "Term start date unavailable." : `This term began ${new Date(row.termStartDate).toLocaleString()}.`}</span> : excluded && <span className="block">Approved by {row.approvedByName || "Staff member"}</span>}
              {row.status === "blocked" && needsAdmin(row.reasonCode) && <span className="block">{context.canExclude && row.canExclude ? "Review this student before excluding them from this release." : "Contact your school administrator for review"}</span>}
            </div>
            <div className="col-span-2 flex flex-wrap gap-1.5 empty:hidden min-[860px]:col-span-1 min-[860px]:flex-col min-[860px]:items-start">
              {canReview && <Link className={`${button} whitespace-nowrap`} href={workspace?.studentHref(row.studentId) ?? reviewHref(row.studentId)} aria-label={workspace ? `Open report for ${row.name}` : undefined}>{workspace ? "Open report" : "Review report card"}</Link>}
              {context.canExclude && !released && row.canExclude && <button type="button" className={button} onClick={() => { setStudentId(row.studentId); setReason(""); setChecked(false); setError(""); setDialog("exclude"); }}>Exclude student</button>}
              {context.canExclude && !released && row.canRestore && row.activeExclusionId && <button type="button" className={button} onClick={() => { setStudentId(row.studentId); setOpenedExclusionId(row.activeExclusionId); setReason(""); setChecked(false); setError(""); setDialog("restore"); }}>Undo exclusion</button>}
            </div>
          </li>;
        })}</ul>
      </>}
      {readiness.excludedCount > 0 && workspace && <p className="border-t border-ui-border p-3.5 text-xs text-ui-fg-muted">Excluded students are not counted as eligible.</p>}
      {released && <p className="border-t border-ui-border p-3.5 text-xs text-ui-fg-muted">This release keeps the original roster and reports. Later additions or corrections require a reviewed amendment.</p>}
    </WorkspacePanel>}
    {workspace && readiness ? <aside className="space-y-3 min-[1080px]:row-start-1 min-[1080px]:col-start-2">
      {!released && <WorkspacePriority compact label="Next step"
        title={!current ? "Review the updated roster" : blocked ? "Review reports that need attention" : readiness.ready ? "All eligible reports are certified" : "Review enrollment"}
        description={blocked ? `${blocked} of ${readiness.eligibleCount} eligible ${readiness.eligibleCount === 1 ? "student needs" : "students need"} attention before release.` : `${readiness.certifiedCount} of ${readiness.eligibleCount} eligible reports certified.`}
      />}
      <WorkspacePanel compact title="Class release"><div className="space-y-2 border-t border-ui-border p-3.5 text-sm">
        {statusContent}{releaseButton}
        {context.releasesPaused && !released && <p role="status" className="text-xs">New class releases are paused for this school.</p>}
      </div></WorkspacePanel>
    </aside> : <footer className="space-y-2">{releaseButton}
      {(context.canRelease || context.releasesPaused) && !released && (context.releasesPaused || !readiness?.ready || !current) && <p role="status">{context.releasesPaused ? "New class releases are paused for this school." : !readiness ? "Loading readiness..." : !current ? "The roster changed. Review the updated list before releasing." : blocked ? `${blocked} students need attention.` : "Roster needs review."}</p>}
    </footer>}
    <p role="status" aria-live="polite">{notice}</p>
    {dialog === "exclude" && selected && <ReviewDialog title="Exclude student?" onClose={close}><p>{selected.name} ({selected.admissionNumber}) from {contextLabel}</p><p>This student will not receive this class release, even if a report is certified. You can undo this exclusion before the class is released. The decision is recorded for review.</p>
      <label className="block font-semibold">Reason<textarea className="mt-2 block min-h-11 w-full rounded border border-ui-border bg-ui-surface p-2 text-ui-fg" value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "exclusion-error" : undefined} rows={4} /></label>
      {error && <p id="exclusion-error" role="alert" className="text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-3"><button type="button" className={button} onClick={close} disabled={pending}>Cancel</button><button type="button" className={button} disabled={pending || reason.trim().length < 10 || reason.trim().length > 500} onClick={async () => { setPending(true); setError(""); try { await exclude({ ...args, studentId: selected.studentId as Id<"students">, reason: reason.trim() }); setDialog(null); setReason(""); setNotice("Exclusion recorded. Review the updated roster."); } catch (e) { setError(e instanceof Error ? e.message : "Exclusion failed."); } finally { setPending(false); } }}>Confirm exclusion</button></div></ReviewDialog>}
    {dialog === "restore" && selected && openedExclusionId && <ReviewDialog title="Undo student exclusion?" onClose={close}><p>{selected.name} ({selected.admissionNumber}) in {contextLabel}</p><p>Restoring this student returns them to the class release roster. They must still meet all certification and enrollment checks before this class can be released. Both the original exclusion and this reversal remain in the audit history.</p>
      {selected.status === "excluded" && selected.reason && <p className="rounded-lg bg-ui-surface-subtle p-3 text-sm"><span className="font-semibold">Original exclusion reason: </span>{selected.reason}</p>}
      {selected.activeExclusionId !== openedExclusionId && <p role="alert" className="text-status-error-fg">This exclusion changed. Close this window and review the updated roster before restoring.</p>}
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="accent-ui-accent" checked={checked} onChange={e => setChecked(e.target.checked)} />{restoreConfirmation}</label>
      <label className="block font-semibold">Reason<textarea className="mt-2 block min-h-11 w-full rounded border border-ui-border bg-ui-surface p-2 text-ui-fg" value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "restore-error" : undefined} rows={4} /></label>
      {error && <p id="restore-error" role="alert" className="text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-3"><button type="button" className={button} onClick={close} disabled={pending}>Cancel</button><button type="button" className={button} disabled={pending || !checked || selected.activeExclusionId !== openedExclusionId || reason.trim().length < 10 || reason.trim().length > 500} onClick={async () => { setPending(true); setError(""); try { await restore({ ...args, studentId: selected.studentId as Id<"students">, exclusionId: openedExclusionId, reason: reason.trim(), confirmation: restoreConfirmation }); setDialog(null); setOpenedExclusionId(null); setChecked(false); setReason(""); setNotice("Exclusion undone. Review the updated roster."); } catch (e) { setError(e instanceof Error ? e.message : "Restoration failed."); } finally { setPending(false); } }}>{pending ? "Restoring student..." : "Confirm restoration"}</button></div></ReviewDialog>}
    {dialog === "release" && readiness && <ReviewDialog title="Release class results?" onClose={close}><p>{contextLabel}</p><p>{readiness.eligibleCount} eligible, {readiness.certifiedCount} certified, {readiness.excludedCount} excluded.</p><p>Families of the eligible students will be able to see their certified reports. Excluded students will not receive this release. The released roster is frozen. Later admissions or corrections need a separate reviewed process.</p>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="accent-ui-accent" checked={checked} onChange={e => setChecked(e.target.checked)} />{confirmation}</label>
      {staleReview && <p role="alert" className="text-status-error-fg">The roster changed. Close this window and review the updated list before releasing.</p>}
      {error && <p role="alert" className="text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={pending} onClick={close}>Cancel</button><button type="button" className={workspacePrimaryClass} disabled={!!context.releasesPaused || !context.canRelease || !checked || !current || !readiness.ready || !readiness.reviewKey || pending} onClick={async () => { if (!readiness.reviewKey) return; setPending(true); setError(""); try { const result = await release({ ...args, reviewedKey: readiness.reviewKey, confirmation }); setSavedRelease(result); setDialog(null); setNotice("Released to families. The original release details are shown above."); window.setTimeout(() => releasedHeading.current?.focus(), 0); } catch (e) { const message = e instanceof Error ? e.message : "Release failed."; if (/roster changed|not ready|different review/i.test(message)) { setStaleKey(readiness.reviewKey); setChecked(false); setNotice("Review the updated roster before releasing."); } else setError(message); } finally { setPending(false); } }}>{pending ? "Releasing results..." : "Release class results"}</button></div></ReviewDialog>}
  </section>;
}
