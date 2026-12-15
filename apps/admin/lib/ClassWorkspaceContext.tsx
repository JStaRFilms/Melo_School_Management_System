"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { hasAdminRouteCapability } from "@school/shared";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { useDirtyForm, type DirtyFormRegistration } from "@school/shared/drafts";
import { ContextBar, PageHeader, workspaceControlClass } from "@school/ui";
import { useAdminNavigation } from "./AdminWorkspaceFrame";

export type ClassSelection = { schoolId: string; classId: string; sessionId: string; termId: string };

export type ClassContextDetails = {
  selection: ClassSelection;
  className: string;
  termName: string;
  sessionName: string;
};

export function ClassWorkspaceContext({ selection, className, termName, sessionName, roster = false, actions, dirtyForm, releaseKind, tabsOnly = false, eyebrow }: ClassContextDetails & {
  roster?: boolean;
  actions?: ReactNode;
  dirtyForm?: DirtyFormRegistration;
  releaseKind?: ReportReleaseKind;
  tabsOnly?: boolean;
  eyebrow?: ReactNode;
}) {
  const { pathname: path, sections, access: workspaceAccess } = useAdminNavigation();
  if (workspaceAccess?.state !== "ready" || workspaceAccess.branch.schoolId !== selection.schoolId) return null;

  const query = new URLSearchParams(selection).toString();
  const tabs = sections.filter(section => section.classContext && hasAdminRouteCapability(section.href, workspaceAccess))
    .sort((a, b) => (a.classContext ?? 0) - (b.classContext ?? 0))
    .map(section => ({ id: section.href, label: section.label, active: section.href === path,
      href: `${section.href}?${query}${section.href === "/assessments/report-cards" && releaseKind ? `&releaseKind=${releaseKind}` : ""}`,
    }));
  const period = `${workspaceAccess.branch.name} · ${termName} · ${sessionName}`;
  return <>{dirtyForm && <ClassDepartureGuard form={dirtyForm} />}<div className="rc-no-print grid min-w-0 gap-3 min-[721px]:gap-3.5">
    {eyebrow && <PageHeader tone="first-bell" className="sm:!items-end" eyebrow={eyebrow} title={className} description={period} actions={actions} />}
    <ContextBar scopeLabel="Class context" tabsOnly={tabsOnly || Boolean(eyebrow)} actions={actions} selector={<div className="min-w-0">
    <strong className="block break-words text-base font-extrabold text-ui-fg">{className}</strong>
    <p className="break-words text-xs font-semibold text-ui-fg-muted">{period}</p>
    {roster && <p className="text-xs text-ui-fg-muted">The student roster covers the full session.</p>}
  </div>} tabs={tabs} renderLink={({ active, href, label }, className) => active
    ? <span className={className} aria-current="page">{label}</span>
    : href ? <Link className={className} href={href}>{label}</Link> : null} />
    {eyebrow && roster && <p className="text-xs text-ui-fg-muted">The student roster covers the full session.</p>}
  </div></>;
}

function ClassDepartureGuard({ form }: { form: DirtyFormRegistration }) {
  // The workspace intercepts links before Next Link's navigation handler runs.
  useDirtyForm(form);
  return null;
}

export function UnavailableClassSelection(props: { href: string } | { onChoose: () => void }) {
  return <div role="status" className="space-y-2 rounded-xl border border-ui-border bg-ui-surface p-4 text-sm">
    <p className="font-bold text-ui-fg">This class or term isn’t available in your branch.</p>
    {"onChoose" in props ? <button type="button" className={workspaceControlClass} onClick={props.onChoose}>Choose a new selection</button>
      : <Link href={props.href} className={workspaceControlClass}>Choose a new selection</Link>}
  </div>;
}

export function isDifferentClassBranch(params: { get: (name: string) => string | null }, schoolId: string | undefined) {
  const branch = params.get("schoolId");
  return branch !== null && branch !== schoolId;
}
