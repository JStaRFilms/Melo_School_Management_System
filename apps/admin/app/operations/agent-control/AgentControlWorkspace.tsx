"use client";

import { useId, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { LockKeyhole, MapPin } from "lucide-react";
import { PageHeader, StatusBadge, WorkspacePanel, WorkspaceTabStrip, workspaceInputClass } from "@school/ui";
import { ChangeSets } from "./ChangeSets";
import { AgentTokens } from "./AgentTokens";
import { changeSets, credentials, LoadMore, Notice, pageSize, Time, type Scope } from "./shared";

const tabs = [
  { value: "changes", label: "Change Sets" },
  { value: "tokens", label: "Agent Tokens" },
  { value: "activity", label: "Activity" },
] as const;

export function AgentControlWorkspace({ scope, schoolName }: { scope: Scope; schoolName: string }) {
  const overview = useQuery(credentials.getAgentControlOverview, scope);
  const [tab, setTab] = useState<(typeof tabs)[number]["value"]>("changes");
  const id = useId();
  return <>
    <PageHeader tone="first-bell" eyebrow="Operations" title="Agent Control"
      description="Review what agents propose and manage how they connect to your school."
      actions={<span className="flex items-center gap-1 text-xs font-semibold text-ui-fg-muted"><MapPin aria-hidden="true" size={14} />{schoolName}</span>} />
    {!overview ? <p role="status">Checking Agent Control access…</p> : <>
      <div className="border-b border-ui-border">
        <WorkspaceTabStrip id={id} label="Agent Control" tabs={tabs} active={tab} onSelect={setTab} />
      </div>
      <div className={`grid min-w-0 items-start gap-4 ${tab === "changes" ? "xl:grid-cols-[minmax(0,1fr)_16.5rem]" : ""}`}>
        {tabs.map(({ value }) => <div key={value} role="tabpanel" tabIndex={0} id={`${id}-${value}-panel`} aria-labelledby={`${id}-${value}`} hidden={tab !== value}>
          {tab === value && (value === "changes" ? <ChangeSets scope={scope} />
            : value === "tokens" ? <AgentTokens scope={scope} overview={overview} />
            : overview.canViewActivity ? <Activity scope={scope} schoolName={schoolName} />
            : <Notice>You don’t have permission to view Agent Control activity for this school.</Notice>)}
        </div>)}
        {tab === "changes" && <aside className="rounded-xl border-t-2 border-ui-accent-fg">
          <WorkspacePanel compact title="Approval rules" action={<LockKeyhole className="text-ui-accent-fg" size={17} aria-hidden="true" />}>
            <div className="space-y-3 px-4 pb-4 text-sm">
              <p>Agents propose changes by default. An authorized reviewer decides what gets applied.</p>
              <p className="border-t border-ui-border pt-3"><strong>Auto-apply is opt-in.</strong> Only the proprietor can enable it for eligible, reversible academic and staff changes.</p>
              <p>Financial, billing, ledger and destructive actions <strong>always require human approval.</strong></p>
            </div>
          </WorkspacePanel>
        </aside>}
      </div>
    </>}
  </>;
}

const actionLabels = new Map([
  ["agent_mcp.credential.issue", "Token issued"], ["agent_mcp.credential.revoke", "Token revoked"],
  ["agent_mcp.request.denied", "Access denied"], ["agent_mcp.change_set.approve", "Change set approval"],
  ["agent_mcp.change_set.reject", "Change set rejection"], ["agent_mcp.change_set.undo", "Change set undo"],
  ["agent_mcp.tool.preview_change_set", "Change set preview"], ["agent_mcp.tool.submit_change_set", "Change set submission"],
  ["agent_mcp.tool.list_change_sets", "Change set list"], ["agent_mcp.tool.get_change_set", "Change set details"],
  ["agent_mcp.tool.get_school_context", "School context"], ["agent_mcp.tool.check_subject_score_impact", "Score impact check"],
  ["agent_mcp.tool.list_classes", "Class list"], ["agent_mcp.tool.list_subjects", "Subject list"],
  ["agent_mcp.tool.list_staff", "Staff list"], ["agent_mcp.tool.search_students", "Student search"],
  ["agent_mcp.tool.get_student_summary", "Student summary"], ["agent_mcp.tool.list_fee_plans", "Fee plan list"],
  ["agent_mcp.tool.list_billing_summary", "Billing summary"], ["agent_mcp.tool.list_pending_approvals", "Pending approvals list"],
]);

function Activity({ scope, schoolName }: { scope: Scope; schoolName: string }) {
  const { results, status, loadMore } = usePaginatedQuery(changeSets.listAgentAuditEvents, scope, { initialNumItems: pageSize });
  const [filter, setFilter] = useState("all");
  const events = results.filter(event => {
    if (filter === "denied") return event.outcome === "denied";
    if (filter === "issued") return event.action === "agent_mcp.credential.issue";
    if (filter === "changes") return event.action.startsWith("agent_mcp.change_set.") || event.action.endsWith("_change_set");
    return true;
  });
  return <WorkspacePanel title="Recent activity" description={`Agent and reviewer actions for ${schoolName}.`} compact
    stackActionOnMobile action={<label className="grid gap-1 text-xs font-semibold">Show
      <select className={workspaceInputClass} value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">All activity</option><option value="denied">Access denied</option>
        <option value="issued">Token issued</option><option value="changes">Changes</option>
      </select>
    </label>}>
    <div className="space-y-3 p-3 pt-0 sm:p-4 sm:pt-0">
      {status === "LoadingFirstPage" ? <p role="status">Loading activity…</p>
        : events.length === 0 && <p className="text-sm text-ui-fg-muted">{status === "Exhausted" ? "No activity matches this view." : "No matching activity on the pages loaded so far."}</p>}
      <ul className="divide-y divide-ui-border">
        {events.map(event => <li key={event._id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
          <div className="min-w-0 space-y-0.5">
            <h3 className="font-bold">{actionLabels.get(event.action) ?? "Agent action"}</h3>
            {event.safeSummary && <p className="text-ui-fg-muted">{event.safeSummary}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ui-fg-muted">
            <Time value={event.timestamp} />
            {event.outcome === "success" ? <StatusBadge label="Succeeded" tone="success" />
              : event.outcome === "denied" ? <StatusBadge label="Denied" tone="warning" borderStyle="dashed" />
              : <StatusBadge label="Failed" tone="error" borderStyle="dotted" />}
          </div>
        </li>)}
      </ul>
      <LoadMore status={status} loadMore={loadMore} label="Load more activity" />
    </div>
  </WorkspacePanel>;
}
