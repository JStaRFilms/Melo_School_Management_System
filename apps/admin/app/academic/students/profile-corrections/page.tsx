"use client";
import { useState } from "react";
import Link from "next/link";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDepartureGuard } from "@school/shared/drafts";
import { CORRECTION_FIELD_LABELS } from "@school/shared/profile-corrections";
import { useAuth } from "@/AuthProvider";
import { QueryErrorBoundary } from "../components/QueryErrorBoundary";
import { CorrectionDecision, InvalidCorrectionRequestAction } from "./CorrectionActions";
import { requestLabels } from "./request-labels";
const refs = api.functions.academic.profileCorrections;
type State = keyof typeof requestLabels;
const states = Object.keys(requestLabels) as State[];
export default function ProfileCorrectionRequestsPage() {
  const { workspaceAccess } = useAuth();
  if (workspaceAccess?.state !== "ready") return <p role="status">Loading school access...</p>;
  if (!workspaceAccess.compatibility.legacyIsSchoolAdmin || !workspaceAccess.effectiveCapabilities.includes("enrollment.intakes.manage")) return <p role="alert">School-admin profile correction access is required.</p>;
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <QueryErrorBoundary key={`${schoolId}:${workspaceAccess.compatibility.legacyUserId}`} message="Profile correction authority or current family links could not be verified."><CorrectionRequests schoolId={schoolId} /></QueryErrorBoundary>;
}
function CorrectionRequests({ schoolId }: { schoolId: Id<"schools"> }) {
  const { requestDeparture } = useDepartureGuard();
  const [state, setState] = useState<State>("requested");
  const [requestId, setRequestId] = useState<Id<"profileCorrectionRequests">>();
  const { results, status, loadMore } = usePaginatedQuery(refs.listRequests, { schoolId, state }, { initialNumItems: 20 });
  const detail = useQuery(refs.getAdminRequest, requestId ? { schoolId, requestId } : "skip");
 return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Students" title="Profile corrections"
      description="Choose which fields a parent can edit. Their submitted changes take effect without a second approval."
      actions={<Link href="/academic/students" className={workspaceControlClass}>Back to students and families</Link>} />
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <WorkspacePanel compact title="Requests">
        <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
          <label className="block space-y-1 text-sm font-semibold">
            <span>Request status</span>
            <select className={workspaceInputClass} value={state} onChange={async e => { const next = states.find(s => s === e.target.value); if (next && await requestDeparture({ kind: "close" })) { setState(next); setRequestId(undefined); } }}>
              {states.map(s => <option key={s} value={s}>{requestLabels[s]}</option>)}
            </select>
          </label>
          {status === "LoadingFirstPage" ? <p role="status">Loading requests…</p> : !results.length ? <p className="text-sm text-ui-fg-muted">No requests with this status.</p> : (
            <ul className="divide-y divide-ui-border border-y border-ui-border">
              {results.map(r => <li key={r.requestId} className="space-y-2 px-2 py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-extrabold">Request {r.requestId.slice(-6)}</p>
                    <p className="text-xs text-ui-fg-muted">{new Date(r.createdAt).toLocaleDateString()} · Parent fields: {r.requestedScope.parentFields.map(field => CORRECTION_FIELD_LABELS[field]).join(", ") || "none"}. Child fields: {r.requestedScope.childFields.map(field => CORRECTION_FIELD_LABELS[field]).join(", ") || "none"}.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={r.currentAccess ? "neutral" : "warning"} label={r.currentAccess ? requestLabels[r.state] : "Access changed"} />
                    {r.currentAccess && <button type="button" className={workspaceControlClass} aria-pressed={requestId === r.requestId}
                      aria-label={`Review request ${r.requestId.slice(-6)}`} onClick={async () => { if (requestId !== r.requestId && await requestDeparture({ kind: "close" })) setRequestId(r.requestId); }}>{requestId === r.requestId ? "Selected" : "Review"}</button>}
                  </div>
                </div>
                {!r.currentAccess && (r.state === "requested" || r.state === "granted") && <InvalidCorrectionRequestAction schoolId={schoolId} request={r} />}
              </li>)}
            </ul>
          )}
          {status === "CanLoadMore" && <button className={workspaceControlClass} onClick={() => loadMore(20)}>More requests</button>}
          {status === "LoadingMore" && <p role="status">Loading more requests…</p>}
        </div>
      </WorkspacePanel>
      <WorkspacePanel compact title="Correction request">
        <div className="border-t border-ui-border p-3 sm:p-4">
          {!requestId ? <p className="text-sm text-ui-fg-muted">Select a request to review the fields.</p> : detail ? (
            <CorrectionDecision key={`${detail._id}:${detail.revision}`} schoolId={schoolId} request={detail} />
          ) : <p role="status">Loading restricted request details…</p>}
        </div>
      </WorkspacePanel>
    </div>
  </main>;
}
