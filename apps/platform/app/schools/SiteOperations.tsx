"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import Link from "next/link";
import { useAction, useMutation } from "convex/react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PageHeader, StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceDangerTextClass, workspaceInputClass } from "@school/ui";

const sites = api.functions.sites;
const siteStatuses: Record<string, string> = { draft: "Draft", review: "In review", published: "Published", suspended: "Suspended", retired: "Retired" };
const domainStatuses: Record<string, string> = {
  requested: "Requested", verification_pending: "Awaiting verification", verified: "Verified",
  routing_pending: "Awaiting routing", certificate_pending: "Awaiting certificate", ready: "Ready",
  active: "Active", suspended: "Suspended", retired: "Retired",
};
const summaryClass = "min-h-11 cursor-pointer py-3 text-sm font-bold text-ui-accent-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg";

function dnsRecommendations(records: { rank: number; value: string | string[] }[]): string {
  return records.length ? [...records].sort((a, b) => a.rank - b.rank).map(record => `rank ${record.rank}: ${Array.isArray(record.value) ? record.value.join(", ") : record.value}`).join("; ") : "not supplied";
}

function DomainConfirmation({ label, phrase, disabled, busy, onConfirm, children }: {
  label: string;
  phrase: string;
  disabled: boolean;
  busy: boolean;
  onConfirm: (confirmation: string, clear: () => void) => Promise<void>;
  children?: ReactNode;
}) {
  const [confirmation, setConfirmation] = useState("");
  return <form className="space-y-2 border-t border-ui-border py-3" onSubmit={async event => {
    event.preventDefault();
    if (busy || disabled || confirmation !== phrase) return;
    await onConfirm(confirmation, () => setConfirmation(""));
  }}>
    {children}
    <label className="grid gap-1 font-bold">
      <span>Type <code className="text-xs font-medium">{phrase}</code></span>
      <input className={workspaceInputClass} value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} autoComplete="off" required />
    </label>
    <button type="submit" className={workspaceControlClass} disabled={busy || disabled || confirmation !== phrase}>{label}</button>
  </form>;
}

export function SiteOperations({ schoolId, drawer }: { schoolId: Id<"schools">; drawer?: { schoolName: string; onClose: () => void } }) {
  const read = useAction(sites.management.operatorView);
  const provision = useMutation(sites.profiles.provisionProfile);
  const check = useAction(sites.domainActions.checkReadiness);
  const fetchInstructions = useAction(sites.domainActions.getRoutingInstructions);
  const provider = useAction(sites.domainActions.mutateProvider);
  const reconcile = useAction(sites.domainActions.reconcileProvider);
  const activate = useMutation(sites.domains.activateDomain);
  const adopt = useMutation(sites.domains.adoptPersistentOwnership);
  const suspend = useMutation(sites.domains.suspendDomain);
  const retire = useMutation(sites.domains.retireDomain);
  type View = Awaited<ReturnType<typeof read>>;
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [canonicalByDomain, setCanonicalByDomain] = useState<Record<string, string>>({});
  const [guidance, setGuidance] = useState<Awaited<ReturnType<typeof fetchInstructions>> | null>(null);
  useEffect(() => {
    let alive = true;
    read({ schoolId }).then(data => { if (alive) setView(data); }).catch(e => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [read, schoolId]);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setError(""); setResult("");
    try { await fn(); setView(await read({ schoolId })); }
    catch (e) { setError(e instanceof Error ? e.message : "Operation denied"); }
    finally { setBusy(false); }
  }

  const content = <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere] max-[720px]:[&_input]:text-base max-[720px]:[&_select]:text-base">
    {(busy || error || result) && <div className="space-y-2 rounded-lg border border-ui-border bg-ui-surface p-3 text-sm">
      {busy && <p role="status">Working on the site request…</p>}
      {error && <p role="alert" className="text-status-error-fg">{error}</p>}
      {result && <p role="status">{result}</p>}
    </div>}
    {!view ? !error && <p role="status">Loading site and domains…</p> : <>
      <WorkspacePanel compact title="Website" action={view.profile && <StatusBadge label={siteStatuses[view.profile.status] ?? "Status unavailable"} />}>
        <div className="space-y-2 px-3 pb-3 text-sm sm:px-4">
          {view.profile ? <>
            <p>{view.profile.published ? "A published version is on record." : "No published version. Domain activation is blocked."}</p>
            {view.profile.rendererKey && <p className="text-xs text-ui-fg-muted">Site renderer: {view.profile.rendererKey}{view.profile.version ? ` (${view.profile.version})` : ""}</p>}
          </> : <>
            <p>No site profile is on record. Only test schools can use the synthetic renderer.</p>
            <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => run(async () => {
              if (window.confirm("Provision the synthetic managed renderer for this school?")) await provision({ schoolId, rendererKey: "school-core-synthetic-v1", rendererSchemaVersion: "1" });
            })}>Provision synthetic renderer</button>
          </>}
          <p className="text-ui-fg-muted">Domain actions do not publish website drafts. Saving school details in Admin does not update the public site.</p>
        </div>
      </WorkspacePanel>
      <WorkspacePanel compact title="Domains">
        <div className="space-y-3 px-3 pb-3 text-sm sm:px-4">
          {!view.domains.length && <p className="text-ui-fg-muted">No domains on record for this school.</p>}
          {view.domains.map(d => <WorkspaceDetail key={d.id} title={d.hostname} titleContent={<span className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0">{d.hostname}</span>
            <StatusBadge label={domainStatuses[d.status] ?? "Status unavailable"}
              tone={d.status === "active" ? "success" : d.status.endsWith("_pending") ? "warning" : "neutral"}
              borderStyle={d.status.endsWith("_pending") ? "dashed" : "solid"} />
          </span>} description={d.canonicalIntent === "redirect" ? "Redirect domain" : "Primary domain"}>
            <div className="space-y-2 text-sm">
              {d.providerOperation && <div className="space-y-2 rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">
                <p role="alert">Provider {d.providerOperation.operation}: {d.providerOperation.state === "in_flight" ? "in progress" : "outcome unconfirmed"}. Public serving, further writes, rotation and retirement are blocked until reconciliation confirms the provider state. A missing provider record does not prove that the write failed. Reconciliation is available after {new Date(d.providerOperation.reconcileAfter).toLocaleString()}.</p>
                <button type="button" className={workspaceControlClass} disabled={busy || Date.now() < d.providerOperation.reconcileAfter} onClick={() => run(async () => {
                  await reconcile({ domainId: d.id }); setResult("Read-only provider confirmation cleared the write reservation.");
                })}>Reconcile provider write</button>
              </div>}
              <details className="divide-y divide-ui-border">
                <summary className={summaryClass}>Review domain actions</summary>
                <div className="space-y-1 py-2">
                  <p>{d.ownershipProofPolicy === "persistent_authoritative_v1" ? "Persistent authoritative TXT proof. Keep the record installed." : `Legacy finite TXT proof. ${d.expiresAt ? `Expires ${new Date(d.expiresAt).toLocaleString()}.` : "Deadline missing."} ${d.renewalRequired ? "Renewal required." : "Eligible for adoption only with fresh readiness observations."}`}</p>
                  <p>{d.observationFresh ? "The last readiness check is current. Activation checks again." : "Readiness checks are missing or out of date."}</p>
                </div>
                <details>
                  <summary className={summaryClass}>DNS instructions and readiness</summary>
                  <div className="space-y-2 pb-3">
                    <p>Readiness needs authoritative school TXT ownership, exact production Vercel assignment, serving DNS, a trusted HTTPS certificate and the deployment marker. Observations expire after 15 minutes. The five-minute maintenance check handles at most 20 due hosts; other hosts can become unavailable.</p>
                    <p>Ownership: {d.ownershipObservedAt ? new Date(d.ownershipObservedAt).toLocaleString() : "not checked"}. Routing: {d.routingObservedAt ? new Date(d.routingObservedAt).toLocaleString() : "not checked"}. TLS: {d.tlsObservedAt ? new Date(d.tlsObservedAt).toLocaleString() : "not checked"}.</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => run(async () => {
                        setGuidance(null); const r = await fetchInstructions({ domainId: d.id }); setGuidance(r); setResult(`Fetched provider DNS and verification instructions for ${r.hostname}. These are not readiness evidence.`);
                      })}>Fetch DNS and verification instructions</button>
                      <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => run(async () => {
                        const r = await check({ domainId: d.id }); setResult(`Read-only check ${r.ready ? "ready" : "blocked"}. Provider recommendations: CNAME ${dnsRecommendations(r.recommendedCNAME)}, IPv4 ${dnsRecommendations(r.recommendedIPv4)}. Share only actual recommended records with DNS owner.`);
                      })}>Run read-only readiness check</button>
                    </div>
                    {guidance?.hostname === d.hostname && <div aria-label={`DNS instructions for ${d.hostname}`} className="space-y-1 rounded-lg border border-ui-border p-3">
                      <p>Provider ownership verified: {guidance.verified ? "yes" : "no"}. The DNS owner must publish applicable records before a separate readiness check.</p>
                      {guidance.verification.map((record, i) => <p key={i}>Verification record owner {record.name}, type {record.type}, value {record.value}. Reason: {record.reason}</p>)}
                      <p>Routing record owner {d.hostname}, type CNAME: {dnsRecommendations(guidance.recommendedCNAME)}</p>
                      <p>Routing record owner {d.hostname}, type A: {dnsRecommendations(guidance.recommendedIPv4)}</p>
                    </div>}
                  </div>
                </details>
                {!d.ownershipProofPolicy && <details>
                  <summary className={summaryClass}>Persistent TXT proof</summary>
                  <DomainConfirmation label="Adopt persistent TXT proof" phrase={`CONFIRM PERSISTENT ${d.hostname}`} busy={busy} disabled={!!d.providerOperation || !d.observationFresh} onConfirm={(confirmation, clear) => run(async () => {
                    if (!window.confirm(`Adopt persistent authoritative TXT proof for ${d.hostname}? The current legacy proof must still be valid. This keeps its TXT value, generation and routing, and makes no provider write.`)) return;
                    await adopt({ domainId: d.id, confirmation }); clear(); setResult("Persistent proof adopted. Keep the TXT record installed. Automatic readiness checks and suspension still apply.");
                  })}>
                    <p>Expired legacy proof cannot be adopted. Rotation changes the token and stops traffic until fresh proof and activation.</p>
                  </DomainConfirmation>
                </details>}
                <details>
                  <summary className={summaryClass}>Provider attachment and verification</summary>
                  {(["attach", "verify"] as const).map(operation => <DomainConfirmation key={operation} label={operation === "attach" ? "Attach to provider" : "Request provider verification"} phrase={`CONFIRM ${operation.toUpperCase()} ${d.hostname}`} busy={busy} disabled={!!d.providerOperation} onConfirm={(confirmation, clear) => run(async () => {
                    if (!window.confirm(`${operation === "attach" ? "Attach" : "Verify"} ${d.hostname} on the configured live Vercel project? This sends a separate request to Vercel.`)) return;
                    const response = await provider({ domainId: d.id, operation, confirmation }); clear(); setGuidance(null); setResult(operation === "attach" ? `Provider attach response received (${response.verified ? "verified" : "not yet verified"}). Fetch DNS and verification instructions before checking readiness.` : "Provider verification response received. Fetch instructions or run a separate readiness check.");
                  })} />)}
                </details>
                <details>
                  <summary className={summaryClass}>Public traffic</summary>
                  <div className="space-y-2 pb-3">
                    {d.canonicalIntent === "redirect" && <label className="grid gap-1 font-bold">Canonical hostname for alias activation
                      <select className={workspaceInputClass} value={canonicalByDomain[d.id] ?? ""} onChange={e => setCanonicalByDomain(prev => ({ ...prev, [d.id]: e.target.value }))}>
                        <option value="">Choose an active canonical hostname</option>
                        {view.domains.filter(domain => domain.canonicalIntent === "canonical" && domain.status === "active").map(domain => <option value={domain.id} key={domain.id}>{domain.hostname}</option>)}
                      </select>
                    </label>}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={workspaceControlClass} disabled={busy || !!d.providerOperation || !view.profile?.published || !d.observationFresh || (d.canonicalIntent === "redirect" && !(canonicalByDomain[d.id] ?? ""))} onClick={() => run(async () => {
                        if (!window.confirm(`Activate ${d.hostname} for public traffic? Confirm school owner, current evidence and DNS cutover independently.`)) return;
                        await activate({ domainId: d.id, ...(d.canonicalIntent === "redirect" ? { canonicalDomainId: canonicalByDomain[d.id] as Id<"schoolDomains"> } : {}) }); setResult("Activation committed; public ingress still depends on live configuration and fresh checks.");
                      })}>Activate host</button>
                      <button type="button" className={workspaceDangerTextClass} disabled={busy || !!d.providerOperation || d.status !== "active"} onClick={() => run(async () => {
                        if (window.confirm(`Suspend ${d.hostname} immediately?`)) await suspend({ domainId: d.id });
                      })}>Suspend</button>
                      <button type="button" className={workspaceDangerTextClass} disabled={busy || !!d.providerOperation || d.status === "retired"} onClick={() => run(async () => {
                        if (window.confirm(`Retire ${d.hostname} and keep its name reserved? This cannot be undone here.`)) await retire({ domainId: d.id });
                      })}>Retire</button>
                    </div>
                  </div>
                </details>
              </details>
            </div>
          </WorkspaceDetail>)}
        </div>
      </WorkspacePanel>
    </>}
  </div>;

  if (drawer) return <WorkspaceDialog title="Site & domains" description={<PlatformRedactable id={`${schoolId}:site-drawer`} kind="name" value={drawer.schoolName} />} placement="right" wide scrollBody closeDisabled={busy} onClose={drawer.onClose}>
    {content}
    <button type="button" className={`${workspaceControlClass} mt-4`} disabled={busy} onClick={drawer.onClose}>Back to search</button>
  </WorkspaceDialog>;

  return <div className="mx-auto grid min-w-0 max-w-4xl gap-4">
    <div><Link href="/schools" className={workspaceControlClass}>Back to schools</Link></div>
    <PageHeader tone="first-bell" eyebrow="Platform / Schools" title="Site & domains" description={view && <PlatformRedactable id={`${schoolId}:site-page`} kind="name" value={view.school.name} />} />
    {content}
  </div>;
}
