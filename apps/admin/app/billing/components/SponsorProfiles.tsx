import { useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDebouncedValue } from "@school/shared";
import type { SponsorProfileStatus } from "@school/shared/sponsor-profiles";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { billingDate, type InvoiceRow } from "./BillingRecordDetails";
import { SponsorProfileEditor, SponsorProfileStatusReview } from "./SponsorProfileEditor";

const profiles = api.functions.billingSponsorProfiles;
const pageSize = 20;
const money = (minor: number) => formatBillingMinor(minor, "NGN");
const typeLabel = (type: string) => type.charAt(0).toUpperCase() + type.slice(1);
const statusLabel = (status: SponsorProfileStatus) => status === "active" ? "Active" : "Archived";

export function SponsorProfiles({ schoolId, canManage, canSearchRoster, invoices }: {
  schoolId: Id<"schools">; canManage: boolean; canSearchRoster: boolean; invoices: InvoiceRow[];
}) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [status, setStatus] = useState<SponsorProfileStatus>("active");
  const [selected, setSelected] = useState<Id<"sponsorProfiles"> | "new">();
  const [profileOutcome, setProfileOutcome] = useState("");
  const page = usePaginatedQuery(profiles.listSponsorProfiles, { schoolId, status, search: debouncedSearch.trim() || undefined }, { initialNumItems: pageSize });

  function saved(id: Id<"sponsorProfiles">, nextStatus?: SponsorProfileStatus) {
    if (nextStatus) setStatus(nextStatus);
    setSelected(id);
    setProfileOutcome(nextStatus === "archived" ? "Sponsor archived." : nextStatus === "active" ? "Sponsor restored." : "Sponsor profile saved.");
  }

  return <WorkspaceDetail title="Sponsor profiles" description="Gross credit recorded includes reversed deposits. It is not the credit available to spend.">
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-extrabold">Sponsor name
          <input type="search" className={workspaceInputClass} maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label className="grid gap-1 text-xs font-extrabold">Profile status
          <select className={workspaceInputClass} value={status} onChange={event => setStatus(event.target.value === "archived" ? "archived" : "active")}>
            <option value="active">Active</option><option value="archived">Archived</option>
          </select>
        </label>
        {canManage && <button type="button" className={workspacePrimaryClass} onClick={() => { setProfileOutcome(""); setSelected("new"); }}>New sponsor</button>}
      </div>
      {profileOutcome && !selected && <p role="status" className="text-sm text-ui-fg-muted">{profileOutcome}</p>}
      {page.status === "LoadingFirstPage" && <p role="status" className="text-sm text-ui-fg-muted">Loading sponsors…</p>}
      {page.status === "Exhausted" && page.results.length === 0 && <p className="text-sm text-ui-fg-muted">{search.trim() ? "No sponsors match this name and status." : `No ${status} sponsor profiles.`}</p>}
      <ul className="divide-y divide-ui-border">
        {page.results.map(profile => <li key={profile._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
            <p className="font-extrabold">{profile.name}</p>
            <p className="text-xs text-ui-fg-muted">{typeLabel(profile.sponsorType)} · {profile.linkedStudentCount} linked {profile.linkedStudentCount === 1 ? "student" : "students"}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm"><strong>{money(profile.totalCreditRecordedMinor)}</strong><span className="block text-xs text-ui-fg-muted">Gross credit recorded</span></p>
            <button type="button" className={workspaceControlClass} onClick={() => { setProfileOutcome(""); setSelected(profile._id); }} aria-label={`View ${profile.name}`}>View profile</button>
          </div>
        </li>)}
      </ul>
      {(page.status === "CanLoadMore" || page.status === "LoadingMore") && <button type="button" className={`${workspaceControlClass} justify-self-start`}
        disabled={page.status === "LoadingMore"} onClick={() => page.loadMore(pageSize)}>Load more sponsors</button>}
    </div>
    {selected === "new" ? canManage && <SponsorProfileEditor schoolId={schoolId} invoices={invoices} canSearchRoster={canSearchRoster} onClose={() => setSelected(undefined)} onSaved={id => { setStatus("active"); setSearch(""); saved(id); }} />
      : selected && <SponsorDetail key={selected} schoolId={schoolId} sponsorProfileId={selected} canManage={canManage}
        invoices={invoices} canSearchRoster={canSearchRoster} profileOutcome={profileOutcome} onSaved={saved} onClose={() => setSelected(undefined)} />}
  </WorkspaceDetail>;
}

function SponsorDetail({ schoolId, sponsorProfileId, canManage, canSearchRoster, invoices, profileOutcome, onSaved, onClose }: {
  schoolId: Id<"schools">; sponsorProfileId: Id<"sponsorProfiles">; canManage: boolean; canSearchRoster: boolean;
  invoices: InvoiceRow[]; profileOutcome: string; onSaved: (id: Id<"sponsorProfiles">, status?: SponsorProfileStatus) => void; onClose: () => void;
}) {
  const [mode, setMode] = useState<"detail" | "edit" | "status">("detail");
  const [cursors, setCursors] = useState<string[]>([]);
  const result = useQuery(profiles.getSponsorProfileDetail, { schoolId, sponsorProfileId, historyPaginationOpts: { cursor: cursors.at(-1) ?? null, numItems: pageSize } });
  if (result && canManage && mode === "edit") return <SponsorProfileEditor schoolId={schoolId} initial={result} canSearchRoster={canSearchRoster}
    invoices={invoices} onClose={() => setMode("detail")} onSaved={id => { onSaved(id); setMode("detail"); }} />;
  if (result && canManage && mode === "status") return <SponsorProfileStatusReview schoolId={schoolId} profile={result.profile}
    onClose={() => setMode("detail")} onSaved={(id, status) => { onSaved(id, status); setMode("detail"); }} />;

  return <WorkspaceDialog title={result?.profile.name ?? "Sponsor profile"} placement="right" wide onClose={onClose}>
    {profileOutcome && <p role="status" className="mb-3 text-sm text-ui-fg-muted">{profileOutcome}</p>}
    {result === undefined ? <p role="status">Loading sponsor profile…</p> : result === null ? <p>This sponsor profile is unavailable.</p> : <div className="grid gap-3">
      <WorkspaceDetail title="Profile details" rows={[
        ["Sponsor type", typeLabel(result.profile.sponsorType)], ["Status", statusLabel(result.profile.status)],
        ["Gross credit recorded", money(result.profile.totalCreditRecordedMinor)],
        ["Contact name", result.profile.contactName ?? "—"], ["Email", result.profile.contactEmail ?? "—"],
        ["Phone", result.profile.contactPhone ?? "—"], ["Notes", result.profile.notes ?? "—"],
      ]} />
      {canManage && <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} onClick={() => setMode("edit")}>Edit profile</button>
        <button type="button" className={workspaceControlClass} onClick={() => setMode("status")}>{result.profile.status === "active" ? "Review archive" : "Review restore"}</button>
      </div>}
      <WorkspaceDetail title="Linked students">
        {result.linkedStudents.length === 0 ? <p className="text-sm text-ui-fg-muted">No linked student records to show.</p> : <ul className="divide-y divide-ui-border">
          {result.linkedStudents.map(student => <li key={student.studentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="[overflow-wrap:anywhere]"><strong>{student.name ?? "Unnamed student"}</strong><p className="text-xs text-ui-fg-muted">{[student.admissionNumber, student.className].filter(Boolean).join(" · ")}</p></div>
            <StatusBadge label={student.status === "active" ? "Active" : "Inactive"} />
          </li>)}
        </ul>}
      </WorkspaceDetail>
      <WorkspaceDetail title="Deposits and allocations">
        {result.history.page.length === 0 && <p className="text-sm text-ui-fg-muted">{cursors.length || !result.history.isDone ? "No entries on this page." : "No deposits or allocations recorded for this sponsor."}</p>}
        <ul className="divide-y divide-ui-border">
          {result.history.page.map(entry => <li key={entry.entryId} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
            <div className="[overflow-wrap:anywhere]">
              <strong>{entry.kind === "sponsor_credit" ? "Deposit" : "Allocation"} · {formatBillingMinor(entry.amountMinor, entry.currency)}</strong>
              <p className="text-xs text-ui-fg-muted">{[billingDate(entry.recordedAt, true), entry.receiptNumber && `Receipt ${entry.receiptNumber}`, entry.reference && `Reference ${entry.reference}`].filter(Boolean).join(" · ")}</p>
            </div>
            <StatusBadge label={entry.reversed ? `Reversed${entry.reversedAt !== null ? ` · ${billingDate(entry.reversedAt, true)}` : ""}` : "Recorded"} />
          </li>)}
        </ul>
        {(cursors.length > 0 || !result.history.isDone) && <div className="mt-2 flex flex-wrap gap-2">
          {cursors.length > 0 && <button type="button" className={workspaceControlClass} onClick={() => setCursors(current => current.slice(0, -1))}>Previous history page</button>}
          {!result.history.isDone && <button type="button" className={workspaceControlClass} onClick={() => setCursors(current => [...current, result.history.continueCursor])}>Next history page</button>}
        </div>}
      </WorkspaceDetail>
    </div>}
  </WorkspaceDialog>;
}
