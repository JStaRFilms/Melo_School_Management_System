"use client";

import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";

import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { ChevronLeft, School, Search } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import { PageHeader, StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { formatBranchName } from "@school/shared";
import { isConvexConfigured } from "@/convex-runtime";
import { RecentSchoolBalances, SplitRoutingAndReceivables, type CommercialSchool } from "./SplitRoutingAndReceivables";
import { CommercialRecords } from "./CommercialRecords";
import { RevenueOverview } from "./RevenueOverview";
import { UsageWorkspace } from "./UsageWorkspace";
import { SettlementSync } from "./SettlementSync";

const sections = {
  balances: { title: "School balances", description: "See what a school owes Melo and what has been credited." },
  records: { title: "Prices, contracts & invoices", description: "Review published prices and the agreements and invoices on record for a school." },
  usage: { title: "Usage & limits", description: "See Melo's recorded provider costs and the school's usage allowances." },
  settlements: { title: "Settlements", description: "Review and update a school's clearing records from Paystack." },
} as const;
type Section = keyof typeof sections;

export default function CommercialPage() {
  const auth = useAuth();
  if (!isConvexConfigured()) return <p role="alert">Commercial records are unavailable. The app is not connected.</p>;
  if (auth.isLoading) return <p role="status">Checking Platform access…</p>;
  if (!auth.isPlatformAdmin) return <p role="alert">An active Platform administrator account is required.</p>;
  return <Workbench />;
}

function Workbench() {
  const [section, setSection] = useState<Section>("balances");
  const [school, setSchool] = useState<CommercialSchool>();
  const [chooser, setChooser] = useState(false);
  const selectedSchoolHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (school) selectedSchoolHeading.current?.focus();
  }, [school]);
  const schools = usePaginatedQuery(api.functions.academic.groups.listLinkableSchools, {}, { initialNumItems: 25 });
  const context = useQuery(api.functions.academic.splitBilling.getSchoolReceivablesStatement, school && section !== "balances" ? { schoolId: school.schoolId } : "skip");
  const directorySchool = school && schools.results.find(row => row.schoolId === school.schoolId);
  const currentSchool = directorySchool ?? school;

  function selectSchool(row: CommercialSchool) {
    setSchool({ ...row });
    setChooser(false);
  }

  return <div className="mx-auto grid min-w-0 max-w-[1180px] gap-4 max-sm:[&_input:not([type=checkbox])]:text-base max-sm:[&_select]:text-base max-sm:[&_textarea]:text-base">
    <PageHeader tone="first-bell" eyebrow="Platform / Commercial" title={section === "balances" && !school ? "Commercial" : sections[section].title}
      description={section === "balances" && !school ? "School balances, contract invoices and usage limits." : sections[section].description} />
    {currentSchool && <section aria-label="Selected school" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-xs font-bold text-ui-fg-muted">Selected school</p>
        <h2 ref={selectedSchoolHeading} tabIndex={-1} className="scroll-mt-20 font-extrabold"><PlatformRedactable id={`${currentSchool.schoolId}:commercial-selection`} kind="name" value={directorySchool ? formatBranchName(directorySchool, schools.results) : currentSchool.name} /></h2>
        {section !== "balances" && (context ? <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ui-fg-muted">
          <span>{context.period.periodLabel} · NGN</span>
          <StatusBadge label={context.activeMode === "live" ? "Live" : "Test"} tone={context.activeMode === "live" ? "info" : "neutral"} borderStyle={context.activeMode === "test" ? "dashed" : "solid"} />
        </div> : <p role="status" className="text-xs text-ui-fg-muted">Loading the payment period…</p>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setChooser(true)}>Change school</button>
        <button type="button" className={workspaceControlClass} onClick={() => { setSchool(undefined); setSection("balances"); }}><ChevronLeft className="size-4" aria-hidden="true" /> Recent schools</button>
      </div>
    </section>}
    <div role="group" aria-label="Commercial sections" className="flex flex-wrap gap-1.5">
      {(Object.keys(sections) as Section[]).map(id => <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)} className={section === id ? workspacePrimaryClass : workspaceControlClass}>{sections[id].title}</button>)}
    </div>
    {!currentSchool && <div><button type="button" aria-haspopup="dialog" className={workspacePrimaryClass} onClick={() => setChooser(true)}><Search className="size-4" aria-hidden="true" /> Choose school</button></div>}
    {section === "balances" && (currentSchool ? <SplitRoutingAndReceivables key={currentSchool.schoolId} school={currentSchool} /> : <><RevenueOverview /><RecentSchoolBalances onSelectSchool={selectSchool} /></>)}
    {section === "records" && <CommercialRecords key={currentSchool?.schoolId ?? "catalog"} school={currentSchool} />}
    {section === "usage" && (currentSchool ? <UsageWorkspace key={currentSchool.schoolId} schoolId={currentSchool.schoolId} /> : <p className="text-sm text-ui-fg-muted">Choose a school to see its cost records and allowances.</p>)}
    {section === "settlements" && (currentSchool ? <SettlementSync key={currentSchool.schoolId} schoolId={currentSchool.schoolId} /> : <p className="text-sm text-ui-fg-muted">Choose a school to check its settlements.</p>)}
    {chooser && <SchoolChooser schools={schools} onSelect={selectSchool} onClose={() => setChooser(false)} />}
  </div>;
}

function SchoolChooser({ schools, onSelect, onClose }: {
  schools: ReturnType<typeof usePaginatedQuery<typeof api.functions.academic.groups.listLinkableSchools>>;
  onSelect: (school: CommercialSchool) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const matches = schools.results.filter(row => row.name.toLowerCase().includes(term) || row.slug.toLowerCase().includes(term) || row.branchLabel?.toLowerCase().includes(term));
  return <WorkspaceDialog title="Choose a school" onClose={onClose} placement="right">
    <PlatformPrivateFields label="school search"><label className="grid gap-1 text-sm font-bold">Search schools<input type="search" className={workspaceInputClass} value={search} onChange={event => setSearch(event.target.value)} /></label></PlatformPrivateFields>
    <p className="my-2 text-sm text-ui-fg-muted">{schools.status === "Exhausted" ? "Search by school name, branch label or slug." : "Search the schools loaded so far. Load more to check the rest."}</p>
    {schools.status === "LoadingFirstPage" ? <p role="status">Loading schools…</p> : matches.length === 0 ? <p role="status">No matching schools in the loaded list.</p> : <ul className="divide-y divide-ui-border border-y border-ui-border">
      {matches.map(row => <li key={row.schoolId} className="relative flex min-h-11 items-center gap-2 px-2 py-2 hover:bg-ui-surface-subtle">
        <School className="size-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]"><strong id={`choose-${row.schoolId}`} className="relative z-10"><PlatformRedactable id={`${row.schoolId}:commercial-chooser`} kind="name" value={formatBranchName(row)} /></strong><span className="block text-xs text-ui-fg-muted"><span className="relative z-10"><PlatformRedactable id={`${row.schoolId}:commercial-chooser-slug`} kind="name" value={row.slug} /></span></span></span>
        {row.status !== "active" && <StatusBadge label={row.status === "suspended" ? "Suspended" : row.status === "pending" ? "Pending" : "Status unavailable"} />}
        <button type="button" aria-label="Select school" aria-describedby={`choose-${row.schoolId}`} className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg" onClick={() => onSelect(row)} />
      </li>)}
    </ul>}
    {(schools.status === "CanLoadMore" || schools.status === "LoadingMore") && <button className={`${workspaceControlClass} mt-3`} type="button" disabled={schools.status === "LoadingMore"} onClick={() => schools.loadMore(25)}>{schools.status === "LoadingMore" ? "Loading more schools…" : "Load more schools"}</button>}
  </WorkspaceDialog>;
}
