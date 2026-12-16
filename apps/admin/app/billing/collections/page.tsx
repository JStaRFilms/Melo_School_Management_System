"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, ChevronDown, ChevronRight, CircleAlert, FileText, LoaderCircle, TrendingUp } from "lucide-react";
import { useQueries, useQuery, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatBillingMinor } from "../utils";
import { MetricCard, PageHeader, PAYMENT_STATUS_META, StudentStatusGrid, WorkspacePanel, WorkspaceProgressTrack, workspaceContentClass, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useAdminSections } from "@/AdminWorkspaceFrame";
import { StudentQuickDrawer } from "../../admin/records/StudentQuickDrawer";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { zeroBalanceLabel } from "./StudentBalance";
import { CollectionsReadBoundary, useCollectionsSummary, type CollectionsScope, type CollectionsSummary, type CollectionStudent } from "./collections-data";

const reports = api.functions.billingCollections;
type Periods = FunctionReturnType<typeof reports.listCollectionTerms>;
type Term = Periods["terms"][number];
const termText = (term: Term) => `${term.termName} · ${term.sessionName}`;
const chip = "inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-ui-border px-2 text-[11px] font-bold text-ui-fg-muted";
const mono = "font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em]";
const classColumns = "grid grid-cols-[minmax(0,1.06fr)_minmax(0,1fr)_minmax(0,1fr)_14px] items-center gap-1.5 px-2.5 min-[721px]:grid-cols-[minmax(0,1.04fr)_minmax(0,1.35fr)_minmax(0,.82fr)_16px] min-[721px]:gap-[13px] min-[721px]:px-4";

function percentCollected({ expectedMinor, collectedMinor }: { expectedMinor: number; collectedMinor: number }) {
  return expectedMinor > 0 ? Math.max(0, Math.min(100, Math.round(collectedMinor / expectedMinor * 100))) : null;
}

export default function CollectionsPage() {
  return <Suspense fallback={<div className={workspaceContentClass}><CollectionsHeading /><CollectionsState kind="loading" title="Loading terms" /></div>}>
    <CollectionsPageContent />
  </Suspense>;
}

function CollectionsPageContent() {
  const { workspaceAccess } = useAuth();
  const billing = useAdminSections().find(section => section.href === "/billing");
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  // Convex's useQueries uses the request object identity to track the subscription.
  const periodQueries = useMemo((): RequestForQueries => {
    if (!schoolId) return {};
    return { periods: { query: reports.listCollectionTerms, args: { schoolId } } };
  }, [schoolId]);
  const { periods }: { periods?: Periods | Error } = useQueries(periodQueries);
  return (
    <div className={workspaceContentClass}>
      {schoolId && periods && !(periods instanceof Error) ? <CollectionsWorkspace key={schoolId} schoolId={schoolId} periods={periods} /> : <>
        <CollectionsHeading />
        {!schoolId ? <CollectionsState kind="error" title="No school available" />
          : periods instanceof Error ? <CollectionsState kind="error" title="Terms unavailable">{billing && "Open Billing & Invoices to check individual invoices."}</CollectionsState>
          : !periods ? <CollectionsState kind="loading" title="Loading terms" />
          : <CollectionsState kind="empty" title="No academic terms are available" />}
      </>}
    </div>
  );
}

function CollectionsWorkspace({ schoolId, periods }: { schoolId: Id<"schools">; periods: Periods }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const requestedTerm = params.get("termId");
  const requestedSession = params.get("sessionId");
  const requestedClass = params.get("classId");
  const wrongBranch = isDifferentClassBranch(params, schoolId);
  const [previousClass, setPreviousClass] = useState<Id<"classes">>();
  const term = requestedTerm !== null || requestedSession !== null
    ? periods.terms.find(item => (requestedTerm === null || item.termId === requestedTerm) && (requestedSession === null || item.sessionId === requestedSession))
    : periods.terms.find(item => item.active) ?? periods.terms[0];
  const klass = useQuery(reports.getCollectionClass, !wrongBranch && term && requestedClass
    ? { schoolId, classId: requestedClass } : "skip");
  const setSelection = (nextTerm: Term, classId?: Id<"classes">) => {
    const next = new URLSearchParams({ schoolId, sessionId: nextTerm.sessionId, termId: nextTerm.termId });
    if (classId) next.set("classId", classId);
    window.history.replaceState(null, "", `${pathname}?${next}`);
  };
  if (wrongBranch || (!term && (requestedTerm !== null || requestedSession !== null || requestedClass !== null)) ||
    requestedClass === "" || klass === null) return <><CollectionsHeading /><UnavailableClassSelection href={pathname} /></>;
  if (!term) return <><CollectionsHeading /><CollectionsState kind="empty" title="No academic terms are available" /></>;
  if (requestedClass && !klass) return <><CollectionsHeading /><CollectionsState kind="loading" title="Checking class selection" /></>;
  return <TermCollections schoolId={schoolId} term={term} periods={periods} klass={klass ?? undefined} previousClass={previousClass}
    returningFromBilling={params.get("focus") === "oneOffBill"}
    onTermChange={id => {
      const next = periods.terms.find(item => item.termId === id);
      if (next) { setPreviousClass(undefined); setSelection(next); }
    }} onOpenClass={id => { setPreviousClass(id); setSelection(term, id); }} onCloseClass={() => {
      setPreviousClass(klass?.id);
      setSelection(term);
    }} />;
}

function CollectionsHeading() {
  const billing = useAdminSections().find(section => section.href === "/billing");
  return <PageHeader tone="first-bell" className="sm:!items-end" eyebrow={<>Finance <ChevronRight aria-hidden="true" className="size-3" /> Collections</>}
    title="Collections" description="See what was billed, paid and still due."
    actions={billing && <Link href={billing.href} className={`${workspaceControlClass} text-ui-accent-fg`}>
      {billing.label} <ArrowRight aria-hidden="true" className="size-3.5" />
    </Link>} />;
}

function TermCollections({ schoolId, term, periods, klass, previousClass, returningFromBilling, onTermChange, onOpenClass, onCloseClass }: {
  schoolId: Id<"schools">; term: Term; periods: Periods; klass?: { id: Id<"classes">; name: string };
  previousClass?: Id<"classes">; returningFromBilling: boolean;
  onTermChange: (id: string) => void; onOpenClass: (id: Id<"classes">) => void; onCloseClass: () => void;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  const oneOffLink = useRef<HTMLAnchorElement>(null);
  const termPicker = useRef<HTMLSelectElement>(null);
  const lastClassButton = useRef<HTMLButtonElement>(null);
  const { currency } = periods;
  const { workspaceAccess } = useAuth();
  const billing = useAdminSections().find(section => section.href === "/billing");
  const canOpenBilling = Boolean(billing);
  const canHandOffBill = billing && currency === "NGN" && workspaceAccess?.state === "ready" &&
    workspaceAccess.effectiveCapabilities.includes("finance.invoices.issue");
  const scope = { schoolId, sessionId: term.sessionId, termId: term.termId, currency };
  const scopeKey = `${term.sessionId}:${term.termId}:${currency}`;
  const money = (minor: number) => formatBillingMinor(minor, currency);
  const openClassId = klass?.id;
  useEffect(() => {
    if (openClassId) ((returningFromBilling && oneOffLink.current) || backButton.current)?.focus();
  }, [openClassId, returningFromBilling]);
  return <>
    {klass ? <ClassWorkspaceContext selection={{ schoolId, sessionId: term.sessionId, termId: term.termId, classId: klass.id }}
      className={klass.name} sessionName={term.sessionName} termName={term.termName} eyebrow="Finance / Collections"
      actions={<button ref={backButton} type="button" className={workspaceControlClass} onClick={onCloseClass}>
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />All classes
      </button>} /> : <CollectionsHeading />}
    <div className="flex flex-wrap items-center gap-1.5 min-[721px]:gap-2">
      {!klass && <label className="relative inline-flex min-w-0 max-w-full items-center">
        <CalendarDays aria-hidden="true" className="pointer-events-none absolute left-2.5 size-3.5 text-ui-accent-fg" />
        <select ref={termPicker} aria-label="Term" value={term.termId} onChange={event => onTermChange(event.target.value)} className={`${workspaceControlClass} min-w-0 max-w-full appearance-none pl-8 pr-8 text-ui-fg`}>
          {periods.terms.map(item => <option key={item.termId} value={item.termId}>{termText(item)}</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 size-3.5 text-ui-accent-fg" />
      </label>}
      <span className={`${chip} shrink-0`}>{currency}</span>
    </div>
    {klass && canHandOffBill && <section aria-label="One-off bills" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-border bg-ui-surface p-3">
      <p className="text-xs text-ui-fg-muted">Open Billing &amp; Invoices for {klass.name} to create a bill.</p>
      <Link ref={oneOffLink} className={workspacePrimaryClass} href={`${billing.href}?${new URLSearchParams({ schoolId,
        classId: klass.id, sessionId: term.sessionId, termId: term.termId, from: "collections", oneOff: "1" })}`}>
        Create one-off bill in Billing <ArrowRight aria-hidden="true" className="size-3.5" />
      </Link>
    </section>}
    {!klass && <CollectionsReadBoundary key={scopeKey} fallback={retry => <CollectionsState kind="error" title="Totals unavailable for this term" onRetry={retry}>{canOpenBilling && "You can also check individual invoices in Billing & Invoices."}</CollectionsState>}>
      <TermResults scope={scope} money={money} previousClass={previousClass} lastClassButton={lastClassButton} termPicker={termPicker}
        onSelect={({ classId }) => onOpenClass(classId)} />
    </CollectionsReadBoundary>}
    {klass && <CollectionsReadBoundary key={`${scopeKey}:${klass.id}`}
      fallback={retry => <CollectionsState kind="error" title="Student balances unavailable" onRetry={retry} />}>
      <ClassResults scope={scope} classId={klass.id} className={klass.name} money={money} />
    </CollectionsReadBoundary>}
  </>;
}

function TermResults({ scope, money, previousClass, lastClassButton, termPicker, onSelect }: {
  scope: CollectionsScope; money: (minor: number) => string; previousClass?: Id<"classes">;
  lastClassButton: RefObject<HTMLButtonElement>; termPicker: RefObject<HTMLSelectElement>; onSelect: (item: CollectionsSummary["classes"][number]) => void;
}) {
  const overview = useCollectionsSummary(scope);
  const restoredFocus = useRef(false);
  useEffect(() => {
    if (!previousClass || !overview || restoredFocus.current) return;
    restoredFocus.current = true;
    (lastClassButton.current ?? termPicker.current)?.focus();
  }, [overview, previousClass, lastClassButton, termPicker]);
  if (!overview) return <CollectionsState kind="loading" title="Loading collections">Getting the issued invoices for this term.</CollectionsState>;
  if (!overview.classes.length) return <CollectionsState kind="empty" title="No invoices issued for this term">Choose another term. Draft and cancelled invoices don’t appear here.</CollectionsState>;
  return <>
    <CollectionTotals totals={overview.totals} money={money} />
    <div className="grid items-start gap-3.5 min-[721px]:grid-cols-[minmax(0,2.52fr)_minmax(170px,1fr)]">
      <ClassProgress classes={overview.classes} previousClass={previousClass} lastClassButton={lastClassButton} money={money} onSelect={onSelect} />
      <TermProgress totals={overview.totals} money={money} />
    </div>
  </>;
}

function ClassResults({ scope, classId, className, money }: {
  scope: CollectionsScope; classId: Id<"classes">; className: string; money: (minor: number) => string;
}) {
  const [studentId, setStudentId] = useState<Id<"students">>();
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const roster = useCollectionsSummary(scope, classId);
  useEffect(() => {
    if (!studentId && returnFocus.current) {
      returnFocus.current.focus();
      returnFocus.current = null;
    }
  }, [studentId]);
  if (!roster) return <CollectionsState kind="loading" title="Loading student balances" />;
  return <>
    <CollectionTotals totals={roster.totals} className={className} owing={roster.students.filter(item => item.unpaidMinor > 0).length} money={money} />
    <ClassStudents students={roster.students} studentId={studentId} onSelect={(id, trigger) => {
      returnFocus.current = trigger;
      setStudentId(id as Id<"students">);
    }} money={money} />
    {studentId && <StudentQuickDrawer context="collections" contextClassName={className} schoolId={scope.schoolId} studentId={studentId}
      initialPeriod={{ classId, sessionId: scope.sessionId, termId: scope.termId }} onClose={() => setStudentId(undefined)} />}
  </>;
}

function CollectionTotals({ totals, className, owing, money }: { totals: CollectionsSummary["totals"]; className?: string; owing?: number; money: (minor: number) => string }) {
  const percent = percentCollected(totals);
  const hint = className && owing !== undefined ? `${owing} ${owing === 1 ? "student still owes" : "students still owe"} fees`
    : percent !== null ? `${percent}% of net billed collected` : undefined;
  return <section aria-label={className ? `${className} totals` : "Term totals"} className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-ui-border bg-ui-border min-[721px]:min-h-[99px] min-[721px]:grid-cols-3">
    <MetricCard compact grouped label="Net billed" value={money(totals.expectedMinor)} hint="After discounts and waivers" />
    <MetricCard compact grouped label="Collected" value={money(totals.collectedMinor)} hint={className && percent !== null ? `${percent}% of net billed` : "Applied to invoices · not settlements"} />
    <div className="col-span-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 bg-[color:var(--melo-hero)] px-3 py-2.5 text-[color:var(--melo-hero-fg)] min-[721px]:col-span-1 min-[721px]:grid-cols-1 min-[721px]:content-center min-[721px]:gap-1 min-[721px]:px-[15px]">
      <p className="text-xs font-[750] text-[color:var(--melo-hero-muted)]">Outstanding</p>
      <p className="row-span-2 text-[23px] font-extrabold leading-tight tracking-[-.042em] tabular-nums min-[721px]:row-span-1 min-[721px]:text-[27px]">{money(totals.unpaidMinor)}</p>
      {hint && <p className="text-[11px] text-[color:var(--melo-hero-muted)]">{hint}</p>}
    </div>
  </section>;
}

function ClassProgress({ classes, previousClass, lastClassButton, money, onSelect }: {
  classes: CollectionsSummary["classes"]; previousClass?: string; lastClassButton: RefObject<HTMLButtonElement>; money: (minor: number) => string;
  onSelect: (item: CollectionsSummary["classes"][number]) => void;
}) {
  const sorted = [...classes].sort((a, b) => b.unpaidMinor - a.unpaidMinor || (a.className ?? "").localeCompare(b.className ?? "", undefined, { numeric: true }));
  return <WorkspacePanel compact title="Collections by class" description={`${classes.length} ${classes.length === 1 ? "class" : "classes"} with issued invoices`} action={<span className={`${mono} text-right text-ui-fg-muted`}>Highest due first</span>}>
    <div aria-hidden="true" className={`${classColumns} min-h-[31px] border-y border-ui-border bg-ui-surface-subtle text-[10px] font-extrabold text-ui-fg-muted`}><span>Class</span><span>Collected</span><span className="text-right">Still due</span></div>
    <ul className="divide-y divide-ui-border">
      {sorted.map(item => {
        const name = item.className ?? "Unnamed class";
        const percent = percentCollected(item);
        const billed = `${item.studentCount} ${item.studentCount === 1 ? "student" : "students"} billed`;
        return <li key={item.classId}>
          <button type="button" ref={previousClass === item.classId ? lastClassButton : undefined} onClick={() => onSelect(item)}
            aria-label={`${name}, ${billed}, ${percent === null ? "nothing billed" : `${percent}% collected`}, ${money(item.unpaidMinor)} due`}
            className={`${classColumns} min-h-[61px] w-full py-1.5 text-left text-xs leading-tight hover:bg-[color:var(--melo-nav-selected)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg min-[721px]:min-h-[58px] min-[721px]:text-[13px]`}>
            <span className="[overflow-wrap:anywhere]"><strong className="font-extrabold">{name}</strong>
              <small className="mt-0.5 block text-[10px] font-semibold text-ui-fg-muted min-[721px]:text-[11px]">{billed}</small>
            </span>
            {percent === null ? <span className="text-[10px] text-ui-fg-muted">Nothing billed</span> : <span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 min-[721px]:gap-2">
              <WorkspaceProgressTrack label={`${name} fees collected`} percent={percent} /><span className={`${mono} text-right tracking-normal text-ui-fg-muted`}>{percent}%</span>
            </span>}
            <strong className="text-right font-extrabold tabular-nums [overflow-wrap:anywhere]">{money(item.unpaidMinor)}</strong>
            <ChevronRight aria-hidden="true" className="size-3.5 text-ui-accent-fg" />
          </button>
        </li>;
      })}
    </ul>
  </WorkspacePanel>;
}

function TermProgress({ totals, money }: { totals: CollectionsSummary["totals"]; money: (minor: number) => string }) {
  const percent = percentCollected(totals);
  return <aside aria-label="Term progress" className="hidden rounded-[14px] border border-ui-border bg-ui-surface min-[721px]:block">
    <div className="grid gap-3.5 px-4 pb-3.5 pt-4">
      <h2 className={`${mono} flex items-center gap-1.5 text-ui-accent-fg`}><TrendingUp aria-hidden="true" className="size-3.5" /> Term progress</h2>
      {percent === null ? <p className="text-xs text-ui-fg-muted">Nothing billed after reductions.</p> : <>
        <div><p className="text-4xl font-extrabold leading-none tracking-[-.06em]">{percent}%</p><p className="mt-1 text-[11px] text-ui-fg-muted">of net billed collected</p></div>
        <div className="grid gap-2"><WorkspaceProgressTrack label="Term fees collected" percent={percent} /><div className="flex justify-between gap-2 text-[11px] tabular-nums text-ui-fg-muted"><span>{money(0)}</span><span>{money(totals.expectedMinor)}</span></div></div>
      </>}
    </div>
    <p className="border-t border-ui-border px-[15px] py-3 text-xs leading-normal text-ui-fg-muted">Collected totals reflect payments applied to invoices, not bank settlements.</p>
  </aside>;
}

function ClassStudents({ students, studentId, onSelect, money }: { students: CollectionStudent[]; studentId?: string; onSelect: (id: string, trigger: HTMLButtonElement) => void; money: (minor: number) => string }) {
  const counts = new Map<string, number>([["Paid", 0], ["Part-paid", 0], ["Unpaid", 0], ["Fully reduced", 0], ["No balance", 0]]);
  const tiles = [...students].sort((a, b) => (a.displayName ?? "").localeCompare(b.displayName ?? "")).map(item => {
    const status = item.status === "waived" ? "neutral" as const : item.status;
    const label = item.status === "waived" ? zeroBalanceLabel(item) ?? "No balance" : PAYMENT_STATUS_META[item.status].label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { id: item.studentId, name: item.displayName ?? "Unnamed student", photoUrl: item.photoUrl, status, statusLabel: status === "neutral" ? label : undefined, detail: `${money(item.unpaidMinor)} due` };
  });
  const breakdown = [...counts].filter(([, count]) => count > 0).map(([label, count]) => `${count} ${label.toLowerCase()}`).join(", ");
  return <section aria-label="Students with issued invoices" className="space-y-2">
    <div><h2 className="text-[17px] font-extrabold tracking-[-.027em] min-[721px]:text-[19px]">Students billed</h2>
      <p className="text-[11px] text-ui-fg-muted min-[721px]:text-xs">{students.length} {students.length === 1 ? "student" : "students"}{breakdown && ` · ${breakdown}`}</p></div>
    {tiles.length ? <StudentStatusGrid students={tiles} selectedId={studentId} onSelect={onSelect} /> : <p className="text-xs text-ui-fg-muted">No students with issued invoices for this class.</p>}
    {!!counts.get("Fully reduced") && <p className="text-[11px] text-ui-fg-muted">Fully reduced means discounts or waivers covered the full bill. No payment was applied.</p>}
  </section>;
}

function CollectionsState({ kind, title, children, onRetry }: { kind: "loading" | "empty" | "error"; title: string; children?: ReactNode; onRetry?: () => void }) {
  const Icon = kind === "loading" ? LoaderCircle : kind === "empty" ? FileText : CircleAlert;
  return <section role={kind === "error" ? "alert" : "status"} className="flex items-start gap-3 rounded-[14px] border border-ui-border bg-ui-surface p-4 min-[721px]:p-5">
    <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-ui-border bg-ui-surface-subtle text-ui-accent-fg"><Icon aria-hidden="true" className={`size-[18px] ${kind === "loading" ? "motion-safe:animate-spin" : ""}`} /></span>
    <div>
      <h2 className="text-base font-extrabold min-[721px]:text-[17px]">{title}</h2>
      {children && <p className="mt-1 text-xs text-ui-fg-muted">{children}</p>}
      {onRetry && <button type="button" className={`${workspaceControlClass} mt-2`} onClick={onRetry}>Retry</button>}
    </div>
  </section>;
}
