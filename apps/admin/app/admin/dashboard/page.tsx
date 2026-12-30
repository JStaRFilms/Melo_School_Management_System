"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "convex/react";
import { ArrowRight, CalendarDays, ChevronRight } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { listQueuePageRef } from "@school/convex/functions/admissions/refs";
import { MetricCard, StatusBadge, WorkspaceComparison, WorkspacePanel, WorkspacePriority, WorkspaceQueueRow, type MetricCardProps } from "@school/ui";
import { hasEffectiveCapability } from "@school/shared";
import { useAuth } from "@/AuthProvider";
import { getAdminHomeFocus, getAdminRoleLabel, useAdminSections } from "@/AdminWorkspaceFrame";

const academic = api.functions.academic.academicSetup;
const schoolTimeZone = "Africa/Lagos";
const date = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: schoolTimeZone });
const headerDate = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: schoolTimeZone });
const schoolHour = new Intl.DateTimeFormat("en-NG", { hour: "numeric", hourCycle: "h23", timeZone: schoolTimeZone });
const number = new Intl.NumberFormat("en-NG");
const changes = {
  session_dates_updated: "Session dates updated",
  term_dates_updated: "Term dates updated",
  term_activated: "Term activated",
  unused_timeline_deleted: "Unused dates removed",
  production_timeline_repair: "Academic dates corrected",
};

interface Decision {
  label: string;
  title: string;
  detail?: string;
  href: string;
  action: string;
  urgent?: boolean;
  metric?: { value: string; label: string };
}

const eyebrow = "font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase leading-tight tracking-[.13em] text-ui-fg-muted";
const quietLink = "inline-flex min-h-11 items-center gap-2 rounded-lg px-1.5 text-xs font-[750] text-ui-accent-fg hover:bg-ui-surface-subtle";
const panelText = "border-t border-ui-border px-[15px] py-3 text-xs font-semibold text-ui-fg-muted";
const homeLabels = {
  school: { queue: "Decisions to make", metrics: "School at a glance" },
  academics: { queue: "Needs your attention", metrics: "School day at a glance" },
  finance: { queue: "Collections to follow up", metrics: "Fees at a glance" },
  admissions: { queue: "Applicant follow-ups", metrics: "Admissions at a glance" },
};

export default function AdminDashboardPage() {
  const { session, workspaceAccess: access } = useAuth();
  const sections = useAdminSections();
  const canOpen = (href: string) => sections.some(section => section.href === href);
  const can = (capability: string) => hasEffectiveCapability(access, capability);
  const schoolId = access?.state === "ready" ? access.branch.schoolId as Id<"schools"> : undefined;
  const canViewClasses = Boolean(schoolId) && can("academic.classes.manage");
  const canViewTeachers = Boolean(schoolId) && can("staff.list.view");
  const canViewSubjects = Boolean(schoolId) && can("academic.subjects.manage");
  const canViewBilling = Boolean(schoolId) && canOpen("/billing") && can("finance.reports.view");
  const [now] = useState(() => Date.now());
  // Bucket upcoming-event queries to the minute so returning to Home hits the warm subscription cache.
  const eventsFromTimestamp = Math.floor(now / 60_000) * 60_000;
  const classes = useQuery(academic.listClasses, canViewClasses ? { schoolId } : "skip");
  const teachers = useQuery(academic.listTeachers, canViewTeachers ? { schoolId } : "skip");
  const subjects = useQuery(academic.listSubjects, canViewSubjects ? { schoolId } : "skip");
  const sessions = useQuery(academic.listSessions, canViewClasses ? { schoolId } : "skip");
  const activeSession = sessions?.find(item => item.isActive);
  const terms = useQuery(academic.listTermsBySession, activeSession ? { schoolId, sessionId: activeSession._id } : "skip");
  const activeTerm = terms?.find(item => item.isActive);
  const focus = getAdminHomeFocus(access);
  const canViewAcademicTimeline = canViewClasses && focus !== "finance";
  const updates = useQuery(academic.listAcademicTimelineAuditEvents, canViewAcademicTimeline ? { schoolId } : "skip");
  const events = useQuery(api.functions.academic.events.listEvents, canViewAcademicTimeline ? { schoolId, fromTimestamp: eventsFromTimestamp } : "skip");
  const billing = useQuery(api.functions.billing.getBillingDashboard,
    // Home never renders payment attempts or gateway events; their counts still arrive in the summary.
    canViewBilling ? { schoolId, omitDiagnosticRows: true } : "skip");
  const admissionsSchoolId = focus === "admissions" && access?.state === "ready" && access.membership && canOpen("/admin/admissions") && can("enrollment.applications.list")
    ? access.branch.schoolId as Id<"schools"> : undefined;
  const applications = useQuery(listQueuePageRef, admissionsSchoolId ? { schoolId: admissionsSchoolId, state: "submitted", paginationOpts: { cursor: null, numItems: 4 } } : "skip");
  const labels = homeLabels[focus];
  const money = new Intl.NumberFormat("en-NG", { style: "currency", currency: billing?.settings?.defaultCurrency ?? "NGN" });
  const metrics: MetricCardProps[] = [];
  const summary = billing?.summary;
  const addFinanceMetric = (label: string, value: string) => metrics.push({ label, value, hint: "All terms" });
  if (focus === "finance" && summary) {
    addFinanceMetric("Collected", money.format(summary.amountCollected));
    addFinanceMetric("Outstanding", money.format(summary.outstandingBalance));
    addFinanceMetric("Payments recorded", number.format(summary.paymentCount));
    addFinanceMetric("Overdue invoices", number.format(summary.overdueInvoices));
  } else if (focus === "admissions") {
    if (applications?.isDone) metrics.push({ label: "Submitted applications", value: number.format(applications.page.length), hint: "Awaiting first review" });
  } else {
    if (can("enrollment.intakes.manage") && classes && classes.every(item => item.studentCount !== undefined)) {
      metrics.push({ label: "Students in classes", value: number.format(classes.reduce((count, item) => count + (item.studentCount ?? 0), 0)), hint: "Across active classes" });
    }
    if (classes) metrics.push({ label: "Active classes", value: number.format(classes.length) });
    if (teachers) metrics.push({ label: "Teachers", value: number.format(teachers.length) });
    if (focus === "school" && summary) addFinanceMetric("Outstanding fees", money.format(summary.outstandingBalance));
    else if (subjects) metrics.push({ label: "Subjects", value: number.format(subjects.length) });
  }

  const decisions: Decision[] = [];
  const unassigned = classes?.filter(item => !item.formTeacherId) ?? [];
  if (sessions && !activeSession) decisions.push({ label: "Setup", title: "No active academic session", href: "/academic/sessions", action: "Set active session" });
  if (terms && !activeTerm) decisions.push({ label: "Setup", title: "No active term", href: "/academic/sessions", action: "Set active term" });
  if (classes?.length === 0) decisions.push({ label: "Setup", title: "No classes yet", href: "/academic/classes", action: "Add a class" });
  if (teachers?.length === 0) decisions.push({ label: "Setup", title: "No teachers yet", href: "/academic/teachers", action: "Open teachers" });
  if (subjects?.length === 0) decisions.push({ label: "Setup", title: "No subjects yet", href: "/academic/subjects", action: "Add a subject" });
  if (canViewTeachers && unassigned.length > 0) decisions.push({
    label: "To assign", title: `${unassigned.length} ${unassigned.length === 1 ? "class needs" : "classes need"} a form teacher`,
    detail: unassigned.slice(0, 3).map(item => item.name).join(", ") + (unassigned.length > 3 ? ` and ${unassigned.length - 3} more` : ""),
    href: "/academic/classes", action: "Review classes", metric: { value: number.format(unassigned.length), label: "classes to assign" },
  });
  const overdue = summary?.overdueInvoices ?? 0;
  if (overdue > 0) {
    const item = { label: "Overdue", title: `Review ${overdue} overdue ${overdue === 1 ? "invoice" : "invoices"}`, detail: "Invoices past their due date across all terms.", href: "/billing", action: "Review invoices", urgent: true, metric: { value: number.format(overdue), label: "overdue invoices" } };
    if (focus === "finance") decisions.unshift(item);
    else decisions.push(item);
  }
  if (applications?.page.length) decisions.unshift({
    label: "Submitted", title: "Review submitted applications", detail: "These applications are awaiting first review.",
    href: "/admin/admissions", action: "View applications",
    metric: applications.isDone ? { value: number.format(applications.page.length), label: "submitted applications" } : undefined,
  });
  const [first, ...queue] = decisions.filter(item => canOpen(item.href));
  const shortcuts = (focus === "finance"
    ? [{ href: "/billing/collections", label: "Collections" }, { href: "/billing", label: "Billing & invoices" }]
    : focus === "admissions" ? [{ href: "/admin/admissions", label: "Admissions" }]
    : [{ href: "/assessments/report-cards", label: "Report cards" }, { href: "/assessments/results/entry", label: "Score entry" }, { href: "/admin/admissions", label: "Admissions" }, { href: "/academic/events", label: "School calendar" }]
  ).filter(item => canOpen(item.href));
  const next = shortcuts[0];
  const billingLoading = canViewBilling && billing === undefined;
  const academicLoading = (canViewClasses && (!classes || !sessions || (canViewAcademicTimeline && (!updates || !events)) || Boolean(activeSession && !terms))) ||
    (canViewTeachers && !teachers) || (canViewSubjects && !subjects);
  const loading = access?.state !== "ready" || billingLoading || academicLoading || Boolean(admissionsSchoolId && !applications);
  const context = (focus === "finance" ? [] : events ?? []).slice(0, 3);
  const recentPayments = focus === "finance" ? billing?.payments
    .filter(({ payment }) => payment.status === "successful" || payment.status === "reconciled")
    .sort((a, b) => b.payment.receivedAt - a.payment.receivedAt)
    .slice(0, 3) : undefined;
  const visitKey = session?.user.id && access?.state === "ready" ? `melo:home-visit:${session.user.id}:${access.branch.schoolId}` : undefined;
  const [lastVisit, setLastVisit] = useState(0);
  const recordedVisit = useRef(false);
  useEffect(() => {
    if (loading || !visitKey || recordedVisit.current) return;
    recordedVisit.current = true;
    try {
      setLastVisit(Number(localStorage.getItem(visitKey)) || 0);
      localStorage.setItem(visitKey, String(now));
    } catch { /* Home still works when browser storage is disabled. */ }
  }, [loading, now, visitKey]);

  const latestPayment = recentPayments?.[0]?.payment;
  const academicChange = updates?.[0];
  const latest = focus === "finance"
    ? latestPayment && { text: "Payment received", at: latestPayment.receivedAt }
    : academicChange && { text: `${changes[academicChange.eventType]}: ${academicChange.entityName}`, at: academicChange.createdAt };
  const description = latest
    ? `${lastVisit > 0 && latest.at > lastVisit ? "Since your last visit: " : ""}${latest.text} · ${date.format(latest.at)}`
    : focus === "finance" && summary ? "See which fees have been paid and what’s still due."
    : focus === "admissions" && applications ? "See which applications are waiting for review." : undefined;
  const name = session?.user.name?.trim();
  const role = getAdminRoleLabel(access);
  const hour = Number(schoolHour.format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  // Lagos is UTC+1 year-round. Compare school calendar days, not elapsed hours.
  const schoolDay = (timestamp: number) => Math.floor((timestamp + 3_600_000) / 86_400_000);
  const week = activeTerm && schoolDay(now) >= schoolDay(activeTerm.startDate) && schoolDay(now) <= schoolDay(activeTerm.endDate)
    ? Math.floor((schoolDay(now) - schoolDay(activeTerm.startDate)) / 7) + 1 : undefined;
  const termLabel = activeTerm ? [activeTerm.name, week && `Week ${week}`].filter(Boolean).join(" · ") : undefined;

  const largestClasses = focus === "school" ? (classes ?? []).flatMap(item => item.studentCount === undefined ? [] : [{ label: item.name, value: item.studentCount }])
    .sort((a, b) => b.value - a.value).slice(0, 4) : [];
  const overdueByAge = focus === "finance" && overdue > 0 && billing?.invoices ? [
    { label: "0–7 days", value: 0 }, { label: "8–14 days", value: 0 }, { label: "15–30 days", value: 0 }, { label: "31+ days", value: 0 },
  ] : undefined;
  if (overdueByAge && billing) {
    for (const { invoice } of billing.invoices) {
      if (invoice.status !== "overdue") continue;
      const days = schoolDay(now) - schoolDay(invoice.dueDate);
      overdueByAge[days <= 7 ? 0 : days <= 14 ? 1 : days <= 30 ? 2 : 3].value++;
    }
  }
  const action = first ?? (next && { title: `Open ${next.label.toLowerCase()}`, href: next.href, action: next.label });

  return (
    <div className="flex flex-col gap-3.5 min-[721px]:gap-[18px]">
      <header className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className={eyebrow}>{headerDate.format(now)}{role && <> <span className="mx-1">/</span> {role}</>}</p>
          <h1 className="mb-1.5 mt-1.5 text-[27px] font-extrabold leading-[1.04] tracking-[-.05em] min-[721px]:mb-[7px] min-[721px]:text-[42px] min-[721px]:tracking-[-.061em]">{name ? `${greeting}, ${name}` : greeting}</h1>
          {!loading && description && <p className="text-xs font-[650] text-ui-fg-muted min-[721px]:text-sm">{description}</p>}
        </div>
        {termLabel && <p className="hidden min-h-[34px] shrink-0 items-center gap-[7px] rounded-lg border border-ui-border px-2.5 text-[11px] font-bold text-ui-fg-muted min-[721px]:flex">
          <CalendarDays aria-hidden="true" className="h-3.5 w-3.5" />{termLabel}
        </p>}
      </header>
      {loading ? <p role="status" className="rounded-[14px] border border-ui-border px-4 py-4 text-sm text-ui-fg-muted">Loading school overview…</p> : <>
        <WorkspacePriority title={action?.title ?? "Your school workspace"} description={first?.detail} metric={first?.metric} action={action && (
          <Link href={action.href} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[color:var(--melo-lime)] px-3.5 text-[13px] font-[750] text-[color:var(--melo-hero)] hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--melo-lime)]">
            {action.action}<ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        )} />
        <div className="contents min-[721px]:order-2 min-[721px]:grid min-[721px]:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)] min-[721px]:items-start min-[721px]:gap-[15px]">
          <div className="order-1 min-w-0">
            <WorkspacePanel compact title={labels.queue} action={next && <Link href={next.href} className={quietLink}>Open {next.label.toLowerCase()} <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}>
              {queue.length > 0 ? <ul>{queue.map(item => <WorkspaceQueueRow key={item.title} title={item.title} detail={item.detail}
                status={<StatusBadge label={item.label} tone={item.urgent ? "error" : "warning"} borderStyle={item.urgent ? "dotted" : "dashed"} />}
                action={<Link href={item.href} aria-label={item.action} className="grid h-11 w-11 place-items-center rounded-lg text-ui-accent-fg hover:bg-ui-surface-subtle"><ChevronRight aria-hidden="true" className="h-4 w-4" /></Link>}
              />)}</ul> : <p className={panelText}>{first ? "No other items to review here." : "No items to review here."}</p>}
            </WorkspacePanel>
          </div>
          <div className="order-3 min-w-0 space-y-3.5 empty:hidden">
            {largestClasses.length > 0 && <WorkspacePanel compact title="Largest classes" description="Students enrolled by class">
              <WorkspaceComparison rows={largestClasses} />
            </WorkspacePanel>}
            {overdueByAge && <WorkspacePanel compact title="Overdue invoices by age" description="Days past due · All terms">
              <WorkspaceComparison rows={overdueByAge} />
            </WorkspacePanel>}
            {recentPayments && <WorkspacePanel compact title="Recent payments">
              {recentPayments.length ? <ul>{recentPayments.map(({ payment, invoiceNumber }) =>
                <li key={payment._id} className={`${panelText} flex items-center justify-between gap-2`}><div><p className="font-extrabold text-ui-fg">{invoiceNumber}</p><p className="text-[11px]">{date.format(payment.receivedAt)}</p></div><span className="shrink-0 font-bold tabular-nums text-ui-fg">{money.format(payment.amountReceived)}</span></li>
              )}</ul> : <p className={panelText}>No payments to show.</p>}
            </WorkspacePanel>}
            {focus !== "finance" && canOpen("/academic/events") && events && (!largestClasses.length || context.length > 0) && <WorkspacePanel compact title="School calendar" action={<Link href="/academic/events" className={quietLink}>Open calendar <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}>
              {context.length ? <ul>{context.map(event => <li key={event._id} className={panelText}><p className="font-extrabold text-ui-fg">{event.title}</p><p className="text-[11px]">{date.format(event.startDate)}</p></li>)}</ul> : <p className={panelText}>No upcoming events.</p>}
            </WorkspacePanel>}
            {shortcuts.length > 1 && <WorkspacePanel compact title="Quick links"><div className="flex flex-wrap gap-x-2 border-t border-ui-border px-2.5">{shortcuts.slice(1).map(item => <Link key={item.href} href={item.href} className={quietLink}>{item.label}</Link>)}</div></WorkspacePanel>}
          </div>
        </div>
        {metrics.length > 0 && <section aria-label={labels.metrics} className="order-2 min-[721px]:order-1">
          <div className="mb-[7px] flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-extrabold leading-tight tracking-[-.027em] min-[721px]:text-[17px]">{labels.metrics}</h2>
            {focus === "finance" && <p className={eyebrow}>All terms</p>}
          </div>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-ui-border bg-ui-border min-[721px]:grid-cols-[repeat(var(--metric-count),minmax(0,1fr))]" style={{ "--metric-count": metrics.length } as CSSProperties}>
            {metrics.map((metric, i) => <MetricCard key={metric.label} compact grouped {...metric} className={metrics.length % 2 !== 0 && i === metrics.length - 1 ? "col-span-2 min-[721px]:col-span-1" : undefined} />)}
          </div>
        </section>}
        {activeTerm && activeSession && <footer className="order-4 text-[11px] font-semibold text-ui-fg-muted">{activeTerm.name} · {activeSession.name}</footer>}
      </>}
    </div>
  );
}
